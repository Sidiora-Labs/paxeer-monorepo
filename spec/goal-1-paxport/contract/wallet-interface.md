# Wallet interface contract, goal 1

Contract version 1.2.1 (1.1.0, whose C1 and C2 were corrected on 2026-12-05 to the wire behaviour the wallet gateway has and the live clients read, in 1.1.1 and again in 1.1.2 for the unresolved-nonce answers and request ids; 1.2.0 of the same day states, after a check of every section against the current code, the C2 outcome values, the C4 budget routes and claim answers, the C6 package surface, the C11 internal authentication, refused origins and CORS, and the C12 refusals and CORS; 1.2.1 states the same-key repeat of C1 as the gateway answers it; see RULINGS.md of goal 1). Frozen for the whole of goal 1. Both packs carry this file byte for byte:
`spec/goal-1-paxport/contract/wallet-interface.md` in paxeer-monorepo and `spec/goal-1-evoswap/contract/wallet-interface.md`
in EvoSwap. A change is a new contract version, a new member digest in both packs and a new version of both packs.

Baselines: paxeer-monorepo `4e16b031085d93251f04108172d29b33bb29e022`, EvoSwap `0fa484ea89067699c2a584ef5eab85aedaafbc0a`.

## C1. Wallet gateway, human lane

Base URL `https://connect.paxportwallet.com`. Every route takes `Authorization: Bearer <identity access token>` (C5).
Bodies are strict JSON; unknown keys are refused with 400 `invalid_body`. Every refusal body carries `error`. Refusals
before signing (policy, rate limit, nonce reservation) carry `request_id` (and on `/send` `message`) in the body; answers
that complete signing or broadcast (success, the 202 bodies, broadcast-stage refusals) carry the `x-request-id` header. The baseline is paxeer-monorepo `4e16b031`;
where the deployed gateway (`703a50ceed`) differs, the row says so.

| Route | Body | Success | Other answers |
|---|---|---|---|
| `POST /v1/wallet/provision` | optional `{stage?: "wallet" \| "identity", funding?: "self"}` | 200 `{wallet, identityBinding, provisioning?}`. `wallet` always holds `id, address, chain_id, kind, created_at, last_used_at`; `did, main_account_id, binding_state` are present when the gateway has its provisioning dependencies configured (as deployed) and absent otherwise, so clients treat them as optional. The existing wallet when the user has one | with attestors configured and no key for the wallet: 503 `wallet_key_missing` on the identity stage; with the binding tenant set and no attestors: 503 `attestors_unconfigured`; with neither, the stage is not honoured and the standard wallet is answered (200); 409 `binding_refused`; 503 `attestor_unavailable`; 500 `wallet_provision_failed` |
| `GET /v1/wallet/me` | none | 200 `{identityBinding, capsContext, wallet, chain: {id, rpc_url, explorer_url}, kernel}` | 404 `no_wallet` |
| `POST /v1/wallet/send` | `{tx: {to?, value?, data?, gas?, maxFeePerGas?, maxPriorityFeePerGas? (decimal strings), nonce?, chainId? (integers)}}`; optional header `Idempotency-Key`: 1-128 characters of `[A-Za-z0-9._:-]` (anything else 400 `invalid_body`; the deployed gateway ignores the header) | 200 `{tx_hash, address, chain_id, receipt, rung}` | 202 bodies of C2 (`error: "sequencer_receipt_unavailable"`, `error: "outcome_unknown"`, `status: "held"`); C2 refusals. A repeat with the same key, also after a gateway restart, never signs or broadcasts the first transaction again: while it is pending (no receipt, or receipt rung `submitted`) 202 `{error: "outcome_unknown"` (or `status: "held"` at rung `submitted`)`, tx_hash, nonce, retry, poll, outcome_url, must_not_resubmit: true, address, chain_id}`; with a receipt 200 `{tx_hash, nonce, receipt, rung, address, chain_id}`; final without a receipt 200 with the `GET /v1/wallet/send/:hash` outcome plus `address, chain_id`. When the first transaction's recorded phase is rejected or absent (refused by the chain or never found; its nonce is free), the key is released and the repeat is a new send. The deployed gateway has no key replay |
| `GET /v1/wallet/send/:hash` | none | 200 `{status: "pending" \| "mined" \| "replaced" \| "not_found_final", tx_hash, nonce, nonce_free}` | 400 or 404 `send_failed` (not on the deployed gateway) |
| `POST /v1/wallet/sign` | as send | 200 `{signed_tx, address, chain_id, nonce, broadcast_deadline}` | C2 |
| `POST /v1/wallet/sign-message` | `{message}`, 1-10,000 characters, signed as EIP-191 text | 200 `{signature, address}` | C2 |
| `POST /v1/wallet/sign-typed-data` | `{typedData}` or `{typed_data}`: `{domain, types, primaryType, message}`, `domain` required | 200 `{signature, address}` | C2 |

Gateway nonces are read at `latest`; a supplied nonce is reserved and checked. A client never resubmits an answer that
carries `must_not_resubmit`. The gateway's `/healthz` lists `capabilities` (`idempotency-key`, `send-outcome`) from
the goal-1 gateway onward; a client sends `Idempotency-Key` and reads `outcome_url` only when the gateway lists them,
so the new wallet app also works against the deployed gateway.

## C2. Refusal and outcome codes (closed set)

The codes the gateway sends on the human lane at the baseline. The gateway's contract test
(`services/wallet/gateway/test/contract-goal1.test.ts`, task `p0.gateway-contract`) pins every row.

| Family | Status and body | Client rule |
|---|---|---|
| unauthorized | 401, missing or rejected bearer | refresh the session once, then sign out |
| policy | 403 `{error: "TX_VALUE_CAP" \| "DAILY_VALUE_CAP" \| "RATE_LIMIT" \| "WALLET_DISABLED", message}`; 503 `{error: "POLICY_UNAVAILABLE", message}` | one plain sentence each; never the raw code |
| rate limiter | 429 `{error: "rate_limited", scope: "client" \| "account", limit_per_minute, retry_after_seconds, message}` | wait `retry_after_seconds`, then retry |
| transaction refusals of `POST /v1/wallet/send` | `error` from the closed set `nonce_gap`, `nonce_used`, `nonce_gap_pending`, `insufficient_funds`, `simulation_failed`, `send_in_progress`, `send_failed`, with `message`, `expected_nonce` and `supplied_nonce` where they apply, `request_id` as C1 states, and the earlier code in `legacy_code` (`nonce_conflict`, `nonce_unresolved`, `nonce_below_latest`, `nonce_outstanding`, `send_rejected`). Nonce codes and `send_in_progress` are 409; `nonce_gap_pending` covers an outstanding nonce the RPC members could not resolve (`legacy_code: "nonce_unresolved"`) and a nonce conflict at broadcast (`legacy_code: "nonce_conflict"`, request id in the header only); `send_failed` with `legacy_code: "send_rejected"` is 422 with `request_id` in the body; `simulation_failed` is 422 | read again once, then show "Another transaction from this account is still settling." for the nonce codes and `send_in_progress`; the revert reason where present |
| refusals of the other signing routes (`sign`, `sign-message`, `sign-typed-data`) | the code in `error` as is: 409 `nonce_gap` (with `expected_nonce`, `supplied_nonce`), `nonce_below_latest`, `nonce_outstanding`, `send_in_progress`; 503 `nonce_unresolved` with `{nonce, unreachable, members}` when an outstanding nonce cannot be resolved; 422 `simulation_failed`; 503 with `replication_pending: true` while custody authority is still replicating | as for send |
| outcome pending | 202 `{error: "outcome_unknown", tx_hash, nonce, retry, poll, outcome_url, must_not_resubmit: true}` (also the answer to a broadcast whose outcome is unknown or an RPC failure after signing); 202 `{error: "sequencer_receipt_unavailable", tx_hash, address, chain_id, rung: "submitted", retry, poll, must_not_resubmit: true}`; 202 `{status: "held", tx_hash, nonce, retry, poll, outcome_url, must_not_resubmit: true}` | sent or possibly sent: track by hash or `outcome_url`; never resubmit. In every 202 body `retry` is the string `"poll_receipt"` and `poll` the string `"eth_getTransactionReceipt"` |

Accept-both rule: until the goal-1 gateway is deployed, the deployed gateway (`703a50ceed`) sends the earlier codes
in `error` (`nonce_conflict`, `nonce_below_latest`, `nonce_outstanding`, 422 `send_rejected` with `detail`), no
`legacy_code`, no `held` and no `outcome_url`. Clients map `error` and `legacy_code` both, so they work against either.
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
`GET` and `POST …/rules`, `DELETE …/rules/{id}`, `GET` and `POST …/budgets`, `DELETE …/budgets/{budgetId}`, `POST …/fund`,
`POST …/sweep`, `GET …/activity`. Fund and sweep take their nonce from the gateway's nonce lease; the client sends none.

Claim: the agent signs over its DID, the owner's user id and the expiry (`agentClaimDigest(did, ownerUserId, expiry)`), so
the owner's page shows the signed-in person's user id for the agent to sign and takes `expires` and `signature` back. Answers
of the claim route: 200; 400 `invalid_body` or `malformed_did`; 401 `claim_expired`, `claim_expiry_too_far`,
`bad_claim_signature` (a refused claim, not an expired session: a client does not refresh or sign out on these codes); 404
`not_found`; 409 `already_owned`; 503 with `replication_pending: true`.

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
  send to a gateway whose `/healthz` lists the capability (C1; read right before the send, after every local check)
  and maps C2 (`error` and `legacy_code`) to typed errors `{code, status, retryable}`. `createOwnerClient({gatewayUrl, getAccessToken})`
  serves C4.
- `@paxeer/wallet-vault`: `openVault({indexedDB, crypto, credentials?, clock, hostname, broadcast?})` (`broadcast`: an
  optional BroadcastChannel factory for the cross-tab session rule of C7); vault methods `create`,
  `restore`, `importKey`, `unlock({pin} | {passkey})`, `lock`, `prove`, `reveal`, `changePin`, `addPasskey`,
  `removePasskey`, `accounts`, `derive`, `rename`, `remove`, `provider(accountId, confirm)`; session rule of C7;
  `./legacy`: `findLegacyWallet({indexedDB, localStorage})` and `openLegacyWallet(record, oldPin)` returning the whole
  old wallet: `{entropy?, accounts: [{kind: "derived", index, name} | {kind: "imported", bytes, name}], nextAccountIndex?}`
  (both old record kinds hold a phrase plus derived and imported accounts).
- `@paxeer/wallet-core`: `./approval` (request model, call facts, `registerReviewed(build)`, `takeReviewed(tx)`),
  `./payment` (`parsePaymentUri`, `buildPaymentUri` with the EIP-681 forms `ethereum:<address>@<chainId>?value=<wei>`
  and `ethereum:<token>@<chainId>/transfer?address=<recipient>&uint256=<base units>`, `validateSend`, `feePolicy`), `./contacts`
  (`createContacts(store)` over `{get, set}`), `./swap` (`quoteRoutes`: the routed quotes of the
  app's `getSwapQuotes`; `buildSwap(quote, params, account)`; `executeSwap(signerOrProvider, quote, params, options?)`
  over an ethers Signer or an EIP-1193 provider; the chain constants, journal storage, token metadata cache and logo
  rewrite are injected ports), `./names` (`namesConfig(env)`, `lookup`, `register`, `renew`, `transfer`, `setPrimary`; the app keeps its
  own names `lookupDomain`, `registerName`, `renewName`, `transferName`, `setPrimaryName` as aliases), `./connect`
  (`createConnectClient({baseUrl, signIn, fetch})`: SIWE sign-in, event stream, proposals, requests, sessions,
  `toApprovalRequest(dappRequest)`; C11), `./browser` (`createBrowserClient({baseUrl, token, WebSocket?,
  createImageBitmap?, canvas?})`: sessions, stream decoding to image bitmaps, input encoding; the browser facilities are
  optional injections that default to the globals at call time; C12), `./agents` (`agentPlans`: policy presets and validation, the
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
| `POST /internal/v1/pairings` | `{uri, origin, owner, browser_session}`, `Authorization: Bearer <CONNECT_INTERNAL_TOKEN>` (compared in constant time; the controller sends the same setting) | `{pairing_id}`; only the browser controller (C12) may call it |

Proposal and request fields: `origin` (the dApp origin), `origin_status` (`verified`: the page origin as the Paxeer
browser loaded it; `attested`: confirmed by the relay verification service; `unverified`: the dApp's own metadata
only), `risk` (`blocklisted`, `lookalike_of`, `unlimited_approval`, `permit`, `set_approval_for_all`,
`contract_transfer`, `simulation_failed`; a domain-age flag is not produced in goal 1), `simulation` (`{ok, gas, revert_reason?}`), `method`, `params`,
`chain_id`, `expires_at` (5 minutes for a request).

Methods: `eth_sendTransaction`, `personal_sign`, `eth_signTypedData_v4`, `wallet_switchEthereumChain` (125 only),
`eth_accounts`, `eth_chainId`; `wallet_addEthereumChain` for another chain, `eth_sign`, `eth_signTransaction` and
`wallet_sendCalls` are refused with 4200. A user refusal is 4001. A blocklisted origin is refused before it reaches
the user (no proposal event; the broker logs the refusal), so it never appears in the connected-apps list.
A sign-in is made by the active account; a request for an account that is not active is refused as the wallet's
approval rules require, and the connected-apps list shows the accounts that hold a live sign-in.

CORS (broker and C12 controller): allowed origins `https://paxportwallet.com` and `https://evoswap.app`; request headers
`Content-Type`, `Authorization`, `Last-Event-ID`; methods `GET`, `POST`, `DELETE`; credentials false (the token travels
in `Authorization`, also for the event stream, which clients read with a fetch-based Server-Sent Events reader).

## C12. Remote browser

Controller `services/wallet/browser/controller`, base URL `https://browse.paxportwallet.com`; one isolated machine
per session runs `services/wallet/browser/agent` (Chromium driven over the DevTools protocol). Sessions are created
with a C11 token.

| Route | Body | Answer |
|---|---|---|
| `POST /v1/browser/sessions` | `{url, viewport: {width, height, dpr}, touch}` | `{session_id, ticket, stream_url, expires_at}`; `ticket` is single use and lives 60 s. A start address the limits refuse: 422 `{error: "address_refused", reason: "not_https" \| "private_address" \| "unresolvable"}`; the session cap: 429 `{error: "session_limit"}` |
| `GET /v1/browser/sessions` | none | `{sessions: [{session_id, url, origin, created_at, expires_at}]}` |
| `DELETE /v1/browser/sessions/:id` | none | 204; the machine is destroyed |
| `WSS /v1/browser/sessions/:id/stream?ticket=` | messages below | |

Stream, server to client: binary frames (byte 0 = 1, bytes 1-4 = frame sequence, then a WebP or JPEG image), and JSON
`{type: "state", url, origin, title, secure, loading, can_back, can_forward, tabs: [{id, origin, title}], active_tab}`,
`{type: "pairing", origin}`, `{type: "refused", url, reason}` (a navigation the limits refuse; the page stays),
`{type: "closed", reason}`. Client to server JSON: `pointer`, `touch`, `wheel`, `key`,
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
