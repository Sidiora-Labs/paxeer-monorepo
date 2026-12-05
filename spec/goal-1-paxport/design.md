# Goal 1 design: the EvoSwap interface carries the Paxeer wallet

Design member of both goal-1 packs, revision 0.2.0 (identical bytes in `spec/goal-1-paxport/design.md` and `spec/goal-1-evoswap/design.md`).
Product and tool facts only. The interface between the two repositories is the contract member `contract/wallet-interface.md`.

## 1. Shape

- EvoSwap's web interface becomes the wallet-and-swap interface on its desktop (DesignX) and phone (Konsta) interfaces,
  sharing hooks only; every wallet module is lazy; the first load stays within 250 kB Brotli per interface.
- The wallet logic lives in three paxeer-monorepo packages: `@paxeer/wallet` 0.2.0 (`sdk/wallet`, gateway SDK),
  `@paxeer/wallet-vault` 0.1.0 (`sdk/wallet-vault`, device wallet), `@paxeer/wallet-core` 0.1.0 (`sdk/wallet-core`,
  approvals, payments, contacts, pool router, names). The wallet app consumes them through source aliases and keeps
  re-exports at the old module paths; EvoSwap consumes the released tarballs, vendored under `vendor/paxeer/` and
  checked against `vendor/paxeer/release.json`.
- Dependencies run one way: EvoSwap depends on the monorepo packages and the live gateway; the monorepo never imports
  EvoSwap. Design tokens stay in EvoSwap's `web/src/styles/tokens.css`.
- The new Paxport PWA (`apps/wallet`) stays live during goal 1 and gains the old Paxport features it lacks; the end
  state serves both hosts from EvoSwap's codebase after a parity gate, outside goal 1.

## 2. EvoSwap navigation and layout

- Wallet takes the place of Portfolio: desktop header links Swap, Wallet, Agents; phone tabs Swap, Wallet, Agents,
  Settings. `#/portfolio` redirects to `#/wallet`.
- Desktop routes: `#/wallet`, `#/wallet/send`, `#/wallet/receive`, `#/wallet/activity`, `#/wallet/tx/<hash>`,
  `#/wallet/token/<address>`, `#/wallet/accounts`, `#/wallet/contacts`, `#/wallet/names`, `#/settings`,
  `#/settings/<section>` (security, display, advanced, about). The phone pushes the same paths.
- The wallet page uses the `wide` layout (holdings and actions, then the portfolio analytics); forms use the centred
  480 px card; reviews use morph-confirm on desktop and the confirm sheet on the phone; lock and setup are full-window
  layers.
- Reads: the explorer through `@evoswap/sdk` (Blockscout v2 at `api.paxscan.io`), independent of the engine asset
  list; PAX and SID prices from the engine charts; stablecoins at par; other tokens from the explorer exchange rate.

## 3. Custody

- Embedded: one key per identity at the wallet gateway, the same on every host; signs behind the gateway policy.
- Device: per origin, IndexedDB `paxeer-wallet-v2`, passkey rp id = hostname, the session rule of contract C7; moves
  between hosts only by recovery phrase; no cross-origin key bridge.
- Browser wallets: EIP-6963 on both interfaces.
- Every device signature passes the approval prompt; a reviewed transaction is registered and signs without a second
  prompt; embedded messages and typed data prompt in EvoSwap.

## 4. Migration

- Embedded users keep their address on every host; EvoSwap keeps its session key `evoswap.auth`.
- Old Paxport self-custody users on paxportwallet.com bring an old `paxport-wallet-v2` vault or older records into the
  device wallet with the old PIN; the old records stay until they confirm removal.
- New Paxport device wallets open unchanged from any build served on paxportwallet.com (same database and rp id).

## 5. dApp browser and dApp connections

- The browser inside the wallet is a remote streamed browser: one isolated machine per session runs Chromium with an
  empty profile (`services/wallet/browser/agent`), and the controller (`services/wallet/browser/controller`,
  `browse.paxportwallet.com`) hands out single-use tickets and proxies a WSS stream of screencast frames and input.
  The session holds no wallet key, token or bearer and is destroyed at the end.
- No provider is injected into any page. Every dApp, inside the remote browser or in any other browser or device,
  connects over WalletConnect v2 to the connection broker (`services/wallet/connect`, `link.paxportwallet.com`), the
  wallet side for every account kind, with SIWE identity per account. The browser agent detects pairing URIs (wc:
  navigation, clipboard write, QR in a frame) and the controller hands them to the broker with the verified origin.
- Every proposal and request becomes an approval in the wallet UI with origin, origin status (verified, attested,
  unverified), risk flags and a simulation; the active account signs; the broker only relays. Settings > Connected apps
  lists and revokes sessions. A blocklisted origin is refused before the user sees it.
- Caps: one session per address, a service-wide cap, idle 10 minutes, 60 minutes at most, no warm pool by default.

## 6. Android app

- Capacitor 8 shell `com.paxeer.wallet` in `apps/wallet-android` loading `https://paxportwallet.com/wallet/`, with a
  bundled offline page and `FLAG_SECURE`.
- Native biometric lock on resume: after 30 s in the background with an unlocked device wallet the content is covered
  until a strong biometric succeeds; a cancel or three failures lock the wallet. A Keystore key gated by the biometric
  releases the secret of the vault external-secret slot. `wc:` links become pairings; App Links open wallet routes.

## 7. Agent wallet management

- One screen on both interfaces over the owner lane and the agent lane (contract C14) and `@paxeer/wallet-core`
  `./agents`: list, create (key file handed over once), claim, fund, mode, caps, budgets, rules, activity, pause and
  resume, withdraw and revoke (a plan over existing routes). No gateway route is added.

## 8. Out of scope

Owner decisions (custody words, attestor policy, gas station, identity binding, deploys, production settings, mainnet
transactions, identity-provider settings, registry publish, DNS, new infrastructure spend, signing keys, store
submission, host cutover); features ruled out (the old injected bridge, Buy and Sell, the assistant chat, the Paxeer
DAO, CrossVerse and Points tiles); funded accounts; EvoSwap step 4 audit and polish; Discover, surface pages, network
account page, push and a service worker on EvoSwap (they stay on the Paxport host until cutover).

## 9. Capability table (new Paxport capability against EvoSwap goal 1)

carry = EvoSwap gains it; align = EvoSwap has it and moves onto the packages or the current gateway; hold = stays on
the Paxport host in goal 1; no = not carried.

| Capability | Name | EvoSwap at the baseline | Goal 1 |
|---|---|---|---|
| PXN-001 | Route grammar and deep links | partial | carry: two-segment desktop routes `#/wallet/<page>[/<id>]` as the phone parser does |
| PXN-002 | Tab stacks and history | partial | align: wallet pages pushed on the phone stack, routes on desktop |
| PXN-003 | Phone sheets | present | align |
| PXN-004 | Discard prompt, flow holds | partial | carry: holds for send, setup, unlock, reveal; discard prompt on typed send data |
| PXN-005 | Phone chrome | present | align: Portfolio tab becomes Wallet; four tabs kept (fit test) |
| PXN-006 | Phone or desktop interface | present | align |
| PXN-007 | Desktop frame | present | align: header link Portfolio becomes Wallet |
| PXN-008 | Desktop dialogs and window layer | present | align |
| PXN-009 | Command palette | present | carry: wallet commands (send, receive, copy address, switch account, lock) |
| PXN-010 | Theme | present | align |
| PXN-011 | Component kit | present | align: wallet views built on EvoSwap's kits |
| PXN-012 | Focus ring only under keyboard | present (EvoSwap ahead) | align |
| PXN-013 | Ten languages | present | carry: a `wallet` namespace in all fifteen |
| PXN-014 | Display currency | missing | carry |
| PXN-015 | Networks, virtual networks, custom RPC | missing | no: EvoSwap's CSP fixes `connect-src`, so a user-chosen RPC origin cannot be reached; virtual networks are refused by activity and history (`aw/app/api/wallet/[...path]/route.ts:259-274`) |
| PXN-016 | Advanced settings | missing | carry for device accounts (fee mode, custom nonce) |
| PXN-017 | Settings and search | partial | carry: desktop `#/settings` and wallet sections on both |
| PXN-018 | Installable app | missing | carry: self-hosted manifest |
| PXN-019 | Service worker and offline page | missing | hold: the release watch owns updates; a worker is a cutover item |
| PXN-020 | App update | present (EvoSwap ahead) | align |
| PXN-021 | Offline pill, splash, What's New | partial | no: What's New and splash are not part of EvoSwap's standard |
| PXN-022 | Device storage registry | partial | carry: wallet records through the package's storage port, keys `evoswap.wallet.v1:*` |
| PXN-023 | Privacy page, headers, error reporting | present | align (no error-reporting vendor added) |
| PXN-024 | First run and custody choice | partial | carry: "Create or restore a wallet on this device" |
| PXN-025 | Embedded sign-in | present | align: providers from one setting (Discord, Apple, X as configured) |
| PXN-026 | Embedded provisioning | present | align onto `@paxeer/wallet` |
| PXN-027 | Embedded device lock | missing | carry |
| PXN-028 | Device wallet: create | missing | carry |
| PXN-029 | Restore phrase, import key | missing | carry |
| PXN-030 | Device vault encryption | missing | carry through `@paxeer/wallet-vault` |
| PXN-031 | PIN with back-off | missing | carry |
| PXN-032 | Passkey unlock | missing | carry (rp id `evoswap.app`) |
| PXN-033 | Auto-lock | missing | carry with choices 5/15/30/60, default 15 (decision 4205) |
| PXN-034 | Unlocked across reloads and tabs | missing | carry, kept-session rule from the start |
| PXN-035 | Fresh proof for sensitive steps | missing | carry |
| PXN-036 | Forgot PIN | missing | carry |
| PXN-037 | Reveal phrase or key | missing | carry |
| PXN-038 | Change PIN | missing | carry |
| PXN-039 | Remove wallet or account | missing | carry |
| PXN-040 | Several accounts | missing | carry |
| PXN-041 | Browser wallets | present | align |
| PXN-042 | Sign out | present | align |
| PXN-043 | Export embedded key | absent in both | no: no gateway route; custody policy is the owner word |
| PXN-044 | Embedded send | present | align onto the SDK provider; generic send |
| PXN-045 | Send idempotency and outcome lookup | missing | carry through the SDK once the gateway admits `Idempotency-Key` (contract C3) |
| PXN-046 | Device send | missing | carry |
| PXN-047 | Contract calls | partial | carry for device accounts |
| PXN-048 | Message signing | partial | carry with an approval prompt |
| PXN-049 | Typed data | partial | align: route checked against the live gateway contract; the production flag stays a release setting |
| PXN-050 | In-app approval prompt | partial | carry: device accounts, embedded messages and typed data |
| PXN-051 | Sponsored fees | missing | no: `WALLET_GAS_STATION_URL` stays unset (standing stop) |
| PXN-052 | EVM review, approve, sign | missing | no: attestor custody only, not reached by any client |
| PXN-053 | LayerX send authorization | missing | no: bound wallet and attestor key only |
| PXN-054 | Identity binding | missing | no: gated on "binding yes" |
| PXN-055 | Threshold custody | n/a | no UI; EvoSwap's vault and `Order` in the attestor policy is the owner custody word |
| PXN-056 | Custody inventory and key delivery | n/a | no |
| PXN-057 | Import from the old embedded wallet | n/a | no (already done for 176 wallets) |
| PXN-058 | Signing policy and rate limits | present | align to the closed refusal codes |
| PXN-059 | Wallet for other sites | absent in both | carry: dApps in any browser connect over WalletConnect through the broker; no injected provider (ruling on PXO-053) |
| PXN-060 | WalletConnect | absent in both | carry: the broker is the wallet side (ARCHITECTURE §10); the project id is the owner word |
| PXN-061 | Portfolio total and day change | partial | carry: every holding valued, PAX and SID included |
| PXN-062 | Token holdings | partial | carry: every ERC-20 the explorer lists |
| PXN-063 | Manage tokens | missing | carry |
| PXN-064 | Instant balance after a send | partial | carry for sends |
| PXN-065 | Portfolio value chart | present (EvoSwap ahead) | align |
| PXN-066 | Recent activity | partial | carry: all transfers |
| PXN-067 | Token detail | partial | carry: `#/wallet/token/<address>` |
| PXN-068 | Send: token and recipient | missing | carry |
| PXN-069 | Send: amount and fee | missing | carry |
| PXN-070 | Send: review and submit | missing | carry |
| PXN-071 | Send: result and tracking | missing | carry |
| PXN-072 | Payment links and QR | missing | carry (CSP `camera=(self)`) |
| PXN-073 | Receive | partial | carry: QR page, full address on the phone |
| PXN-074 | Swap form and routed quotes | partial (other venue) | carry for tokens the engine does not quote: the pool router from `@paxeer/wallet-core` behind EvoSwap's confirm card |
| PXN-075 | Swap token chooser | partial | carry: held tokens outside the engine list |
| PXN-076 | Swap review and execution | present | align |
| PXN-077 | Swap result and errors | present | align |
| PXN-078 | Names: register | missing | carry behind the same configuration gate as the Paxport host |
| PXN-079 | Names: my names | missing | carry, same gate |
| PXN-080 | Contacts | missing | carry |
| PXN-081 | Activity | partial | carry |
| PXN-082 | Transaction detail | missing | carry |
| PXN-083 | Discover rankings | missing | hold: pool rankings need the keyed proxy of the Paxport host |
| PXN-084 | Discover search and tiles | missing | hold, same reason |
| PXN-085 | Network account page | missing | hold: identity binding is off |
| PXN-086 | Move value across the network | missing | no: refuses unbound accounts |
| PXN-087 | Bridge surface | missing | hold: relayer served nowhere |
| PXN-088 | Exchange surface | missing | hold: developer-grade, perps gateway setting |
| PXN-089 | Launchpad surface | missing | hold |
| PXN-090 | Fee token surface | missing | no: needs the gas station |
| PXN-091 | Web data surface | missing | hold |
| PXN-092 | Inference surface | missing | hold |
| PXN-093 | Push notifications | missing | hold: needs a service worker (cutover item) |
| PXN-094 | Incoming transfer notices | missing | carry as an in-page notice while open (phone toast; desktop status line) |
| PXN-095 | Campaign notices | missing | no |
| PXN-096 | Chat assistant | missing | no: ruled no; replaced by the agent wallet screen |
| PXN-097 | Points balance | missing | no: no live upstream |
| PXN-098 | Fiat on-ramp | absent in both | no: ruled no (PXO-060) |
| PXN-099 | Token icons | partial | carry: the wallet's bundled icon set plus monograms; no remote icons (CSP `img-src`) |
| PXN-100 | Agent wallets (agent lane) | partial | align: MCP writes need request signatures and attestor custody; the MCP change is outside the web interface and is not in goal 1 |
| PXN-101 | Agent claim | broken against the new gateway (strict body) | carry: claim with the counter-signature, and create, in the agent wallet screen |
| PXN-102 | Owner controls | partial (presets, rule delete only) | carry: full policy, caps, budgets, rule create and delete, pause, revoke in the agent wallet screen |
| PXN-103 | Owner fund and sweep | partial | align: both routes exist with gateway nonces; Withdraw re-enabled |
| PXN-104 | Agent durable actions, precompiles | n/a | no |
| PXN-105 | Health and readiness | n/a | no |
