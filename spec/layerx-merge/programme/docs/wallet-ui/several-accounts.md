# Wallet: several accounts on one device

What the code holds today, the design of several accounts under one PIN, the views that change and the tasks in their order.

## As built

### Storage format
- One IndexedDB database `paxeer-wallet-v2`, object store `entries`, database version 1: `apps/wallet/src/lib/wallet/v2/store.ts:36`. `WalletStore` offers `get`, `put`, `delete` and an atomic batch `write`: `apps/wallet/src/lib/wallet/v2/store.ts:3-8`. The non-exportable device key comes from `getOrCreateDeviceKey`: `apps/wallet/src/lib/wallet/v2/store.ts:98`.
- Fixed keys: `vault-wallet` (the one wallet) and `vault-device-lock` (the shared lock): `apps/wallet/src/lib/wallet/v2/vault.ts:107-108`. Session items are stored under `vault-session:<key>`: `apps/wallet/src/lib/wallet/v2/vault.ts:109`. The PIN back-off is stored under `pin-attempts` (`apps/wallet/src/lib/wallet/v2/pin.ts`). The embedded account's lock state is stored under `embedded-lock`: `apps/wallet/src/wallet/identity-store.ts:16`.
- Record shapes:
  - `StoredLock {id, lock: LockRecord, passkey?: {id, slot}}` and `StoredWallet extends StoredLock {address, kind, item}`: `apps/wallet/src/lib/wallet/v2/vault.ts:57-67`.
  - `WalletKind = 'phrase' | 'single-key'`: `apps/wallet/src/lib/wallet/v2/vault.ts:34`.
- Sealing has two layers.
  - `LockRecord` (format `VERSION = 1`) has a PIN slot (PBKDF2-SHA256, 600 000 iterations, 32-byte salt) and passkey key slots. Each slot wraps one 32-byte vault key, first under the PIN or passkey key and then under the device key: `apps/wallet/src/lib/wallet/v2/seal.ts:4`, `:27`, `:284`, `:296`, `:325`, `:369`, `:387`, `:394`.
  - Every `ItemRecord` is sealed under the vault key with the associated data `["item", 1, kind, context]`: `apps/wallet/src/lib/wallet/v2/seal.ts:33`, `:40-48`, `:54`. For the wallet item, `context` is the wallet address (`apps/wallet/src/lib/wallet/v2/vault.ts:220`). For session items, it is the session key name.
- The lock is already shared. The embedded account's device lock and the on-device wallet use the same `vault-device-lock` record, and `wallet()` merges it into the wallet record: `apps/wallet/src/lib/wallet/v2/vault.ts:136`, `:143`, `:149`. So one PIN and one passkey already protect both kinds of account.
- `run()` serialises every vault operation per store: `apps/wallet/src/lib/wallet/v2/vault.ts:115`.

### Vault calls
- `install(bytes, kind, pin, replace, confirmedLoss)`: `apps/wallet/src/lib/wallet/v2/vault.ts:199-231`.
  - It throws `WALLET_EXISTS` when a wallet stands and `replace` is not set (`:208`).
  - It throws `REPLACEMENT_CONFIRMATION_REQUIRED` when the new address differs from the stored one (`:211`).
  - It reuses the shared lock or creates one (`:216`).
  - It writes the single `vault-wallet` record (`:222`).
  - It calls `session.lock()` and then unlocks a new holding (`:226-227`).
- `create` (`:233-237`, which also throws `WALLET_EXISTS`), `restore` (`:381`) and `importKey` (`:387`, address check at `:390`) all go through `install`.
- `useKey` always derives index 0: `apps/wallet/src/lib/wallet/v2/vault.ts:244`, `:257-259`. The derivation helper already takes an index: `withDerivedKey(entropy, op, index = 0)` with path `m/44'/60'/0'/0/<index>` (`apps/wallet/src/lib/wallet/v2/account.ts:42`, `:57`), and `deriveAccount(entropy, index = 0)` (`apps/wallet/src/lib/wallet/v2/account.ts:90`).
- `state()` returns one `VaultState {hasWallet, address, kind, hasPasskey, locked, waitSeconds}`: `apps/wallet/src/lib/wallet/v2/vault.ts:69-76`.
- `provider()` returns one EIP-1193 provider bound to the one address: `apps/wallet/src/lib/wallet/v2/vault.ts:417`. `createLocalProvider` answers `eth_accounts` with `[address]` (`apps/wallet/src/lib/wallet/v2/provider.ts:246`) and refuses any other sender (`apps/wallet/src/lib/wallet/v2/provider.ts:140`). It keeps a listener map but never emits `accountsChanged` (`apps/wallet/src/lib/wallet/v2/provider.ts:127`).
- `showPhrase` and `showKey` read the one record: `apps/wallet/src/lib/wallet/v2/vault.ts:484`, `:495`.
- `remove` deletes `vault-wallet`. When no device lock remains, it also deletes `pin-attempts` and `device-key`: `apps/wallet/src/lib/wallet/v2/vault.ts:504-516`.
- The session holds one `VaultHolding(id, opened)`. The vault counts as locked when `holding.id !== record.id`. Idle time is 1/5/15/30 minutes, the maximum age is 8 hours (`apps/wallet/src/lib/wallet/v2/session.ts:38`), and a lock in one tab locks the others over a broadcast channel (`apps/wallet/src/lib/wallet/v2/session-browser.ts`). `unlock` is at `apps/wallet/src/lib/wallet/v2/session.ts:79`, `use` at `:89` and `lock` at `:127`.

### Provider state and calls
- `WalletContextValue`: `apps/wallet/src/wallet/WalletProvider.tsx:140-212`.
  - It exposes `hasLocalWallet` (`:151`) and `localState` (`:152`).
  - `createLocalWallet`, `restoreLocalWallet` and `importLocalKey` take `replace` and `confirmedLoss` (`:157-169`).
  - It also exposes `showLocalPhrase` and `showLocalKey` (`:179-186`) and `removeLocalWallet` (`:187`).
- One `Connection` (mode `local` | `embedded` | `injected`, an address and a `WalletInterface`): `apps/wallet/src/wallet/WalletProvider.tsx:245`. The custody choice is kept in `custodyChoiceRepository`.
- `refreshLocalState`: `apps/wallet/src/wallet/WalletProvider.tsx:445-489`.
  - It returns early when the one address is unchanged (`:467`).
  - It builds `vault.provider()` (`:469`).
  - It admits one account through `localWallet(...)` (`:472`). That admission binds a single account (`sdk/wallet/src/wallet.ts:35-41`, `:148`).
- `lockLocal` (`:491`), `leaveLocal` (`:505`), `connectLocal` (`:512`) and `runLocal` (`:520-555`) all handle one wallet.
- `removeLocalWallet` clears the PIN format, the idle setting and the custody choice: `apps/wallet/src/wallet/WalletProvider.tsx:601-610`.
- The `onLock` listener also locks the embedded account: `apps/wallet/src/wallet/WalletProvider.tsx:615-627`. `connectEmbedded` leaves the local wallet: `apps/wallet/src/wallet/WalletProvider.tsx:650`.
- Cold start: when the choice is `local` and a wallet exists, `refreshLocalState` runs (`apps/wallet/src/wallet/WalletProvider.tsx:806-875`). The `accountsChanged` handler only serves injected wallets: `apps/wallet/src/wallet/WalletProvider.tsx:916-930`.
- `walletAccount()` builds the id `${mode}:${address}`, uses the label or the short address as the name, and sets `derivationPath: ''` and `accountIndex: 0`: `apps/wallet/src/wallet/WalletProvider.tsx:1396-1409`.
- `useWalletState()` returns `accounts: [one]` and takes the name from the identity e-mail or the wallet info name: `apps/wallet/src/wallet/WalletProvider.tsx:1411-1425`.
- The `WalletAccount` type already carries `name`, `derivationPath` and `accountIndex` (`apps/wallet/src/lib/wallet/types/index.ts`). Nothing stores a name.

### What assumes a single wallet
1. There is one store key, `vault-wallet`, and `WALLET_EXISTS` refuses a second wallet: `apps/wallet/src/lib/wallet/v2/vault.ts:208`, `:237`. A case pins this: `vault_refuses_a_second_wallet_while_one_stands` in `apps/wallet/src/lib/wallet/v2/vault.test.ts`.
2. Derivation always uses index 0: `apps/wallet/src/lib/wallet/v2/vault.ts:257-259`.
3. Every add flow is a replace.
   - `<WalletSetup replace={hasLocalWallet}>`: `apps/wallet/src/widgets/accounts/AddAccount.tsx:58`, `apps/wallet/src/widgets/accounts/setupWindow.tsx:80`.
   - The replace and loss prompts: `apps/wallet/src/widgets/walletSetup/WalletSetup.tsx:114`, `:198-232`, `apps/wallet/src/widgets/walletSetup/Prompts.tsx`.
   - The footnote "This device switches to the wallet you add…": `apps/wallet/src/widgets/walletSetup/wording.ts`.
   - When replacing, create goes through restore: `apps/wallet/src/widgets/walletSetup/provider.ts`.
4. The accounts panel shows one row (`apps/wallet/src/widgets/accounts/AccountsPanel.tsx:171-196`). The name falls back to "Account 1" (`apps/wallet/src/widgets/accounts/accountFacts.ts`). The views document says "one today" and shows "Add or connect" only when `localAvailable && !hasLocalWallet`: `spec/layerx-merge/programme/docs/wallet-ui/views-settings-accounts.md:94`.
5. Security chooses "Show recovery phrase" or "Show private key" from the single `localState.kind` (`apps/wallet/src/widgets/security/SecurityPage.tsx:121-122`). "Remove wallet" removes the only wallet (`apps/wallet/src/widgets/security/RemoveWalletFlow.tsx`, title "Remove this wallet?" in `apps/wallet/src/widgets/security/wording.ts`).
6. "Forgot PIN" on the lock screen opens setup with `replace` and picks restore or import from the single kind: `apps/wallet/src/widgets/lock/LockScreen.tsx:141-152`, `:296`.
7. The approval row "Account" shows the full address and no name (`apps/wallet/src/wallet/approval/ApprovalHost.tsx:111`). The approval host is bound to the current provider (`apps/wallet/src/wallet/approval/ApprovalHost.tsx:358-363`). `request.ts` compares the registration's account with the request's account.
8. The `custody-switch` and `account-removal` storage lifecycles exist but are never run. Only `logout` is run, from `useSignOut` in `apps/wallet/src/widgets/accounts/accountFacts.ts` (lifecycles in `apps/wallet/src/platform/storage/registry.ts`).
9. These stores are global, not per account: `portfolioFilters` (hidden tokens), `notificationState` (last transaction count), `recentRecipients`, `pendingSend` (one session record without a sender) and `preferences`, all in `apps/wallet/src/platform/storage/repositories.ts`. Queries are keyed by lowercase address under a network scope (`apps/wallet/src/lib/queries/keys.ts`, `apps/wallet/src/lib/queries/scope.ts`), so query data is already separate per account.
10. The local and embedded `session` objects (`apps/wallet/src/wallet/WalletProvider.tsx:1192-1278`) carry `accounts: [one]`.

## Design

### Principles
- One vault, one lock record, one PIN, one passkey set, one `WalletSession` holding, one idle timer and one maximum age. None of the lock code changes.
- A **secret** is one sealed thing: a recovery phrase's entropy or one imported private key. An **account** is one address: a derived index of a phrase secret, an imported key, or the embedded account.
- Exactly one account is active. Switching never asks for the PIN while the vault is unlocked, and never unlocks it.
- No secret bytes ever leave a sealed `ItemRecord`, except inside `withItem` callbacks, as today. Names, order, hidden flags and addresses are not secret and are stored in clear inside the vault index record.

### Types (`apps/wallet/src/lib/wallet/v2/accounts.ts`, new)
```ts
export const VAULT_INDEX_VERSION = 2 as const;
export const VAULT_INDEX_KEY = 'vault-index';           // replaces 'vault-wallet'
export const secretItemKey = (secretId: string) => `vault-secret:${secretId}`;

export type SecretKind = 'phrase' | 'single-key';        // same words as WalletKind

export interface StoredSecret {
  readonly id: string;                 // random 16-byte hex, never derived from the address
  readonly kind: SecretKind;
  readonly fingerprint: string;        // checksummed address of index 0 (phrase) or of the key
  readonly nextIndex: number;          // phrase: next unused index; single-key: always 1
  readonly words?: 12 | 24;            // phrase only, shown in the reveal view
  readonly itemContext?: string;       // sealing context of the item; absent = id (set only by the migration)
  readonly createdAt: number;          // ms since epoch
}

export interface StoredAccount {
  readonly id: string;                 // random 16-byte hex
  readonly secretId: string;
  readonly index: number;              // derivation index; 0 for a single key
  readonly address: string;            // checksummed
  readonly name: string;               // 1–24 characters after trim
  readonly hidden: boolean;
  readonly createdAt: number;
}

export interface VaultIndex {
  readonly version: typeof VAULT_INDEX_VERSION;
  readonly lockId: string;             // equals StoredLock.id of 'vault-device-lock'
  readonly secrets: readonly StoredSecret[];
  readonly accounts: readonly StoredAccount[];   // array order IS the display order
  readonly activeId: string | null;    // a StoredAccount id, or null when the embedded account is active
  readonly migratedFrom?: 1;           // set by the migration, kept for one release
}

export interface VaultAccountView {
  readonly id: string;
  readonly secretId: string;
  readonly kind: SecretKind;
  readonly index: number;
  readonly path: string | null;        // "m/44'/60'/0'/0/<index>" for a phrase, null for a key
  readonly address: string;
  readonly name: string;
  readonly hidden: boolean;
  readonly lastOfSecret: boolean;      // true when no other account of the same secret exists
}

export interface VaultState {                          // replaces the v1 shape
  readonly hasWallet: boolean;                         // accounts.length > 0
  readonly accounts: readonly VaultAccountView[];
  readonly activeId: string | null;
  readonly address: string | null;                     // address of the active on-device account
  readonly kind: SecretKind | null;                    // kind of the active account's secret
  readonly hasPasskey: boolean;
  readonly locked: boolean;
  readonly waitSeconds: number;
}
```
- Each secret item is an `ItemRecord` sealed with item kind `'phrase'` or `'single-key'` and `context = secretId`. Items are no longer bound to an address, because one phrase now serves many addresses.
- The derivation path is fixed at `m/44'/60'/0'/0/<index>`. Indexes are never reused: `nextIndex` only grows, even after an account is removed.
- A default name is "Account N", where N is one plus the number of on-device accounts ever created. It is computed when the account is created and stored. "Imported key N" is used for a single key. Names are not unique.

### Vault calls (`apps/wallet/src/lib/wallet/v2/vault.ts`)
New and changed signatures. All run inside `run()`, and every multi-record write uses one `store.write` batch.
```ts
state(): Promise<VaultState>;
// first wallet only (no index yet): creates lock + secret + account index 0, unlocks
create(pin: string): Promise<{ phrase: string; account: VaultAccountView }>;
// adds a NEW phrase secret (generated) and its index 0; vault must be unlocked when an index exists
addPhrase(input: { generate: true } | { phrase: string }, name?: string): Promise<VaultAccountView>;
// adds a single imported key; vault must be unlocked when an index exists
addKey(privateKey: string, name?: string): Promise<VaultAccountView>;
// next index of an existing phrase secret; no PIN while unlocked
deriveNext(secretId: string, name?: string): Promise<VaultAccountView>;
rename(accountId: string, name: string): Promise<void>;
reorder(orderedIds: readonly string[]): Promise<void>;   // must be a permutation of all account ids
setHidden(accountId: string, hidden: boolean): Promise<void>;
setActive(accountId: string | null): Promise<void>;      // null = embedded account active
removeAccount(accountId: string, proof: VaultProof): Promise<{ removedSecret: boolean; vaultEmpty: boolean }>;
showSecret(secretId: string, proof: VaultProof): Promise<{ kind: SecretKind; value: string }>;
withKey<T>(accountId: string, op: (signer: LocalSigner) => Promise<T>): Promise<T>;
provider(accountId: string, options: ProviderOptions): Eip1193Provider;
// explicit replace stays, but replaces only ONE secret, chosen by the user
replaceSecret(secretId: string, input: { phrase: string } | { privateKey: string },
              pin: string, confirmedLoss: boolean): Promise<VaultAccountView>;
// "Forgot PIN": the only path that needs no PIN; wipes every secret and the lock, then restores one
resetWithSecret(input: { phrase: string } | { privateKey: string }, pin: string,
                confirmedLoss: boolean): Promise<VaultAccountView>;
migrate(): Promise<'none' | 'done' | 'resumed' | 'failed'>; // run by state() before anything else
```
These stay unchanged: `unlockPin`, `unlockPasskey`, `lock`, `changePin`, `addPasskey`, `removePasskey`, and every `*Session` call that the embedded lock uses (`apps/wallet/src/wallet/identity-store.ts`). `restore` and `importKey` stay for one release as wrappers. On an empty vault they create the vault. Otherwise they call `addPhrase`/`addKey` and never replace. `showPhrase` and `showKey` become wrappers over `showSecret(activeSecretId)` and are then removed by the security task.

### Errors (added to `VaultErrorCode`)
- `ACCOUNT_MISSING`: the account id is not in the index.
- `SECRET_MISSING`: the secret id is not in the index, or its item is gone.
- `ACCOUNT_EXISTS`: the address is already present. The error carries the existing `accountId`. The view switches to that account and says "This account is already on this device".
- `NOT_A_PHRASE`: `deriveNext` was called on a single-key secret.
- `INDEX_LIMIT`: `nextIndex` would pass 2^31−1.
- `NAME_INVALID`: the name is empty or longer than 24 characters after trim.
- `ORDER_INVALID`: `reorder` did not receive a permutation.
- `SESSION_LOCKED` (already exists): any add, derive, rename, reorder, hide or switch while locked. It is refused, and the view shows the lock screen.
- `MIGRATION_FAILED`: the index could not be written or verified. The v1 record is untouched, and the error carries the cause.

`WALLET_EXISTS` is no longer thrown by any add path. It stays only for `create` when an index already exists.

### Provider calls (`apps/wallet/src/wallet/WalletProvider.tsx`)
```ts
interface WalletContextValue {
  // replaces hasLocalWallet/localState for views; the old names stay as derived values for one release
  readonly accounts: readonly ListedAccount[];             // embedded first (when signed in), then on-device in vault order
  readonly activeAccount: ListedAccount | null;
  switchAccount(id: string): Promise<void>;                // id = ListedAccount.id
  addDerivedAccount(secretId: string, name?: string): Promise<ListedAccount>;
  addPhraseAccount(input: { generate: true } | { phrase: string }, pin?: string, name?: string): Promise<ListedAccount>;
  addKeyAccount(privateKey: string, pin?: string, name?: string): Promise<ListedAccount>;
  renameAccount(id: string, name: string): Promise<void>;
  reorderAccounts(ids: readonly string[]): Promise<void>;
  setAccountHidden(id: string, hidden: boolean): Promise<void>;
  removeAccount(id: string, proof: VaultProof): Promise<{ removedSecret: boolean; vaultEmpty: boolean }>;
  showSecret(secretId: string, proof: VaultProof): Promise<{ kind: SecretKind; value: string }>;
  replaceSecret(secretId: string, input: { phrase: string } | { privateKey: string }, pin: string, confirmedLoss: boolean): Promise<ListedAccount>;
  resetWithSecret(input: { phrase: string } | { privateKey: string }, pin: string, confirmedLoss: boolean): Promise<ListedAccount>;
}

export interface ListedAccount {
  readonly id: string;                 // 'embedded' | 'local:<accountId>'
  readonly mode: 'embedded' | 'local' | 'injected';
  readonly address: string;
  readonly name: string;               // embedded: identity label; local: stored name; injected: wallet name
  readonly secretId: string | null;
  readonly kind: SecretKind | 'embedded' | 'injected';
  readonly path: string | null;
  readonly hidden: boolean;
  readonly lastOfSecret: boolean;
}
```
- `pin` in `addPhraseAccount` and `addKeyAccount` is used only when the vault has no index yet (the first on-device account). Otherwise it is ignored, and the vault must be unlocked.
- `walletAccount()` and `useWalletState()` (`apps/wallet/src/wallet/WalletProvider.tsx:1396-1425`) return `accounts` from this list, the stored name, the real `derivationPath` and the real `accountIndex`. The `WalletAccount.id` of a local account becomes `local:<accountId>`.
- An injected wallet stays outside the list's switch semantics. It is listed only while it is the connection, as today.

### Switch (one code path: `switchAccount`)
1. Refuse with `SESSION_LOCKED` if the target is on-device and the vault is locked. The view then opens the lock screen, and the switch completes after unlock.
2. Bump `writeEpoch`, so every in-flight write of the old account fails its `isWriteCurrent` check.
3. Cancel every pending approval: `cancelAll` in `apps/wallet/src/wallet/approval/ApprovalHost.tsx`. Each caller receives the user-rejected error (4001).
4. Run storage lifecycle `custody-switch` for the stores listed under "Per-account data".
5. Local → local: build `vault.provider(accountId)`, admit the new address, replace the connection, call `vault.setActive(accountId)`, and emit `accountsChanged([address])` on the old provider before it is dropped. Local → embedded: `leaveLocal` without locking the vault, `setActive(null)`, `connectEmbedded`. Embedded → local: as local → local, after leaving embedded. The embedded identity session is kept, so switching back needs no sign-in.
6. `custodyChoiceRepository` stays `'local'` or `'embedded'`. The active local account is remembered in the vault index (`activeId`), so a cold start reopens the same account.
7. Address-keyed queries re-key by themselves. The portfolio, activity, send, swap and names views already read the address from `useWalletState`.

### State machine
States: `empty` (no index, no embedded account), `locked`, `unlocked(active)`, `embedded(active)`, `migrating`, `failed-migration`.
- `start` → `migrating` if `vault-wallet` exists without `vault-index`, otherwise → `locked` (index present), `embedded` (signed in, no index), or `empty`.
- `empty` + create/restore/import → `unlocked(new)`. This sets the PIN and is the only add that sets the PIN.
- `locked` + PIN/passkey → `unlocked(activeId)`, or `embedded` when `activeId` is null.
- `unlocked` + idle/max-age/hidden/lock-now/other-tab lock → `locked`. The active id is kept, and so is the embedded lock, as today.
- `unlocked(a)` + switch(b) → `unlocked(b)` or `embedded`. There is no PIN step.
- `unlocked` + add (derive, phrase, key) → `unlocked(new)`. The new account becomes active. The view offers "Stay on <old name>" as a secondary action that switches back.
- `unlocked` + remove(a), with proof:
  - Another account remains → `unlocked(next)`, where next is the first visible on-device account in order, or `embedded`.
  - Last on-device account, embedded signed in → `embedded`. The index, the secrets and the lock stay only while the embedded device lock needs the lock record. Otherwise the vault is reset as `remove()` does today.
  - Last account of all → `empty`.
- `locked` + Forgot PIN → `resetWithSecret` → `unlocked(new)`, after two confirmations that every other on-device account and the embedded device lock are lost from this device.
- `migrating` → `locked`, or → `failed-migration` (a retry and an explain screen; the v1 wallet stays usable).

### Migration (v1 single wallet → v2 index)
Runs once, first thing inside `state()`, under `run()`:
1. Read `vault-wallet` (v1) and `vault-device-lock`. If `vault-index` exists with `version === 2`, delete a lingering `vault-wallet` only if `migratedFrom === 1` and every secret item exists, then stop.
2. Build the index without the PIN.
   - New `secretId` and `accountId`.
   - `kind` = the v1 kind. `fingerprint` and `address` = the v1 address. `index` = 0. `nextIndex` = 1 for a phrase.
   - `name` = "Account 1". `activeId` = the account id, or null when the stored custody choice is `embedded`.
3. The v1 item is sealed with `context = address`. It is NOT resealed, because that would need the vault key, which needs the PIN. The secret entry stores `itemContext: string` (the address) for migrated secrets, and the new secrets' context is the `secretId`. So `StoredSecret` gains `readonly itemContext?: string`, with the default `= id`. The item bytes are copied unchanged to `vault-secret:<secretId>`.
4. One atomic `store.write([put vault-secret:<id>, put vault-index])`. Then read both back and open nothing. Check that the item bytes are equal and the index parses.
5. Only after that check, `delete vault-wallet` in a second write.
6. On an interruption:
   - Interrupted before step 4: nothing was written, and the next start repeats the migration.
   - Interrupted between steps 4 and 5: the index exists, and step 1 finishes the delete.
   - Step 4 itself fails: the batch is atomic, `vault-wallet` remains, `state()` returns `MIGRATION_FAILED`, and the provider falls back to the v1 read path for that start. Unlock, show the secret and send still work. Every add path is disabled with the reason "Your wallet storage needs an update. Try again."
   The v1 read path is kept for one release behind `migrate()` returning `'failed'`.
7. No step touches `vault-device-lock`, `device-key`, `pin-attempts`, `vault-session:*` or `embedded-lock`.

### Per-account data
- Already per account: every query keyed by address, the send snapshot (`apps/wallet/src/widgets/send/*`), submitted transfers keyed `chainId:sender`, and the swap journal keyed by chain and wallet (`apps/wallet/src/platform/storage/swap-records.ts`).
- Must become keyed by lowercase address, in `apps/wallet/src/platform/storage/repositories.ts`:
  - `portfolioFilters` (hidden tokens);
  - `notificationState` (last transaction count, so a switch never fires "new transaction" for another account's history);
  - `recentRecipients`.
  `contacts` and `preferences` stay global. `pendingSend` is cleared on a switch (`custody-switch` lifecycle), and `apps/wallet/src/widgets/shell/ShellServices.tsx` already clears it on an address change.
- `account-removal` runs for the removed address: it drops that address's per-account records and its swap and transfer journals.
- On a switch, `queryClient.invalidateQueries` runs for the new address's scope only. Old addresses' caches stay until evicted.

### Approvals and connected sites
- Every approval row "Account" shows `<name> · <short address>`. The full address is kept under a details toggle: `apps/wallet/src/wallet/approval/ApprovalHost.tsx:111`.
- A request whose `request.account` is not the active account is refused with "This request is for <name>. Switch to it to continue." That is a plain error, not an automatic switch: `apps/wallet/src/wallet/approval/request.ts`.
- A switch cancels pending approvals (see Switch, step 3), and the local provider emits `accountsChanged`. Connected sites see the new account only through `eth_accounts` after the switch, which stays `[activeAddress]`. No site ever sees the list.
- When a site's registration is bound to a different account, the approval host shows "Connected with <name>" and offers a switch button. It never re-binds silently.

### What stays untouched
`seal.ts` (lock and item formats and versions), `pin.ts`, `session.ts`, `session-browser.ts`, `phrase.ts`, the device key, the PIN back-off, the passkey slots, the idle choices and the 8-hour maximum age, the embedded identity storage (`apps/wallet/src/wallet/identity-store.ts`), the injected-wallet path, and the query key shapes.

## Views

All texts are English in the module wording files and are added to the locale tables where those exist (`apps/wallet/src/lib/locale/additional-messages.ts`).

### Accounts (`apps/wallet/src/widgets/accounts/`)
- **Phone sheet and desktop popover** (`AccountsSheet.tsx`, `AccountsPanel.tsx`): one list, the embedded account first (when signed in), then the on-device accounts in stored order. Hidden accounts are left out unless "Show hidden" is on.
  - Each row: an avatar from the address, the name, the short address, a small kind tag ("Email", "Recovery phrase 1", "Imported key"), a tick on the active row, and a trailing edit button.
  - Rows are 56 px high on the phone and 48 px in the popover.
  - Tapping a row calls `switchAccount(id)` and closes the sheet.
  - Locked: tapping an on-device row opens the lock screen, and the switch completes after unlock.
  - Loading: skeleton rows. Error (vault state failed): an inline error with "Try again".
  - Under the list there is one row, "Add account", that opens the add page. It shows always when on-device storage is available, not only when there is no wallet.
- **Add page** (`AddAccount.tsx`, `AddOrConnect.tsx`), in sections:
  1. "New account from <phrase name>": one row per phrase secret, labelled with the phrase's first account name. Calls `addDerivedAccount(secretId)`, with no PIN and no setup flow, and shows a spinner on the row until done.
  2. "Create a new recovery phrase": the setup create flow without the PIN step when an index exists.
  3. "Import a recovery phrase".
  4. "Import a private key".
  5. "Sign in with email" (only when not signed in).
  6. "Browser wallet".
  Rows 1–4 are hidden when on-device storage is unavailable. When locked, they open the lock screen first.
- **Edit page** (new route `accounts/edit/:id`, `form: 'dialog', width: 420`, in the accounts shell route):
  - Name field (24 characters, save on Enter or Done), address with copy, path (phrase accounts), "Hide from list" switch, "Show recovery phrase" or "Show private key" (opens the security secret page for the account's secret), "Remove account".
  - The embedded account's edit page shows only the name (read only), the address and "Sign out".
- **Reorder**: the list header gets "Edit". In edit mode, rows show drag handles (pointer and touch) and up/down buttons (keyboard), and "Done" calls `reorderAccounts`.
- **Remove**: `RemoveAccountFlow.tsx`, new, built from `apps/wallet/src/widgets/security/RemoveWalletFlow.tsx`. The warning depends on the account:
  - Derived, not the last of its phrase: "Remove <name> from the list? The recovery phrase still holds it. Add it back with 'New account'." No backup tick. Proof `remove-account`.
  - Last account of a phrase: "This removes the recovery phrase from this device. Without your written phrase these funds are lost." Backup tick required. Proof `remove-account`.
  - Imported key: "This removes the private key from this device. Without a copy of the key these funds are lost." Backup tick required.
  - Last on-device account: the same text, plus "You will set up this device again."
  After removal, the next account becomes active and the sheet stays open on the list.
- **Desktop header account control** (`apps/wallet/src/components/nav/AccountControl.tsx`): shows the active name and short address. Opens the same popover. A keyboard shortcut is not part of this design.

### Setup (`apps/wallet/src/widgets/walletSetup/`)
- `replace` is removed as a prop. Setup has three modes: `first` (no index: phrase → confirm → PIN → passkey → done), `add` (index present and unlocked: phrase → confirm → done, with no PIN or passkey steps) and `replace-secret` (reached only from the security page).
- The footnote "This device switches to the wallet you add" becomes "<name> is added to your accounts and becomes the active one."
- `ACCOUNT_EXISTS` shows "This account is already on this device" with "Switch to it".
- The replace and loss prompts (`Prompts.tsx`) are kept only for `replace-secret` and for "Forgot PIN".

### Security (`apps/wallet/src/widgets/security/`)
- The security page keeps the vault-wide items: passkey, change PIN, auto-lock, lock now.
- "Show recovery phrase" and "Show private key" become one item, "Recovery phrases and keys", which opens a page listing each secret with its accounts' names. A row opens `SecretPage` with `secretId` (route `security/secret/:id`).
- `SecretPage.tsx` calls `showSecret(secretId, proof)`, and the title names the secret ("Recovery phrase 1").
- "Remove wallet" becomes "Remove all on-device accounts", with the current two-step proof, and its wording lists the count.
- The proof reasons in `apps/wallet/src/widgets/lock/proof.tsx` gain `remove-account` and `reveal-secret`.

### Lock (`apps/wallet/src/widgets/lock/`)
- The lock screen shows the active account's avatar and name, as today. A locked switch request shows "Unlock to switch to <name>."
- "Forgot PIN": the wording says every on-device account on this device is removed and one recovery phrase or key restores the first one. Restore or import is chosen by the user, not by the stored kind. It calls `resetWithSecret`.
- After unlock, the active account is the stored `activeId`.

### Settings
- The profile row in `apps/wallet/src/widgets/settings/SettingsWidget.tsx` shows the active name and opens the accounts list.
- The theme stays per address (`useThemeAccount(address)`).
- Account details (`apps/wallet/src/widgets/accounts/AccountDetails.tsx`) are replaced by the edit page.

### Approval
- The "Account" row reads `<name> · <short address>` on phone and desktop.
- When the request's account differs from the active account, a warning row appears, with the refusal text from the design.

## Tasks

Wave 1 (one task, blocks everything):
- **T1 Vault index and provider core.**
  - Paths: `apps/wallet/src/lib/wallet/v2/accounts.ts` (new), `apps/wallet/src/lib/wallet/v2/vault.ts`, `apps/wallet/src/lib/wallet/v2/provider.ts`, `apps/wallet/src/wallet/WalletProvider.tsx`, `apps/wallet/src/wallet/session.ts`, `apps/wallet/src/lib/wallet/types/index.ts`, and the cases under `apps/wallet/src/lib/wallet/v2/*.test.ts` and `apps/wallet/src/wallet/*.test.tsx`.
  - Acceptance: every type, call, error, switch step, state transition and migration step in "Design" exists as written. Old context names stay as derived values so views still build.
  - Cases:
    - `vault_derives_the_next_index_of_a_phrase`
    - `vault_never_reuses_an_index_after_remove`
    - `vault_adds_a_second_phrase_beside_the_first`
    - `vault_adds_an_imported_key_beside_a_phrase`
    - `vault_refuses_a_duplicate_address_with_its_account_id`
    - `vault_refuses_add_while_locked`
    - `vault_shows_the_secret_of_the_named_secret_only`
    - `vault_removing_the_last_account_of_a_phrase_removes_its_secret`
    - `vault_removing_the_last_account_resets_like_remove_today`
    - `vault_rename_reorder_hide_persist_across_reload`
    - `migration_keeps_the_v1_item_bytes_and_address`
    - `migration_interrupted_before_the_write_repeats`
    - `migration_interrupted_after_the_write_finishes_the_delete`
    - `migration_failure_keeps_v1_usable`
    - `one_pin_unlocks_every_account`
    - `switch_cancels_pending_approvals_and_bumps_the_epoch`
    - `switch_emits_accountsChanged`
    - `cold_start_reopens_the_active_account`
    - `embedded_and_local_listed_together`
  - The case `vault_refuses_a_second_wallet_while_one_stands` is replaced.

Wave 2 (in parallel after T1; no shared paths):
- **T2 Accounts list, switch, edit, reorder, remove.**
  - Paths: `apps/wallet/src/widgets/accounts/*` (except `AddAccount.tsx`, `setupWindow.tsx`), new `apps/wallet/src/widgets/accounts/RemoveAccountFlow.tsx`, `apps/wallet/src/components/nav/AccountControl.tsx`.
  - Cases: `switching_from_the_sheet_changes_the_portfolio_address`, `locked_switch_opens_lock_then_switches`, `rename_saves_on_enter`, `reorder_by_keyboard`, `remove_warns_by_kind`, `last_of_phrase_needs_the_backup_tick`.
  - Renders: accounts sheet with 1, 3 and 12 accounts (one hidden), locked, edit page per kind, reorder mode, each remove warning; phone 390 and desktop 1280.
- **T3 Setup adds instead of replacing.**
  - Paths: `apps/wallet/src/widgets/walletSetup/*`, `apps/wallet/src/widgets/accounts/AddAccount.tsx`, `apps/wallet/src/widgets/accounts/setupWindow.tsx`.
  - Cases: `add_mode_skips_the_pin_step`, `import_adds_and_activates`, `existing_address_offers_switch`, `new_account_from_phrase_needs_no_setup`.
  - Renders: add page with two phrases and one key; add mode create, confirm and done; exists notice.
- **T4 Security per secret and lock wording.**
  - Paths: `apps/wallet/src/widgets/security/*`, `apps/wallet/src/widgets/lock/*`.
  - Cases: `secret_list_names_accounts`, `reveal_shows_the_chosen_secret`, `forgot_pin_warns_every_account_is_removed`, `remove_all_lists_the_count`.
  - Renders: secret list, secret page per kind, forgot-PIN steps, lock with "Unlock to switch".
- **T5 Approval names the account.**
  - Paths: `apps/wallet/src/wallet/approval/*`.
  - Cases: `approval_row_shows_name_and_short_address`, `request_for_another_account_is_refused_with_its_name`, `switch_rejects_pending_with_4001`.
  - Renders: approval sheet (phone, desktop), mismatch warning.
- **T6 Per-account storage.**
  - Paths: `apps/wallet/src/platform/storage/*`, `apps/wallet/src/widgets/shell/useNotificationLifecycle.ts`, `apps/wallet/src/widgets/portfolio/*` filter reads.
  - Cases: `hidden_tokens_are_per_account`, `no_new_transaction_notice_after_switch`, `recent_recipients_per_account`, `account_removal_drops_its_records`.
  - Renders: none.

Wave 3:
- **T7 Views document and wrapper removal.** Depends on T2–T6.
  - Paths: `spec/layerx-merge/programme/docs/wallet-ui/views-settings-accounts.md`, and the compatibility wrappers in `apps/wallet/src/wallet/WalletProvider.tsx` and `apps/wallet/src/lib/wallet/v2/vault.ts`.
  - Acceptance: no caller of `hasLocalWallet`, `showLocalPhrase` or `removeLocalWallet` remains.
