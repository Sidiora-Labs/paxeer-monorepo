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


## Shared seams and declared interfaces (parallel execution, 2026-12-05)

Tasks run in parallel; dependencies may not have landed. Build against the contract, the task texts and this section. Where this
section gives the exact content of a shared file, a task that needs it and does not find it on its base creates it byte for byte
(the file is in its writes), so parallel landings merge cleanly. Report every stub and assumed interface in the final message.

### EvoSwap: wallet page data (task e1.seams)

`web/src/features/wallet-ui/data.tsx`, exactly:

```tsx
import { createContext, useContext, type ReactNode } from "react";
import type { Address } from "viem";
import type { EvoSwapClient } from "@evoswap/sdk";

/** What every wallet page, screen and layer reads; the shells provide it (task e1.seams). */
export interface WalletData {
  readonly engine: EvoSwapClient;
  readonly paxscanUrl: string;
  readonly explorerUrl: string;
  readonly vault: Address;
  readonly rpcUrl: string;
}

const WalletDataContext = createContext<WalletData | null>(null);

export function WalletDataProvider({ value, children }: { readonly value: WalletData; readonly children: ReactNode }) {
  return <WalletDataContext.Provider value={value}>{children}</WalletDataContext.Provider>;
}

/** Throws outside the provider, so a page mounted without a shell fails loudly. */
export function useWalletData(): WalletData {
  const value = useContext(WalletDataContext);
  if (!value) throw new Error("useWalletData: rendered outside WalletDataProvider");
  return value;
}
```

Pages and screens call `useWalletData()`; their tests wrap them in `WalletDataProvider`. e1.seams wraps the wallet pages, screens and
layers of `src/main.tsx` and `src/mobile/MobileApp.tsx` in it.
The unit `features.wallet-ui.data` is inventoried once, by e1.seams in `web/test-inventory.d/wallet-seams.json`; no other
fragment lists it (a second entry fails the test gate).

### EvoSwap: phone visual scenarios per area (task e1.seams)

Each task with phone visual units adds `web/e2e/mobile/reach/<area>.ts` exporting
`export const REACH: Readonly<Record<string, Readonly<Record<string, (page: Page) => Promise<Locator>>>>>` (unit id, then state, then a
scenario returning the unit's locator), the same shape as the table in `web/e2e/mobile/visual.spec.ts`, which merges every module of
that directory (e1.seams). Until e1.seams lands, the phone visual coverage case may fail on the task's base; that is expected.

### Wallet packages and services

Contract: wallet-interface.md 1.2.1. Sources, cited in comments as: `PAX/` and `DELTA/` = paxeer-monorepo paths (`DELTA/`:
the trunk of 2026-12-05 07:20Z, `PAX/`: the trunk of 05:01Z), `EVO/` = evoswap paths.
`EVO/web/src/features/paxeer/contract.ts` was pinned to contract 1.1.2 when this was written (e0.contract-port moves it to 1.2.1) and
has payload shapes that the code does not have. Where it disagrees with the code, the code shape below wins and a `CONFLICT` comment says so.
`UNSETTLED` marks a name or shape that neither the contract nor any code fixes. Treat it as a proposal and confirm
it with the task that owns the file.

Shared aliases (each package declares its own copy; vault and core take no `@paxeer/wallet` dependency, per p2.vault-move do_6, p2.core-approval do_5 and p2.names do_7):

```ts
type Hex = `0x${string}`;
type Address = `0x${string}`;
interface Eip1193Provider { request(args: { method: string; params?: readonly unknown[] | object }): Promise<unknown>; }
/** DELTA/sdk/wallet/src/provider.ts:71. One confirm shape for gateway, vault and core. */
interface ConfirmRequest { method: string; params: readonly unknown[]; }
type Confirm = (request: ConfirmRequest) => boolean | Promise<boolean>;
```

#### 1. `@paxeer/wallet`

```ts
// ---- @paxeer/wallet/provider  (DELTA/sdk/wallet/src/gateway-provider.ts, errors.ts, capabilities.ts)
export type GatewayCapability = 'idempotency-key' | 'send-outcome';           // capabilities.ts; read from /healthz before each send
export declare const GATEWAY_CODES: readonly GatewayCode[];                 // = GATEWAY_REFUSAL_REASONS
/** C2 closed set as the client normalises it (errors.ts:91). Legacy codes map: nonce_below_latest->nonce_used,
 *  nonce_outstanding->send_in_progress, nonce_conflict|nonce_unresolved->nonce_gap_pending, send_rejected->send_failed,
 *  policy_unavailable->POLICY_UNAVAILABLE. Any code outside the set becomes 'gateway_error' (C2 "any other code"). */
export type GatewayCode =
  | 'unauthorized' | 'invalid_body' | 'no_wallet' | 'wallet_provision_failed' | 'sign_failed'
  | 'send_failed' | 'nonce_gap' | 'nonce_used' | 'nonce_gap_pending' | 'send_in_progress'
  | 'insufficient_funds' | 'simulation_failed'
  | 'nonce_conflict' | 'nonce_below_latest' | 'nonce_outstanding' | 'nonce_unresolved' | 'send_rejected' | 'policy_unavailable'
  | 'rate_limited' | 'rate_limited_client' | 'rate_limited_account'
  | 'TX_VALUE_CAP' | 'DAILY_VALUE_CAP' | 'RATE_LIMIT' | 'WALLET_DISABLED' | 'POLICY_UNAVAILABLE'
  | 'broadcast_failed' | 'rpc_unavailable' | 'sequencer_receipt_unavailable' | 'outcome_unknown'
  | 'broadcast_outcome_unknown' | 'signing_unknown' | 'held'
  | 'gateway_error';

/** The typed refusal error {code, status, retryable} of C6. Thrown by GatewayProvider.request. */
export declare class GatewayProviderError extends Error {
  readonly name: 'GatewayProviderError';
  readonly code: GatewayCode;
  readonly status: number;                     // HTTP status; 401 for a missing token
  readonly retryable: boolean;
  readonly scope?: 'client' | 'account';        // 429 rate limiter only
  readonly retry_after_seconds?: number;        // 429 rate limiter only
  constructor(code: GatewayCode, status: number, body?: unknown);
}

/** A 202 answer (or any body with must_not_resubmit) is RETURNED, not thrown, from eth_sendTransaction. */
export interface GatewayPendingOutcome {
  readonly status: 'pending';
  readonly code: GatewayCode;                   // outcome_unknown | sequencer_receipt_unavailable | held | ...
  readonly retryable: false;
  readonly must_not_resubmit: true;
  readonly tx_hash?: string;
  readonly outcome_url?: string;                // only when /healthz lists 'send-outcome'
}

export interface GatewayProviderOptions {
  gatewayUrl: string;
  chainId: number;                              // positive safe integer, else the constructor throws
  getAccessToken: () => Promise<string | null>;
  confirm: Confirm;
  // CONFLICT: EVO contract.ts types confirm as (ApprovalRequest{accountId,method,params,facts}) => Promise<boolean>. Code wins.
  fetch?: typeof fetch;
}

/** EIP-1193: eth_accounts, eth_requestAccounts, eth_chainId, eth_sendTransaction, personal_sign,
 *  eth_signTypedData_v4; reads forwarded to the chain RPC from GET /v1/wallet/me. Extends PaxeerProvider (provider.ts:202). */
export declare class GatewayProvider implements Eip1193Provider {
  constructor(options: GatewayProviderOptions);
  request(args: { method: string; params?: readonly unknown[] | object }): Promise<unknown>; // GatewayPendingOutcome for a 202
}
export declare function createGatewayProvider(options: GatewayProviderOptions): GatewayProvider;

export interface GatewayOwnerOptions { gatewayUrl: string; getAccessToken: () => Promise<string | null>; fetch?: typeof fetch; }
/** A null token throws GatewayProviderError('unauthorized', 401). Route refusals throw GatewayClientError. */
export declare function createOwnerClient(options: GatewayOwnerOptions): OwnerClient;

// ---- @paxeer/wallet/owner  (PAX/sdk/wallet/src/owner.ts; also used by ./provider)
export type AgentMode = 'read_only' | 'trade_only' | 'full';
export interface AgentPolicy {
  mode: AgentMode; max_tx_value_wei: string; max_daily_value_wei: string; rate_limit_per_min: number;
  max_approve_wei: string; allow_native_transfer: boolean; withdrawal_allowlist_only: boolean; daily_reset_utc_hour: number;
}
export type AgentPolicyPatch = {
  mode?: AgentMode; max_tx_value_wei?: string | null; max_daily_value_wei?: string | null; rate_limit_per_min?: number | null;
  max_approve_wei?: string | null; allow_native_transfer?: boolean; withdrawal_allowlist_only?: boolean; daily_reset_utc_hour?: number;
};
export interface AgentRuleInput {
  effect: 'allow' | 'deny'; subject: 'contract' | 'selector' | 'token' | 'address' | 'withdrawal';
  value: string; max_value_wei?: string | null; note?: string | null;
}
export interface AgentRule extends Omit<AgentRuleInput, 'max_value_wei' | 'note'> { id: string; max_value_wei: string | null; note: string | null; }
export interface AgentBudgetInput { target_contract?: Address | null; token?: Address | null; cap_wei: string; expires_in_seconds: number; }
export interface AgentBudgetCreated { id: string; target_contract: string | null; token: string | null; cap_wei: string; expires_at: string; }
export interface AgentBudget extends AgentBudgetCreated { spent_wei: string; remaining_wei: string; }
export interface OwnedAgentSummary { did: string; label: string; is_frozen: boolean; mode: AgentMode; address: Address | null; created_at: string; last_seen_at: string | null; }
export interface OwnedAgent extends Omit<OwnedAgentSummary, 'mode' | 'address'> {
  owner_user_id: string | null;
  wallet: { id: string; address: Address; native_wei: string | null } | null;
  policy: AgentPolicy; rules: AgentRule[]; budgets: AgentBudget[];
}
export interface AgentFundingInput { token?: Address | null; amount: string; }   // no nonce: the gateway leases it (C4)
export interface AgentSweepInput extends AgentFundingInput { to?: Address; }
export interface AgentTreasuryResult { tx_hash: Hex; from: Address; to: Address; }
export interface AgentActivity { did: string; events: { kind: string; to_address: string | null; value_wei: string; tx_hash: string | null; created_at: string }[]; }
/** PAX/sdk/wallet/src/agent.ts:69. CONFLICT: EVO contract.ts has expires: number; the code sends a string. */
export interface AgentClaim { expires: string; signature: string; }
export interface AgentClaimResult { did: string; owner_user_id: string; }

/** One method per C4 route.
 *  CONFLICT: EVO contract.ts names get/policy/rules/deleteRule and has no budgets; the code names below win. */
export declare class OwnerClient {
  constructor(options: { apiUrl: string; fetch?: typeof fetch; token: string | (() => string | Promise<string>) });
  list(): Promise<{ agents: OwnedAgentSummary[] }>;                                          // GET    /v1/agents
  read(did: string): Promise<OwnedAgent>;                                                     // GET    /v1/agents/{did}
  claim(did: string, claim: AgentClaim): Promise<AgentClaimResult>;                           // POST   …/claim
  updatePolicy(did: string, patch: AgentPolicyPatch): Promise<{ did: string; policy: AgentPolicy }>; // PUT …/policy
  freeze(did: string): Promise<{ did: string; is_frozen: true }>;                             // POST   …/freeze
  unfreeze(did: string): Promise<{ did: string; is_frozen: false }>;                          // POST   …/unfreeze
  listRules(did: string): Promise<{ did: string; rules: AgentRule[] }>;                       // GET    …/rules
  addRule(did: string, rule: AgentRuleInput): Promise<{ rule: AgentRule }>;                   // POST   …/rules
  removeRule(did: string, ruleId: string): Promise<{ deleted: boolean }>;                     // DELETE …/rules/{id}
  listBudgets(did: string): Promise<{ did: string; budgets: AgentBudget[] }>;                 // GET    …/budgets
  addBudget(did: string, budget: AgentBudgetInput): Promise<{ budget: AgentBudgetCreated }>;  // POST   …/budgets
  removeBudget(did: string, budgetId: string): Promise<{ deactivated: boolean }>;             // DELETE …/budgets/{budgetId}
  fund(did: string, funding: AgentFundingInput): Promise<AgentTreasuryResult>;                // POST   …/fund
  sweep(did: string, sweep: AgentSweepInput): Promise<AgentTreasuryResult>;                   // POST   …/sweep
  activity(did: string): Promise<AgentActivity>;                                              // GET    …/activity
}
/** PAX/sdk/wallet/src/gateway-client.ts:9. Owner-lane refusals. Claim 401 codes claim_expired, claim_expiry_too_far
 *  and bad_claim_signature are claim refusals: do NOT refresh or sign out (C4). 503 body may carry replication_pending: true. */
export declare class GatewayClientError extends Error {
  readonly code: string;   // body.error | body.error.code | body.code | `HTTP_${status}`
  readonly status: number;
  readonly body: unknown;
}

// ---- @paxeer/wallet/agent-client  (PAX/sdk/wallet/src/agent-client.ts), the C14 subset
export interface AgentChallengeResponse { did: string; nonce: string; expires_in: number; message: string; }
export interface AgentVerifyRequest { did: string; public_key: string; nonce: string; signature: string; }
export interface AgentVerifyResponse {
  token: string; token_type: 'Bearer'; expires_in: number; did: string; scope: 'read';
  owner_user_id: string | null; is_frozen: boolean; wallet_provisioned: boolean;
}
export interface AgentWallet { id: string; address: Address; chain_id: number; }
export interface AgentProvisionResponse {
  wallet: AgentWallet & { kind: 'agent' };
  provision: {
    state: 'new' | 'evm_key' | 'identity' | 'bind_signed' | 'funded' | 'bind_sent' | 'active' | 'refused';
    awaiting: 'owner' | 'agent_signature' | null;
    walletId: string; address: Address; did: string | null; mainAccountId: string | null; bindMessage: Hex | null;
  };
}
export interface AgentMeResponse {
  did: string; owner_user_id: string | null; is_frozen: boolean; wallet: AgentWallet | null;
  policy: Omit<AgentPolicy, 'daily_reset_utc_hour'>; chain: { id: number; rpc_url: string };
}
export interface AgentSigningOptions {
  privateKey: Uint8Array; keyId: string; nonce?: Uint8Array; expiresAt?: bigint | number; nowSeconds?: number; authorizationId?: string;
}
export declare class AgentClient {
  constructor(options: { apiUrl: string; fetch?: typeof fetch });
  challenge(body: { did: string }): Promise<AgentChallengeResponse>;                                    // POST /v1/agent/auth/challenge
  verify(body: AgentVerifyRequest): Promise<AgentVerifyResponse>;                                       // POST /v1/agent/auth/verify
  provision(body: { bind_signature?: string }, signing: AgentSigningOptions): Promise<AgentProvisionResponse>; // POST /v1/agent/provision (signed)
  me(token: string): Promise<AgentMeResponse>;                                                          // GET  /v1/agent/me
  // also present: refresh, whoami, balances, nonce, simulate, allowance, transaction, activity, sign, send,
  // signMessage, signTypedData, transfer, approve, allowanceAndCall, action (not used by C14)
}
// Claim helpers are exported from '@paxeer/wallet' (root, PAX/sdk/wallet/src/agent.ts), not from ./agent-client:
export declare const AGENT_CLAIM_DOMAIN: 'PXW:AGENT-CLAIM:v1';
export declare function agentClaimDigest(did: string, ownerUserId: string, expiry: bigint | number): Uint8Array;
export declare function buildClaim(input: { privateKey: Uint8Array; did: string; ownerUserId: string; expiresAt?: bigint | number; nowSeconds?: number }): AgentClaim;
export declare function agentPublicKey(privateKey: Uint8Array): Uint8Array;
export declare function agentDid(publicKey: Uint8Array): string;   // 'did:layerx:' prefix
```

#### 2. `@paxeer/wallet-vault`

`openVault` does not exist yet. The vault code is still in the app (`PAX/apps/wallet/src/lib/wallet/v2/vault.ts`, `createVault`) under different method names. Task p2.vault-move moves it. The names below are those of C6, mapped to the code's methods.

```ts
// ---- @paxeer/wallet-vault  (proposal: C6 names over PAX/apps/wallet/src/lib/wallet/v2/{vault,accounts,provider}.ts)
export type SecretKind = 'phrase' | 'single-key';                         // accounts.ts:5
export interface VaultAccountView {                                       // accounts.ts:37
  readonly id: string; readonly secretId: string; readonly kind: SecretKind; readonly index: number;
  readonly path: string | null; readonly address: string; readonly name: string; readonly hidden: boolean; readonly lastOfSecret: boolean;
}
export interface VaultState {                                             // accounts.ts:49
  readonly hasWallet: boolean; readonly accounts: readonly VaultAccountView[]; readonly activeId: string | null;
  readonly address: string | null; readonly kind: SecretKind | null; readonly hasPasskey: boolean;
  readonly locked: boolean; readonly waitSeconds: number;
  readonly migrationError?: { readonly code: 'MIGRATION_FAILED'; readonly cause: unknown };
}
/** vault.ts:50. Every sensitive method takes the proof itself (no proof token).
 *  CONFLICT: EVO contract.ts has prove() return a token {id} that later calls take. The code passes the proof itself. */
export type VaultProof = { readonly kind: 'pin'; readonly pin: string } | { readonly kind: 'passkey' } | { readonly kind: 'external'; readonly secret: Uint8Array }; // 'external' UNSETTLED (C13 slot)
export type VaultErrorCode =
  | 'ACCOUNT_MISSING' | 'SECRET_MISSING' | 'ACCOUNT_EXISTS' | 'NOT_A_PHRASE' | 'INDEX_LIMIT' | 'NAME_INVALID' | 'ORDER_INVALID'
  | 'MIGRATION_FAILED' | 'WALLET_EXISTS' | 'WALLET_MISSING' | 'PROOF_REQUIRED' | 'PIN_REFUSED' | 'PIN_WAITING' | 'PASSKEY_MISSING'
  | 'PHRASE_UNAVAILABLE' | 'KEY_UNAVAILABLE' | 'REPLACEMENT_CONFIRMATION_REQUIRED' | 'SESSION_LOCKED' | 'VAULT_REFUSED'
  | 'CANCELLED' | 'REFUSED' | 'UNAVAILABLE' | 'PRF_UNAVAILABLE';          // last four: PasskeyErrorCode
export declare class VaultError extends Error { readonly code: VaultErrorCode; readonly accountId?: string; }

/** BroadcastChannel factory for the cross-tab rule of C7. */
export type BroadcastFactory = (name: string) => Pick<BroadcastChannel, 'postMessage' | 'close'> & { onmessage: ((event: MessageEvent) => void) | null };
export interface OpenVaultOptions {                                       // C6 parameters exactly
  readonly indexedDB: IDBFactory;
  readonly crypto: Crypto;
  readonly credentials?: Pick<CredentialsContainer, 'create' | 'get'>;    // absent: passkey methods refuse UNAVAILABLE
  readonly clock: () => number;                                           // CONFLICT: EVO contract.ts has Clock {now()}; vault.ts VaultOptions.clock is () => number
  readonly hostname: string;                                              // passkey rp id (C7)
  readonly broadcast?: BroadcastFactory;
  readonly PublicKeyCredential?: typeof PublicKeyCredential;            // passkey enrolment and unlock
  readonly idleMinutes?: 1 | 5 | 15 | 30 | 60;
  // SETTLED by p2.vault-move (landed 2026-12-05 08:47Z): the local provider's read (RPC), fee and chainId are optional
  // ports here (chainId defaults to 125); clock may also be a VaultClock {now()}.
  readonly read?: LocalProviderOptions['read'];
  readonly fee?: LocalProviderOptions['fee'];
  readonly chainId?: number;
}
export interface LocalProviderOptions {                                   // provider.ts:41 (subset passed by the host)
  readonly chainId: bigint | number | string;
  readonly read: (args: { method: string; params?: readonly unknown[] }) => Promise<unknown>;
  readonly fee: () => unknown | Promise<unknown>;                         // FeeQuote, provider.ts:37
}
export interface LocalAccountProvider extends Eip1193Provider { accountsChanged(address: string): void; } // provider.ts:140

export interface Vault {
  /** vault.ts:543 overloads kept: words -> new phrase; pin -> create and install; phrase+pin -> install. */
  create(words?: 12 | 24): Promise<string>;
  create(pin: string): Promise<{ phrase: string; account: VaultAccountView }>;
  create(phrase: string, pin: string): Promise<void>;
  restore(phrase: string, pin: string, replace?: boolean, confirmedLoss?: boolean): Promise<void>;   // replace flags ignored (p1.setup-adds)
  importKey(key: string, pin: string, replace?: boolean, confirmedLoss?: boolean): Promise<void>;
  unlock(proof: { readonly pin: string } | { readonly passkey: true } | { readonly externalSecret: Uint8Array }): Promise<void>;  // SETTLED by p2.vault-move: unlockPin / unlockPasskey / unlockExternalSecret
  lock(): void;                                                           // code returns void; EVO contract.ts says Promise<void>
  prove(proof: VaultProof): Promise<void>;                                // code: checkProof
  reveal(secretId: string, proof: VaultProof): Promise<{ kind: SecretKind; value: string }>; // code: showSecret. CONFLICT: EVO expects bytes
  changePin(proof: VaultProof, nextPin: string): Promise<void>;           // code argument order; EVO has (pin, proof)
  addPasskey(proof: VaultProof): Promise<void>;
  removePasskey(proof: VaultProof): Promise<void>;
  accounts(): Promise<readonly VaultAccountView[]>;                       // = (await state()).accounts
  derive(secretId: string, name?: string): Promise<VaultAccountView>;     // code: deriveNext(secretId)
  rename(accountId: string, name: string): Promise<void>;
  /** UNSETTLED: in code remove(proof) erases the WHOLE vault; removeAccount(accountId, proof) removes one.
   *  EVO contract.ts reads C6 `remove` as remove(accountId, proof). Both are declared here. */
  remove(proof: VaultProof): Promise<void>;
  removeAccount(accountId: string, proof: VaultProof): Promise<{ removedSecret: boolean; vaultEmpty: boolean }>;
  /** C6 provider(accountId, confirm). Code: provider(accountId?, options?) and returns a Promise. */
  provider(accountId: string, confirm: Confirm, options?: LocalProviderOptions): Promise<LocalAccountProvider>;
  // kept from code (not in C6): state, storedPinLength, pinAttemptsRemaining, addPhrase, addKey, reorder, setHidden,
  // setActive, replaceSecret, resetWithSecret, sealSession/openSession/deleteSession
  state(): Promise<VaultState>;
  setActive(accountId: string | null): Promise<void>;
  addPhrase(input: { generate: true } | { phrase: string }, name?: string): Promise<VaultAccountView>;
  addKey(privateKey: string, name?: string): Promise<VaultAccountView>;

  /** External-secret slot of C13 (sdk/wallet-vault/src/slot-external.ts, p2.vault-move do_4).
   *  SETTLED by p2.vault-move: added and removed after proof, like the passkey slot.
   *  Unlock with it as unlock({ externalSecret: secret }). */
  addExternalSecret(secret: Uint8Array, proof: VaultProof): Promise<void>;   // secret: 32 bytes from PaxeerNative vaultKey.unlock
  removeExternalSecret(proof: VaultProof): Promise<void>;
}
export declare function openVault(options: OpenVaultOptions): Promise<Vault>;

// ---- @paxeer/wallet-vault/legacy  (DELTA/sdk/wallet-vault/src/legacy/{index,format,find,open}.ts)
export declare const LEGACY_DATABASE: 'paxport-wallet-v2';
export declare const LEGACY_LOCAL_STORAGE_KEYS: readonly string[];
export interface LegacyVaultRecord { readonly kind: 'vault'; readonly namespace: string; readonly value: unknown; }
export interface LegacyCryptoJsRecord { readonly kind: 'cryptojs'; readonly wallet: string | null; readonly pin: string | null; readonly activeAddress: string | null; }
export type LegacyWalletRecord = LegacyVaultRecord | LegacyCryptoJsRecord;
/** C6 1.2.1 whole old wallet. CONFLICT: p1.legacy-reader do_3 and EVO contract.ts (1.1.2) say a single
 *  {kind,entropy}|{kind,bytes} secret. Contract 1.2.1 and the code win. */
export type LegacyAccount =
  | { readonly kind: 'derived'; readonly index: number; readonly name: string }
  | { readonly kind: 'imported'; readonly bytes: Uint8Array; readonly name: string };
export interface LegacyWallet { readonly entropy?: Uint8Array; readonly accounts: readonly LegacyAccount[]; readonly nextAccountIndex?: number; }
export type LegacySecret = LegacyWallet;
export interface LegacyWalletEnvironment {
  readonly indexedDB?: Pick<IDBFactory, 'open'> & Partial<Pick<IDBFactory, 'databases'>>;
  readonly localStorage?: Pick<Storage, 'getItem'>;
}
export interface LegacyWalletDiscovery {
  readonly records: readonly LegacyWalletRecord[];
  readonly database: { readonly exists: boolean; readonly version: number | null };
  readonly namespaces: readonly string[];
  readonly localStorageKeys: readonly string[];
  readonly issues: readonly { readonly source: 'indexedDB' | 'localStorage'; readonly code: 'STORAGE_UNAVAILABLE' | 'CORRUPT_RECORD' }[];
}
export type LegacyWalletErrorCode = 'WRONG_PIN' | 'CORRUPT_RECORD' | 'UNSUPPORTED_VERSION' | 'STORAGE_UNAVAILABLE' | 'CRYPTO_UNAVAILABLE' | 'ACCOUNT_NOT_FOUND';
export declare class LegacyWalletError extends Error { readonly name: 'LegacyWalletError'; readonly code: LegacyWalletErrorCode; }
export declare function findLegacyWallet(environment: LegacyWalletEnvironment): Promise<LegacyWalletDiscovery>; // never writes
export declare function openLegacyWallet(record: LegacyWalletRecord, oldPin: string): Promise<LegacyWallet>;
export declare function disposeLegacySecret(wallet: LegacyWallet): void;        // zeroes entropy and key bytes
export declare function withLegacyWallet<T>(record: LegacyWalletRecord, oldPin: string, use: (wallet: LegacyWallet) => T | Promise<T>): Promise<T>;
```

#### 3. `@paxeer/wallet-core`

```ts
// ---- ./approval  (from PAX/apps/wallet/src/wallet/approval/{request,call-facts,host}.ts; registry.ts is new in p2.core-approval)
type WalletTransaction = { to?: Hex; value?: bigint; data?: Hex; gas?: bigint; maxFeePerGas?: bigint; maxPriorityFeePerGas?: bigint; nonce?: number; chainId?: number }; // PAX/sdk/wallet/src/wallet.ts:15, package-local copy
export type ApprovalFacts =                                                        // request.ts:4
  | { readonly kind: 'transaction'; readonly account: string; readonly to: string | null; readonly value: bigint; readonly data: string;
      readonly chainId: number; readonly gasLimit?: bigint; readonly maxFeePerGas?: bigint; readonly maxPriorityFeePerGas?: bigint; readonly nonce?: bigint }
  | { readonly kind: 'message'; readonly account: string; readonly bytes: string }
  | { readonly kind: 'typed-data'; readonly account: string; readonly payload: unknown };
export type ReviewedRequest =                                                      // request.ts:20
  | { readonly kind: 'transaction'; readonly account: string; readonly transaction: WalletTransaction }
  | { readonly kind: 'message'; readonly account: string; readonly message: string };
export declare function approvalFacts(request: ConfirmRequest): ApprovalFacts | null;
export declare function reviewedFacts(review: ReviewedRequest): ApprovalFacts | null;
export declare function registrationCovers(registration: ApprovalFacts, request: ApprovalFacts): boolean;
export interface CallFacts { kind: 'approval' | 'swap' | 'name' | 'token-transfer' | 'undecoded'; request?: string; rows: { label: string; value: string }[]; } // call-facts.ts:34 (unexported there)
export declare function callFacts(
  facts: Pick<Extract<ApprovalFacts, { kind: 'transaction' }>, 'to' | 'data' | 'value' | 'chainId'>,
  token?: { symbol: string; decimals: number; decimals_known?: boolean; token_type?: string },
): CallFacts | undefined;
export declare const APPROVAL_REGISTRATION_MS: 60000;                              // host.ts:10, default expiry
/** C6 registerReviewed(build). Shape taken from host.register(review, {until}) -> release(). */
export declare function registerReviewed(build: ReviewedRequest, options?: { until: number }): () => void;
/** C6 takeReviewed(tx). UNSETTLED argument and result: proposed = consumes one unexpired registration covering the
 *  request's facts and returns it (null when none, or when expired or changed). */
export declare function takeReviewed(tx: ConfirmRequest | ApprovalFacts, now?: number): ReviewedRequest | null;

// ---- ./payment  (DELTA/sdk/wallet-core/src/payment/{eip681,validation,fees}.ts)
export interface Eip681Params { address: string; chainId?: number; tokenAddress?: string; functionName?: 'transfer'; amount?: string; value?: string; gas?: string; gasPrice?: string; }
export interface PaymentRequest extends Eip681Params { decimals?: number; }
export declare function parsePaymentUri(raw: string): Eip681Params | null;
export declare function buildPaymentUri(request: PaymentRequest): string;     // ethereum:<addr>@<chain>?value=<wei> | ethereum:<token>@<chain>/transfer?address=..&uint256=..
export declare function parseAtomicAmount(value: string): bigint | null;
export declare function extractAddress(data: string): string | null;
export interface SendInput { address: string; amount: string; decimals: number; balanceRaw?: string | bigint | null; }
export declare function validateSend(input: SendInput): { address: string; amountRaw: bigint };  // throws on refusal
export declare function validateEvmAddress(address: string): string;
export declare function validateTokenAmount(amount: string, decimals: number): bigint;
export declare function validateSpendableBalance(amountRaw: bigint, balanceRaw: string | bigint | null | undefined): void;
export declare function validateSlippageBps(slippageBps: number): void;
export declare function validateSwapQuote(quote: { amountIn: string; amountOut: string; sufficient: boolean; priceImpact: number }): void;
export declare const MIN_SWAP_SLIPPAGE_BPS: 1, MAX_SWAP_SLIPPAGE_BPS: 500, HIGH_PRICE_IMPACT_PCT: 15;
export interface FeePreferences { feeMode: 'auto' | 'economy' | 'priority' | 'custom'; customMaxFeeGwei?: string | null; customPriorityFeeGwei?: string | null; }
export interface FeeProvider { getFeeData(): Promise<{ maxFeePerGas: bigint | null; maxPriorityFeePerGas: bigint | null; gasPrice: bigint | null }>; }
export interface ResolvedFees { mode: FeePreferences['feeMode']; maxFeePerGas: bigint; maxPriorityFeePerGas: bigint; source: 'rpc' | 'custom' | 'fallback'; }
export declare function feePolicy(provider: FeeProvider, preferences: FeePreferences): Promise<ResolvedFees>;
export declare function estimateFeeWei(gasLimit: bigint, fees: ResolvedFees): bigint;

// ---- ./contacts  (DELTA/sdk/wallet-core/src/contacts/{contacts,recents}.ts). CONFLICT: EVO contract.ts store is async string get/set; code is sync and typed.
export interface Contact { id: string; name: string; address: string; note?: string; createdAt: number; updatedAt: number; }
export interface RecentRecipient { address: string; label?: string; timestamp: number; }
export interface ContactsRecords { contacts: Contact[]; 'recent-recipients': RecentRecipient[]; }
export interface ContactsStore {
  get<K extends keyof ContactsRecords>(key: K): ContactsRecords[K] | null | undefined;
  set<K extends keyof ContactsRecords>(key: K, value: ContactsRecords[K]): void;
}
export declare class DuplicateContactError extends Error { readonly contact: Contact; }
export declare function createContacts(store: ContactsStore): {
  loadContacts(): Contact[]; addContact(name: string, address: string, note?: string): Contact;
  updateContact(id: string, updates: Partial<Pick<Contact, 'name' | 'address' | 'note'>>): Contact;  // contacts.ts:75
  deleteContact(id: string): void; searchContacts(query: string): Contact[];
  getContactByAddress(address: string): Contact | undefined; getContactById(id: string): Contact | undefined;
  loadRecentRecipients(): RecentRecipient[]; saveRecentRecipient(address: string, label?: string): void;
};

// ---- ./swap  (from PAX/apps/wallet/src/lib/swap/{quoter,build,executor,types}.ts; p1.core-router)
export interface SwapParams { tokenIn: SwapToken; tokenOut: SwapToken; amountIn: string; slippageBps: number; recipient: string; deadline?: number; } // types.ts:23; amountIn raw wei string
export type SwapToken = import('./swap/types').SwapToken;           // as in lib/swap/types.ts (not restated)
export type SwapQuote = import('./swap/types').SwapQuote;
export type NetworkSwapQuote = import('./swap/types').NetworkSwapQuote;
export type SwapBuildTransaction = Readonly<Required<Pick<WalletTransaction, 'to' | 'data' | 'value' | 'chainId' | 'nonce'>>>;
export type SwapBuildEntry =
  | { readonly kind: 'swap'; readonly transaction: SwapBuildTransaction }
  | { readonly kind: 'approval'; readonly token: string; readonly spender: string; readonly amount: bigint; readonly unlimited: false; readonly transaction: SwapBuildTransaction };
export interface SwapBuild { readonly account: string; readonly chainId: number; readonly quote: SwapQuote; readonly params: SwapParams & { readonly deadline: number }; readonly minimumOut: bigint; readonly transactions: readonly SwapBuildEntry[]; }
export interface SwapResult { hash: string; receipt: import('ethers').TransactionReceipt; }
export type SwapStorage = import('./swap/storage').SwapStorage;     // journal port
export declare function quoteRoutes(params: SwapParams): Promise<NetworkSwapQuote[]>;   // = getSwapQuotes
export declare function buildSwap(quote: SwapQuote, params: SwapParams, account: string): Promise<SwapBuild>;
/** C6: takes an ethers Signer or an EIP-1193 provider (wrapped in an ethers BrowserProvider signer). */
export declare function executeSwap(signerOrProvider: import('ethers').Signer | Eip1193Provider, quote: SwapQuote, params: SwapParams, options?: { storage?: SwapStorage; build?: SwapBuild }): Promise<SwapResult>;
export declare class SwapBuildStaleError extends Error { readonly cause: 'expired' | 'network' | 'account' | 'inputs' | 'nonce' | 'state'; readonly sentTransactions: number; }
/** SETTLED by p1.core-router (sdk/wallet-core/src/swap/{ports,network}.ts; ruling 2026-12-05 10:42). There is no configureSwap. */
export interface SwapPorts {
  readonly chain: { readonly rpcUrl: string };
  readonly storage: () => SwapStorage | null;                            // SwapStorage: getItem, setItem, removeItem
  readonly metadataCache: { get<T>(key: string, ttlMs: number): T | null; set<T>(key: string, value: T): void };
  readonly rewriteLogoUrl: (url: string | null | undefined) => string | undefined;
}
export declare function configureSwapPorts(value: Partial<SwapPorts>): void;
export interface SwapNetwork { chainId: number; endpoint: string; provider: import('ethers').Provider; indexerUrl: string; metadataUrl: string; }
export declare function setSwapNetwork(network: SwapNetwork): void;   // same values: no-op; a change invalidates quotes
export interface QuoteNetwork { chainId: number; endpoint: string; generation: number; expiresAt: number; } // expiresAt in ms
// Quotes carry network (QuoteNetwork) and protocol ('pecor' | 'sidiora' | 'sidiora-multihop' | 'pecor-v4-multihop'); no path or expiry field.

// ---- ./names  (from PAX/apps/wallet/src/lib/{pns,pns-build}.ts; p2.names). App keeps lookupDomain/registerName/... as aliases.
export interface NamesConfig {            // SETTLED by p2.names (landed 08:38Z): fields as in sdk/wallet-core/src/names (controller, publicResolver, reverseRegistrar); rule of p2.names do_1
  readonly enabled: boolean;
  readonly missing: readonly ('controller' | 'resolver' | 'reverseRegistrar')[];
  readonly controller?: Address; readonly resolver?: Address; readonly reverseRegistrar?: Address; readonly api?: string;
}
export declare function namesConfig(env: Readonly<Record<string, string | undefined>>): NamesConfig;
export declare function lookup(name: string): Promise<PNSDomain[]>;                                         // lookupDomain
export declare function register(signer: import('ethers').Signer, registration: RegistrationTuple, price: PriceResult): Promise<string>; // registerName
export declare function renew(signer: import('ethers').Signer, label: string, durationSeconds: number): Promise<string>;
export declare function transfer(signer: import('ethers').Signer, domain: PNSDetailedDomain, to: string): Promise<string>;
export declare function setPrimary(signer: import('ethers').Signer, fullName: string): Promise<string>;
// PNSDomain, PNSDetailedDomain, RegistrationTuple, PriceResult: as in lib/pns.ts:187-397, moved unchanged.
// SETTLED by p2.names: every names function takes ports: NamesPorts first (lookup = lookupDomain(ports, name), register,
// renew, transfer, setPrimary, checkAvailability(ports, label), getRentPrice, getMinCommitmentAge, fetchOwnedDomains,
// fetchDomainDetail, fetchAddressName); PNS_TLD = 'pax'. The signatures above omit the leading ports argument.
```

```ts
// ---- ./connect  (C11; no package code yet. Event and item shapes from DELTA/services/wallet/connect/src/{walletconnect,risk,db}/*)
export type OriginStatus = 'verified' | 'attested' | 'unverified';
/** CONFLICT: the broker's RiskFlag also has 'new_domain'; C11 says no domain-age flag in goal 1. */
export type RiskFlag = 'blocklisted' | 'lookalike_of' | 'unlimited_approval' | 'permit' | 'set_approval_for_all' | 'contract_transfer' | 'simulation_failed';
export interface Simulation { ok: boolean; gas: string; revert_reason?: string; }
export interface PeerMetadata { name: string; url: string; icons: string[]; }
export interface ConnectProposal {          // event 'proposal' data: RelayProposal & RiskAssessment & {chain_id}
  id: string; pairing_id: string; peer: PeerMetadata; origin: string; origin_status: OriginStatus;
  chains: string[]; methods: string[]; events: string[]; expires_at: string;
  risk: RiskFlag[]; simulation?: Simulation; lookalike_of?: string; chain_id: 125;
}
export type ConnectMethod = 'eth_sendTransaction' | 'personal_sign' | 'eth_signTypedData_v4' | 'wallet_switchEthereumChain' | 'eth_accounts' | 'eth_chainId';
export interface ConnectRequest {           // event 'request' data: RelayRequest & RiskAssessment & {origin, origin_status}
  id: string; topic: string; method: ConnectMethod; params: unknown; chain_id: number; expires_at: string; // 5 min
  origin: string; origin_status: OriginStatus; risk: RiskFlag[]; simulation?: Simulation; lookalike_of?: string;
}
export interface ConnectSession {
  topic: string; peer: PeerMetadata; origin: string; origin_status: OriginStatus;
  accounts: string[]; chains: string[]; methods: string[]; events?: string[];   // events: broker extra, not in C11
  created_at: string; last_used_at: string; expires_at: string;
}
export type ConnectEvent = { id: string; account: string } & (   // SETTLED by p2.core-connect (landed 07:50Z)
  | { type: 'proposal'; data: ConnectProposal }
  | { type: 'request'; data: ConnectRequest }
  | { type: 'session_updated'; data: ConnectSession & { id: string } }
  | { type: 'session_deleted'; data: { id: string; topic: string; reason?: string } }
  | { type: 'expired'; data: { id: string; topic?: string } });
export type ConnectResponse = { result: unknown } | { error: { code: number; message: string } }; // 4001 user, 4200 unsupported
export interface ConnectIdentity { token: string; address: Address; expires_at: string; }
export interface ConnectClientOptions {    // SETTLED by p2.core-connect
  baseUrl: string;                          // https://link.paxportwallet.com
  /** Signs the SIWE text as the account (EIP-191) and returns the signature; the client runs challenge and verify. */
  signIn: (input: { address: string; message: string }) => Promise<string>;
  fetch: typeof fetch;
  now?: () => number;
}
export declare class ConnectClientError extends Error { readonly code: string; readonly status: number; } // broker body is {code, message}, not {error}
export interface ConnectClient {           // SETTLED by p2.core-connect; address defaults to the active account
  setActiveAccount(address: string | null): Promise<void>; // required before signIn; a change refuses pending requests with 4001
  readonly activeAccount: string | null;
  signIn(address?: string): Promise<ConnectIdentity>;     // challenge -> options.signIn -> verify
  signedInAccounts(): string[];
  token(address?: string): string;
  subscribe(listener: (event: ConnectEvent) => void | Promise<void>, settings?: { address?: string; signal?: AbortSignal; lastEventId?: string; reconnectDelayMs?: number; onError?: (error: unknown) => void }): ConnectSubscription; // fetch-based SSE, Last-Event-ID
  pair(input: { uri: string; source: 'paste' | 'scan' | 'deeplink' }, address?: string): Promise<{ pairing_id: string }>;
  approve(proposalId: string, approval: { methods: readonly ConnectMethod[]; events: readonly string[] }, address?: string): Promise<ConnectSession>;
  reject(proposalId: string, reason?: string, address?: string): Promise<void>;
  respond(requestId: string, response: ConnectResponse, address?: string): Promise<void>;
  sessions(address?: string): Promise<ConnectSession[]>;
  revoke(topic: string, address?: string): Promise<void>;
  revokeAll(address?: string): Promise<void>;
  close(): Promise<void>;
}
export declare function createConnectClient(options: ConnectClientOptions): ConnectClient;
/** Maps a dApp request to the approval model (./approval) with origin, origin status, risk and simulation.
 *  UNSETTLED result type: ConfirmRequest plus these extra fields is the proposal. */
export declare function toApprovalRequest(dappRequest: ConnectRequest): ConfirmRequest & {
  origin: string; origin_status: OriginStatus; risk: RiskFlag[]; simulation?: Simulation; requestId: string; expires_at: string;
};

// ---- ./browser  (DELTA/sdk/wallet-core/src/browser/{client,frames,input}.ts)
export interface BrowserViewport { width: number; height: number; dpr: number; }
export interface BrowserSessionRequest { url: string; viewport: BrowserViewport; touch: boolean; }
export interface BrowserSession { readonly session_id: string; readonly ticket: string; readonly stream_url: string; readonly expires_at: string; }
export interface BrowserSessionSummary { readonly session_id: string; readonly url: string; readonly origin: string; readonly created_at: string; readonly expires_at: string; }
export interface BrowserState {
  readonly type: 'state'; readonly url: string; readonly origin: string; readonly title: string; readonly secure: boolean; readonly loading: boolean;
  readonly can_back: boolean; readonly can_forward: boolean;
  readonly tabs: readonly { readonly id: string; readonly origin: string; readonly title: string }[]; readonly active_tab: string;
}
export type BrowserRefusalReason = 'not_https' | 'private_address' | 'unresolvable';
export interface BrowserNavigationRefused { readonly type: 'refused'; readonly url: string; readonly reason: BrowserRefusalReason; }
export type BrowserServerMessage = BrowserState | { type: 'pairing'; origin: string } | BrowserNavigationRefused | { type: 'closed'; reason: string };
export interface BrowserTouchPoint { id: number; x: number; y: number; radiusX?: number; radiusY?: number; force?: number; }
export type BrowserInput =
  | { type: 'pointer'; action: 'down' | 'up' | 'move'; x: number; y: number; button?: 'none' | 'left' | 'middle' | 'right' | 'back' | 'forward'; buttons?: number; modifiers?: number; clickCount?: number }
  | { type: 'touch'; action: 'start' | 'move' | 'end' | 'cancel'; points: BrowserTouchPoint[]; modifiers?: number }
  | { type: 'wheel'; x: number; y: number; deltaX: number; deltaY: number; modifiers?: number }
  | { type: 'key'; action: 'down' | 'up'; key: string; code?: string; modifiers?: number; repeat?: boolean }
  | { type: 'text'; text: string }
  | { type: 'nav'; action: 'back' | 'forward' | 'reload' } | { type: 'nav'; action: 'go'; url: string }
  | { type: 'tab'; action: 'new'; url?: string } | { type: 'tab'; action: 'close' | 'activate'; id: string }
  | ({ type: 'viewport' } & BrowserViewport);
export type BrowserClientMessage = BrowserInput | { type: 'ack'; seq: number };   // ack: encodeFrameAck
export declare function encodeBrowserInput(input: BrowserInput): string;
export declare function encodeFrameAck(seq: number): string;
export declare function browserPageUrl(value: string): string;
export declare function browserViewport(value: BrowserViewport): BrowserViewport;
export type BrowserFrameData = ArrayBuffer | ArrayBufferView | Blob;
export interface BrowserFrame { readonly seq: number; readonly bitmap: ImageBitmap; }
export interface BrowserCanvas { width: number; height: number; getContext(contextId: '2d'): { drawImage(image: ImageBitmap, x: number, y: number): void } | null; }
export interface BrowserFrameOptions { createImageBitmap: (image: Blob) => Promise<ImageBitmap>; canvas?: BrowserCanvas; onFrame?: (frame: BrowserFrame) => void | Promise<void>; acknowledge: (seq: number) => void; }
export declare function readBrowserFrame(data: BrowserFrameData): Promise<{ seq: number; image: Blob }>;  // byte0 = 1, bytes1-4 seq, then image
export type BrowserSocket = Pick<WebSocket, 'binaryType' | 'readyState' | 'send' | 'close' | 'onopen' | 'onmessage' | 'onerror' | 'onclose'>;
export interface BrowserClientOptions {
  baseUrl: string; token: string | (() => string | Promise<string>);      // C11 token
  fetch?: typeof fetch; WebSocket?: new (url: string) => BrowserSocket; webSocket?: (url: string) => BrowserSocket;
  createImageBitmap?: BrowserFrameOptions['createImageBitmap']; canvas?: BrowserCanvas; clock?: () => number;
}
export interface BrowserStreamOptions extends Omit<BrowserFrameOptions, 'acknowledge' | 'createImageBitmap'> {
  createImageBitmap?: BrowserFrameOptions['createImageBitmap'];
  onOpen?(): void; onState?(state: BrowserState): void; onPairing?(event: { readonly type: 'pairing'; readonly origin: string }): void;
  onRefused?(event: BrowserNavigationRefused): void; onClosed?(reason: string): void; onError?(error: Error): void;
}
export interface BrowserStream {
  readonly session_id: string; readonly status: 'connecting' | 'open' | 'closed'; readonly state: BrowserState | null; readonly closedReason: string | null;
  send(input: BrowserInput): void; close(): void;   // close: disconnect only; client.close(id) destroys the session
}
export declare class BrowserClientError extends Error { readonly code: string; readonly status: number; }
export declare class BrowserAddressRefusedError extends BrowserClientError { readonly reason: BrowserRefusalReason; }  // 422 address_refused
export declare class BrowserSessionLimitError extends BrowserClientError {}                                           // 429 session_limit
export interface BrowserClient {
  create(input: BrowserSessionRequest): Promise<BrowserSession>;
  list(): Promise<{ sessions: BrowserSessionSummary[] }>;
  close(sessionId: string): Promise<void>;
  stream(session: BrowserSession, handlers?: BrowserStreamOptions): BrowserStream;  // ticket single use; reopen after close refused
}
export declare function createBrowserClient(options: BrowserClientOptions): BrowserClient;

// ---- ./agents  (DELTA/sdk/wallet-core/src/agents/{index,policy,create,revoke,activity}.ts). Ports are structural over OwnerClient/AgentClient.
export type AgentAddress = `0x${string}`;
export type AgentPolicyEdit =
  | { kind: 'policy'; patch: AgentPolicyPatch } | { kind: 'addRule'; rule: AgentRuleInput } | { kind: 'ensureRule'; rule: AgentRuleInput }
  | { kind: 'removeRule'; ruleId: string } | { kind: 'addBudget'; budget: AgentBudgetInput } | { kind: 'removeBudget'; budgetId: string } | { kind: 'unfreeze' };
export declare class AgentValidationError extends Error {}
export declare function validatePolicyEdit(edit: AgentPolicyEdit): void;           // throws AgentValidationError
export interface AgentPolicyClient extends Pick<OwnerClient, 'updatePolicy' | 'addRule' | 'removeRule' | 'listRules' | 'listBudgets' | 'addBudget' | 'removeBudget' | 'unfreeze'> {}
export interface PolicyPlan { readonly completed: number; readonly edits: readonly AgentPolicyEdit[]; run(owner: AgentPolicyClient): Promise<void>; } // resumable
export declare function createPolicyPlan(did: string, edits: readonly AgentPolicyEdit[]): PolicyPlan;
export declare const EVO_SWAP_DAILY_PAX: readonly [1, 10, 100];
export declare const EVO_SWAP_APPROVAL_UNITS: readonly [100, 1000, 10000];
export interface EvoSwapPresetOptions { vault: AgentAddress; tokens: readonly AgentAddress[]; dailyPax?: 1 | 10 | 100; approvalUnits?: 100 | 1000 | 10000; }
export declare function evoSwapPreset(options: EvoSwapPresetOptions): AgentPolicyEdit[];
export interface AgentRevokeClient extends Pick<OwnerClient, 'freeze' | 'updatePolicy' | 'listRules' | 'removeRule' | 'listBudgets' | 'removeBudget'> {
  sweep(did: string, input: { token?: AgentAddress | null; amount: string }): Promise<{ tx_hash: AgentAddress }>;
}
export interface AgentRevokeBalances { native_wei: string | null; tokens: readonly { token: string; balance: string | null }[]; } // full inventory
export type AgentRevokeStep = { kind: 'sweep'; token: AgentAddress | null; amount: string } | { kind: 'freeze' } | { kind: 'policy' } | { kind: 'removeRule'; id: string } | { kind: 'removeBudget'; id: string };
export interface AgentRevokeCheckpoint { version: 1; did: string; steps: AgentRevokeStep[]; next: number; sweepPending: boolean; transactions: { step: number; txHash: AgentAddress }[]; }
export declare class AgentRevokeError extends Error { readonly checkpoint: AgentRevokeCheckpoint; }
export declare const REVOKED_AGENT_POLICY: Readonly<AgentPolicyPatch>;  // read_only, caps '0', no native transfer, allowlist only
export interface RevokePlan { readonly checkpoint: AgentRevokeCheckpoint; readonly done: boolean; run(owner: AgentRevokeClient, save?: (c: AgentRevokeCheckpoint) => void | Promise<void>): Promise<void>; }
export declare function createRevokePlan(owner: AgentRevokeClient, did: string, balances: AgentRevokeBalances): Promise<RevokePlan>; // tokens swept first, native last
export declare function resumeRevokePlan(checkpoint: AgentRevokeCheckpoint): RevokePlan;
export interface AgentCreationOwnerClient { claim(did: string, claim: { expires: string; signature: string }): Promise<{ did: string; owner_user_id: string }>; }
export interface AgentCreationClient extends Pick<AgentClient, 'challenge' | 'verify' | 'provision' | 'me'> {}  // structural; create.ts:17
export interface AgentKeyFile { name: string; mediaType: 'application/json'; bytes: Uint8Array; }  // bytes erased when delivery settles
export interface CreateAgentOptions { owner: AgentCreationOwnerClient; agent: AgentCreationClient; ownerUserId: string; label: string; nowSeconds?: () => number; }
export type AgentCreationStage = 'key' | 'challenge' | 'verify' | 'provision' | 'me' | 'claim' | 'delivery';
export declare class AgentCreationError extends Error { readonly stage: AgentCreationStage; readonly did: string | null; }
export interface AgentPlanResult { did: string; ownerUserId: string; wallet: AgentWallet; provision: { state: string; awaiting: 'owner' | 'agent_signature' | null } }
export declare function createAgentPlan(options: CreateAgentOptions): { run(deliverKeyFile: (file: AgentKeyFile) => void | Promise<void>): Promise<AgentPlanResult> }; // single use
export interface FormattedAgentActivity { kind: string; label: string; to: string | null; valueWei: string; valuePax: string; txHash: string | null; createdAt: string; }
export declare function formatAgentActivity(activity: AgentActivity): FormattedAgentActivity[];
export declare function readAgentActivity(owner: { activity(did: string): Promise<AgentActivity> }, did: string): Promise<FormattedAgentActivity[]>;
export declare const agentPlans: {
  readonly policy: typeof createPolicyPlan; readonly presets: typeof evoSwapPreset; readonly validatePolicyEdit: typeof validatePolicyEdit;
  readonly revoke: typeof createRevokePlan; readonly resumeRevoke: typeof resumeRevokePlan; readonly create: typeof createAgentPlan;
  readonly activity: typeof readAgentActivity; readonly formatActivity: typeof formatAgentActivity;
};
// CONFLICT: EVO contract.ts AgentPlans {presets: Record, validate, revoke(did, owner), createAndClaim, formatActivity(event): string} is not the code; the shape above wins.
```

#### 4. Service wire types

```ts
// ---- C11 broker, https://link.paxportwallet.com  (DELTA/services/wallet/connect/src/routes/*). Refusal body: {code, message}.
export type BrokerErrorCode = 'invalid_request' | 'unauthorized' | 'already_resolved' | 'connect_unavailable' | 'connect_error' | 'walletconnect_unavailable' | 'risk_unavailable';
export interface BrokerError { code: BrokerErrorCode | string; message?: string; }
export interface ChallengeRequest { address: Address; }                         // POST /v1/connect/auth/challenge
export interface ChallengeResponse { message: string; nonce: string; expires_at: string; }  // EIP-4361, domain link.paxportwallet.com, chain 125, 10 min
export interface VerifyRequest { message: string; signature: Hex; }             // POST /v1/connect/auth/verify
export interface VerifyResponse { token: string; address: Address; expires_at: string; }    // ES256 JWT, 12 h; GET /.well-known/jwks.json
export interface PairingRequest { uri: string; source: 'paste' | 'scan' | 'deeplink'; }       // POST /v1/connect/pairings
export interface PairingResponse { pairing_id: string; }
// GET /v1/connect/events: text/event-stream, Authorization: Bearer, Last-Event-ID; frames per ConnectEvent above
export interface ApproveProposalRequest { accounts: [`eip155:125:${string}`]; methods: ConnectMethod[]; events: string[]; } // exactly one account = the signed-in address
export interface ApproveProposalResponse { session: ConnectSession; }           // POST /v1/connect/proposals/:id/approve
export interface RejectProposalRequest { reason?: string; }                     // POST /v1/connect/proposals/:id/reject -> 204
export type RespondRequest = ConnectResponse;                                   // POST /v1/connect/requests/:id/respond -> 204
export interface SessionsResponse { sessions: ConnectSession[]; }               // GET /v1/connect/sessions
// DELETE /v1/connect/sessions/:topic -> 204 (no body);  DELETE /v1/connect/sessions -> 204 (no body)
/** POST /internal/v1/pairings, Authorization: Bearer <CONNECT_INTERNAL_TOKEN>; C12 controller only. */
export interface InternalPairingRequest { uri: string; origin: string; owner: Address; browser_session: string; }
export type InternalPairingResponse = PairingResponse;

// ---- C12 controller, https://browse.paxportwallet.com  (contract; client side DELTA/sdk/wallet-core/src/browser/client.ts; no controller code yet)
export type CreateBrowserSessionRequest = BrowserSessionRequest;               // POST /v1/browser/sessions, Authorization: Bearer <C11 token>
export type CreateBrowserSessionResponse = BrowserSession;                     // ticket single use, 60 s
export type BrowserControllerRefusal =
  | { status: 422; body: { error: 'address_refused'; reason: BrowserRefusalReason } }
  | { status: 429; body: { error: 'session_limit' } }
  | { status: 401; body: { error: string } };                                   // UNSETTLED code for a bad C11 token
export interface ListBrowserSessionsResponse { sessions: BrowserSessionSummary[]; }   // GET /v1/browser/sessions
// DELETE /v1/browser/sessions/:id -> 204 (machine destroyed)
// WSS /v1/browser/sessions/:id/stream?ticket=  server->client: binary frame | BrowserServerMessage (JSON);
//                                               client->server: BrowserClientMessage (JSON); at most two unacknowledged frames
```
