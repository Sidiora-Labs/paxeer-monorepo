# Wallet interface contract, goal 1

Contract version 1.1.0 (1.0.0 plus the owner rulings of 2026-12-04: dApp connections, the remote browser, the Android app and the agent wallet screen). Frozen for the whole of goal 1. Both packs carry this file byte for byte:
`spec/goal-1-paxport/contract/wallet-interface.md` in paxeer-monorepo and `spec/goal-1-evoswap/contract/wallet-interface.md`
in EvoSwap. A change is a new contract version, a new member digest in both packs and a new version of both packs.

Baselines: paxeer-monorepo `4e16b031085d93251f04108172d29b33bb29e022`, EvoSwap `0fa484ea89067699c2a584ef5eab85aedaafbc0a`.

## C1. Wallet gateway, human lane

Base URL `https://connect.paxportwallet.com`. Every route takes `Authorization: Bearer <identity access token>` (C5).
Bodies are strict JSON; unknown keys are refused.

| Route | Body | Success | Other answers |
|---|---|---|---|
| `POST /v1/wallet/provision` | optional `{stage?: "wallet" \| "identity", funding?: "self"}` | 200 `{wallet: {id, address, chain_id, kind, created_at, last_used_at, did, main_account_id, binding_state}, identityBinding, provisioning?}`; the existing wallet when the user has one | 503 `wallet_key_missing` on the identity stage without attestor keys |
| `GET /v1/wallet/me` | none | 200 `{identityBinding, capsContext, wallet, chain: {id, rpc_url, explorer_url}, kernel}` | 404 `no_wallet` |
| `POST /v1/wallet/send` | `{tx: {to?, value?, data?, gas?, maxFeePerGas?, maxPriorityFeePerGas? (decimal strings), nonce?, chainId? (integers)}}`; header `Idempotency-Key` (1-128 printable characters) | 200 `{tx_hash, address, chain_id, receipt, rung}` | 202 `{code: "sequencer_receipt_unavailable"}`; 202 `{code: "outcome_unknown", must_not_resubmit: true}`; 202 `{code: "held", outcome_url}`; C2 refusals. A repeat with the same key returns the first outcome |
| `GET /v1/wallet/send/:hash` | none | 200 `{status: "pending" \| "mined" \| "replaced" \| "not_found_final", tx_hash, nonce, nonce_free}` | 404 |
| `POST /v1/wallet/sign` | as send | 200 `{signed_tx, address, chain_id, nonce, broadcast_deadline}` | C2 |
| `POST /v1/wallet/sign-message` | `{message}`, 1-10,000 characters, signed as EIP-191 text | 200 `{signature, address}` | C2 |
| `POST /v1/wallet/sign-typed-data` | `{typedData}` or `{typed_data}`: `{domain, types, primaryType, message}`, `domain` required | 200 `{signature, address}` | C2 |

Gateway nonces are read at `latest`; a supplied nonce is reserved and checked. A client never resubmits an answer that
carries `must_not_resubmit`.

## C2. Refusal and outcome codes (closed set)

The codes the gateway sends on the human lane at the baseline, by family. The exact status of each code is pinned by
the gateway's contract test (`services/wallet/gateway/test/contract-goal1.test.ts`, task `p0.gateway-contract`) and
by nothing else.

| Family | Codes | Client rule |
|---|---|---|
| unauthorized (401) | missing or rejected bearer | refresh the session once, then sign out |
| policy (403) | `TX_VALUE_CAP`, `DAILY_VALUE_CAP`, `RATE_LIMIT`, `WALLET_DISABLED` | one plain sentence each; never the raw code |
| nonce (409) | `nonce_conflict`, `nonce_gap`, `nonce_gap_pending`, `nonce_below_latest`, `nonce_outstanding`, `nonce_used`, `nonce_unresolved` | read again once, then show "Another transaction from this account is still settling." |
| simulation and rejection | `simulation_failed`, `send_rejected` | the revert reason where present |
| rate (429) | `rate_limited_client`, `rate_limited_account` | wait and retry |
| service | `send_failed`, `broadcast_failed`, `sign_failed`, `rpc_unavailable`, `policy_unavailable` | "The wallet service could not complete this request." with retry |
| outcome pending (202) | `sequencer_receipt_unavailable`, `outcome_unknown`, `broadcast_outcome_unknown`, `signing_unknown`, `held` | sent or possibly sent: track by hash or `outcome_url`; never resubmit |

Any other code is shown as "The wallet service refused this request." and logged without its body.

## C3. Origins and CORS

- Allowed origins: `https://evoswap.app`, `https://paxportwallet.com`.
- Allowed request headers: `Content-Type`, `Authorization`, `Idempotency-Key`, `X-Agent-Key`, `X-Agent-Nonce`,
  `X-Agent-Expires`, `X-Agent-Signature`, `X-Agent-Attestor-Authorization-Id`, `X-Agent-Attestor-Authorization`.
- Credentials: true. Exposed headers: none.
- The production value of `CORS_ORIGINS` is an operator setting and is not changed by any task.

## C4. Owner lane used by EvoSwap's Agents pages

`GET /v1/agents`, `GET /v1/agents/{did}`, `POST /v1/agents/{did}/claim` with `{expires, signature}` (the agent's
ed25519 counter-signature over the domain `PXW:AGENT-CLAIM:v1`), `PUT …/policy`, `POST …/freeze`, `POST …/unfreeze`,
`GET` and `POST …/rules`, `DELETE …/rules/{id}`, `POST …/fund`, `POST …/sweep`, `GET …/activity`. Fund and sweep take
their nonce from the gateway's nonce lease; the client sends none.

## C5. Identity and session

- Issuer `https://supabase.paxeer.app/auth/v1`, audience `authenticated`; the subject owns one embedded wallet per
  kind, the same on every host.
- EvoSwap keeps its own auth client and its session key `evoswap.auth`; the PWA keeps `sb-*-auth-token`.
- The gateway provider of `@paxeer/wallet` takes `getAccessToken(): Promise<string | null>`; it never creates an
  identity client of its own when given one.
- Redirect targets and enabled providers are identity-provider settings and are not changed by any task.

## C6. Packages

| Package | Version | Directory | Entry points |
|---|---|---|---|
| `@paxeer/wallet` | 0.2.0 | `sdk/wallet` | `.`, `./provider`, `./receipt`, `./types`, `./owner`, `./react`, `./agent-client`, all from `dist` |
| `@paxeer/wallet-vault` | 0.1.0 | `sdk/wallet-vault` | `.`, `./legacy` (the vault includes the external-secret slot of C13) |
| `@paxeer/wallet-core` | 0.1.0 | `sdk/wallet-core` | `.`, `./approval`, `./payment`, `./contacts`, `./swap`, `./names`, `./connect`, `./browser`, `./agents` |

API surface that consumers rely on:

- `@paxeer/wallet/provider`: `createGatewayProvider({gatewayUrl, chainId, getAccessToken, confirm, fetch?})` returns
  an EIP-1193 provider (`eth_accounts`, `eth_requestAccounts`, `eth_chainId`, `eth_sendTransaction`,
  `personal_sign`, `eth_signTypedData_v4`, reads forwarded to the chain RPC) that sends `Idempotency-Key` on every
  send and maps C2 to typed errors `{code, status, retryable}`. `createOwnerClient({gatewayUrl, getAccessToken})`
  serves C4.
- `@paxeer/wallet-vault`: `openVault({indexedDB, crypto, credentials?, clock, hostname})`; vault methods `create`,
  `restore`, `importKey`, `unlock({pin} | {passkey})`, `lock`, `prove`, `reveal`, `changePin`, `addPasskey`,
  `removePasskey`, `accounts`, `derive`, `rename`, `remove`, `provider(accountId, confirm)`; session rule of C7;
  `./legacy`: `findLegacyWallet({indexedDB, localStorage})` and `openLegacyWallet(record, oldPin)` returning
  `{kind: "phrase", entropy} | {kind: "key", bytes}`.
- `@paxeer/wallet-core`: `./approval` (request model, call facts, `registerReviewed(build)`, `takeReviewed(tx)`),
  `./payment` (`parsePaymentUri`, `buildPaymentUri`, `validateSend`, `feePolicy`), `./contacts`
  (`createContacts(store)` over `{get, set}`), `./swap` (`quoteRoutes`, `buildSwap`, `executeSwap` over an EIP-1193
  provider), `./names` (`namesConfig(env)`, `lookup`, `register`, `renew`, `transfer`, `setPrimary`), `./connect`
  (`createConnectClient({baseUrl, signIn, fetch})`: SIWE sign-in, event stream, proposals, requests, sessions,
  `toApprovalRequest(dappRequest)`; C11), `./browser` (`createBrowserClient({baseUrl, token})`: sessions, stream
  decoding to image bitmaps, input encoding; C12), `./agents` (`agentPlans`: policy presets and validation, the
  revoke plan, the create-and-claim flow over the agent lane, activity formatting; C4 and C14).
- No package imports React, Next, an application path or a browser global at module load.

Distribution: `node scripts/wallet-packages/pack.mjs` in paxeer-monorepo writes the three tarballs and
`sdk/wallet-packages.release.json` (`{packages: [{name, version, file, integrity}], source_revision}`). EvoSwap
commits the tarballs under `vendor/paxeer/` and a copy of the release file as `vendor/paxeer/release.json`, depends
on them with `file:` and exact versions, and checks them with `node web/scripts/check-paxeer-vendor.mjs`.

## C7. Device storage and session

- IndexedDB database `paxeer-wallet-v2`, one per origin; passkey rp id = `location.hostname`.
- Wallet records in local storage under a per-host prefix: `evoswap.wallet.v1:` on evoswap.app, `paxport:v1:` on
  paxportwallet.com.
- Session rule: an unlocked device wallet stays unlocked across reloads, tabs and views until a manual lock, the idle
  time (choices 5, 15, 30, 60 minutes; default 15; a stored 1 reads as 5) or eight hours after unlock; a new tab takes
  the kept session; a manual lock locks every tab; PIN and passkey changes do not lock; the kept session is a
  non-extractable key and an authenticated time record in the same database, erased by lock, sign-out and removal.
- PIN 6-12 digits; one repeated digit and a full rising or falling run refused; waits after the fifth failure: 30 s,
  1 min, 5 min, 15 min, then 60 min each; no failure count deletes anything.
- Old records that `./legacy` reads: IndexedDB `paxport-wallet-v2` (old vault and session namespaces) and the older
  local-storage wallet records; read only, never deleted without the user's confirmation.

## C8. EvoSwap security headers

| Directive | Value in goal 1 |
|---|---|
| `connect-src` | `'self'`, the engine (https and wss), `https://api.paxscan.io`, `https://api5.mainnet-beta.paxeer.network`, `https://supabase.paxeer.app`, `https://connect.paxportwallet.com`, `https://open.er-api.com`, `https://link.paxportwallet.com`, `https://browse.paxportwallet.com`, `wss://browse.paxportwallet.com` |
| `img-src` | `'self' data:` |
| `manifest-src` | `'self'` |
| `frame-ancestors`, `form-action` | `'none'` |
| `Permissions-Policy` | `camera=(self), publickey-credentials-get=(self), publickey-credentials-create=(self), microphone=(), geolocation=(), payment=(), usb=(), serial=(), hid=()` |

## C9. Data sources

- Explorer: Blockscout v2 at `https://api.paxscan.io`, read from the browser (EvoSwap through `@evoswap/sdk`; the PWA
  through its read routes).
- FX: `https://open.er-api.com/v6/latest/USD`, read from the browser in EvoSwap and through the PWA's FX route.
- Prices: EvoSwap engine charts for PAX and SID; stablecoins at par; other tokens from the explorer's
  `exchange_rate` where present, otherwise unpriced and named as such.
- The PWA's market, pool, media, name-indexer and push routes stay behind its own origin.

## C10. Services added in contract 1.1.0

C11 to C14 come from the owner rulings of 2026-12-04. Hostnames `link.paxportwallet.com` and `browse.paxportwallet.com`
are the decided names; creating their DNS records and services is an owner decision (C15).

## C11. dApp connection broker

Service `services/wallet/connect` (package `@paxeer/wallet-connect`), base URL `https://link.paxportwallet.com`. It is
the wallet side of WalletConnect v2 (Sign API) for every account kind. It never holds a key, never signs and never
stores a gateway bearer; every request it receives from a dApp is answered only with what the wallet UI returns
after the user approves.

Identity: Sign-In with Ethereum (EIP-4361) by the account itself; every account kind can sign it (device on the
device, embedded through `POST /v1/wallet/sign-message`, browser wallets in the extension). Message domain
`link.paxportwallet.com`, chain 125, nonce from the challenge, expiry 10 minutes. The token is an ES256 JWT for that
address (lifetime 12 hours); its key set is published at `/.well-known/jwks.json`.

| Route | Body | Answer |
|---|---|---|
| `POST /v1/connect/auth/challenge` | `{address}` | `{message, nonce, expires_at}` |
| `POST /v1/connect/auth/verify` | `{message, signature}` | `{token, address, expires_at}` |
| `POST /v1/connect/pairings` | `{uri, source: "paste" \| "scan" \| "deeplink"}` | `{pairing_id}`; the proposal arrives on the event stream |
| `GET /v1/connect/events` | Server-Sent Events, `Authorization: Bearer <token>` | events `proposal`, `request`, `session_updated`, `session_deleted`, `expired`; each carries `id` and the C11 fields below |
| `POST /v1/connect/proposals/:id/approve` | `{accounts: ["eip155:125:<address>"], methods, events}` | `{session}` |
| `POST /v1/connect/proposals/:id/reject` | `{reason?}` | 204 |
| `POST /v1/connect/requests/:id/respond` | `{result}` or `{error: {code, message}}` | 204 |
| `GET /v1/connect/sessions` | none | `{sessions: [{topic, peer: {name, url, icons}, origin, origin_status, accounts, chains, methods, created_at, last_used_at, expires_at}]}` |
| `DELETE /v1/connect/sessions/:topic` | none | 204 (disconnects the dApp) |
| `DELETE /v1/connect/sessions` | none | 204 (disconnects every dApp of this address) |
| `POST /internal/v1/pairings` | `{uri, origin, owner, browser_session}`, service token | `{pairing_id}`; only the browser controller (C12) may call it |

Proposal and request fields: `origin` (the dApp origin), `origin_status` (`verified`: the page origin as the Paxeer
browser loaded it; `attested`: confirmed by the relay verification service; `unverified`: the dApp's own metadata
only), `risk` (`blocklisted`, `lookalike_of`, `new_domain`, `unlimited_approval`, `permit`, `set_approval_for_all`,
`contract_transfer`, `simulation_failed`), `simulation` (`{ok, gas, revert_reason?}`), `method`, `params`,
`chain_id`, `expires_at` (5 minutes for a request).

Methods: `eth_sendTransaction`, `personal_sign`, `eth_signTypedData_v4`, `wallet_switchEthereumChain` (125 only),
`eth_accounts`, `eth_chainId`; `wallet_addEthereumChain` for another chain, `eth_sign`, `eth_signTransaction` and
`wallet_sendCalls` are refused with 4200. A user refusal is 4001. A blocklisted origin is refused before it reaches
the user, with the reason shown in the connected-apps list.

## C12. Remote browser

Controller `services/wallet/browser/controller`, base URL `https://browse.paxportwallet.com`; one isolated machine
per session runs `services/wallet/browser/agent` (Chromium driven over the DevTools protocol). Sessions are created
with a C11 token.

| Route | Body | Answer |
|---|---|---|
| `POST /v1/browser/sessions` | `{url, viewport: {width, height, dpr}, touch}` | `{session_id, ticket, stream_url, expires_at}`; `ticket` is single use and lives 60 s |
| `GET /v1/browser/sessions` | none | `{sessions: [{session_id, url, origin, created_at, expires_at}]}` |
| `DELETE /v1/browser/sessions/:id` | none | 204; the machine is destroyed |
| `WSS /v1/browser/sessions/:id/stream?ticket=` | messages below | |

Stream, server to client: binary frames (byte 0 = 1, bytes 1-4 = frame sequence, then a WebP or JPEG image), and JSON
`{type: "state", url, origin, title, secure, loading, can_back, can_forward, tabs: [{id, origin, title}], active_tab}`,
`{type: "pairing", origin}`, `{type: "closed", reason}`. Client to server JSON: `pointer`, `touch`, `wheel`, `key`,
`text`, `nav` (`back`, `forward`, `reload`, `go` with `url`), `tab` (`new`, `close`, `activate`), `viewport`,
`ack` (the server keeps at most two unacknowledged frames).

Limits: HTTPS pages only; private, loopback, link-local and metadata addresses refused at resolution; downloads, file
choosers, notifications, clipboard reads, popups to other schemes and extensions disabled; three tabs; idle 10
minutes; 60 minutes at most; one session per address and a service-wide cap. The agent detects WalletConnect pairing
URIs (navigation to `wc:`, a clipboard write, a QR code in a rendered frame) and reports them with the top-level page
origin to the controller, which calls `POST /internal/v1/pairings`. A session holds no wallet key, token or bearer;
its profile is created empty and destroyed with the machine.

## C13. Android app

- Package `com.paxeer.wallet`, project `apps/wallet-android` (Capacitor 8). The WebView loads
  `https://paxportwallet.com/wallet/`, navigation is limited to that host, other links open in a Custom Tab, and a
  bundled offline page shows when the host is unreachable. The activity sets `FLAG_SECURE`.
- Intent filters: the `wc:` scheme (handed to `POST /v1/connect/pairings` with `source: "deeplink"`) and App Links for
  `https://paxportwallet.com/wallet/` (with `/.well-known/assetlinks.json` served by the wallet web app).
- Native bridge, plugin `PaxeerNative`: `vaultKey.create() -> {created}`, `vaultKey.unlock({reason}) -> {secret}`
  (32 bytes from an Android Keystore key that requires a strong biometric and is invalidated by a new enrolment),
  `vaultKey.remove()`, `resumeLock.configure({afterMs})`, events `appResumed {backgroundMs}` and `deepLink {url}`.
- Resume rule: after at least 30 s in the background with an unlocked device wallet, the app covers its content and
  asks for the biometric before showing it; a cancel or three failures lock the wallet (the PIN is then required).
- The vault's external-secret slot (C6) holds a vault-key copy sealed under `vaultKey` secret; in the app it takes the
  place of the passkey slot.

## C14. Agent wallet management

Owner lane of C4 plus the agent lane routes the create flow uses: `POST /v1/agent/auth/challenge`,
`POST /v1/agent/auth/verify`, `POST /v1/agent/provision`, `GET /v1/agent/me`. Create: the page makes an ed25519 agent
key, signs in as the agent, provisions its wallet, signs the claim over `PXW:AGENT-CLAIM:v1`, claims it as the owner,
and hands the key file to the user once; the page keeps no copy. Revoke is a client plan over existing routes: sweep
every balance to the owner, freeze, set every cap to zero and the mode to read-only, delete every rule. No gateway
route is added.

## C15. Out of contract

Attestor policy, identity binding, the gas station, key delivery, deploys, production settings, mainnet
transactions, DNS records, the WalletConnect project id, the machine-provider account and token, new infrastructure
spend, the Android signing key, the push-messaging project and store submission are owner decisions outside this
contract; no task of either pack performs them.
