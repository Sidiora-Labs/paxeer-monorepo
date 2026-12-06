import { browserCrypto } from './ports.js';
import { createSeal } from './seal.js';
import {
  EXTERNAL_SLOT_ID,
  externalSecret,
  sealExternalSlot,
  openExternalSlot,
} from './slot-external.js';
import { getAddress, getBytes, hexlify } from 'ethers';
import {
  VAULT_INDEX_KEY,
  VAULT_INDEX_VERSION,
  secretItemKey,
  type SecretKind,
  type StoredSecret,
  type StoredAccount,
  type VaultIndex,
  type VaultAccountView,
  type VaultState,
} from './accounts.js';
export type { VaultState } from './accounts.js';
import {
  deriveAccount,
  importAccount,
  withDerivedKey,
  withImportedKey,
  type KeyOperation,
} from './account.js';
import type {
  PasskeyBrowser,
  PasskeyEnrollmentOptions,
  PasskeyErrorCode,
  PasskeySlot,
} from './passkey.js';
import { entropyToPhrase, generatePhrase, phraseToEntropy } from './phrase.js';
import { attemptPin, readPinAttempts, resetPinAttempts, type PinAttempts } from './pin.js';
import { createLocalProvider, type LocalProviderOptions } from './provider.js';
import type { ItemRecord, LockRecord, OpenedLock } from './seal.js';
import { SessionError, type WalletSession } from './session.js';
import {
  getOrCreateDeviceKey,
  readDeviceKey,
  type StoreEntry,
  type WalletStore,
} from './store.js';

export type WalletKind = SecretKind;
export type ProviderOptions = Partial<
  Pick<LocalProviderOptions, 'read' | 'confirm' | 'fee' | 'chainId'>
>;
export type VaultProof =
  | { readonly kind: 'pin'; readonly pin: string }
  | { readonly kind: 'passkey' };
export type VaultErrorCode =
  | 'ACCOUNT_MISSING'
  | 'SECRET_MISSING'
  | 'ACCOUNT_EXISTS'
  | 'NOT_A_PHRASE'
  | 'INDEX_LIMIT'
  | 'NAME_INVALID'
  | 'ORDER_INVALID'
  | 'MIGRATION_FAILED'
  | 'WALLET_EXISTS'
  | 'WALLET_MISSING'
  | 'PROOF_REQUIRED'
  | 'PIN_REFUSED'
  | 'PIN_WAITING'
  | 'PASSKEY_MISSING'
  | 'PHRASE_UNAVAILABLE'
  | 'KEY_UNAVAILABLE'
  | 'REPLACEMENT_CONFIRMATION_REQUIRED'
  | 'SESSION_LOCKED'
  | 'VAULT_REFUSED'
  | PasskeyErrorCode;

export class VaultError extends Error {
  constructor(
    readonly code: VaultErrorCode,
    readonly accountId?: string,
    cause?: unknown
  ) {
    super(
      code === 'MIGRATION_FAILED' ? 'Your wallet storage needs an update. Try again.' : code,
      cause === undefined ? undefined : { cause }
    );
  }
}

interface StoredLock {
  readonly id: string;
  readonly lock: LockRecord;
  readonly pinLength?: number;
  readonly passkey?: { readonly id: string; readonly slot: PasskeySlot };
}

interface StoredWallet extends StoredLock {
  readonly address: string;
  readonly kind: WalletKind;
  readonly item: ItemRecord;
}

export class VaultHolding {
  constructor(
    readonly id: string,
    private opened: OpenedLock | undefined
  ) {}

  clear(): void {
    this.opened = undefined;
  }

  use<T>(operation: (opened: OpenedLock) => T): T {
    if (!this.opened) throw new VaultError('SESSION_LOCKED');
    return operation(this.opened);
  }
}

export interface VaultOptions {
  readonly crypto?: Crypto;
  readonly keepSession?: boolean;
  readonly beforeOperation?: () => Promise<void>;
  readonly afterOperation?: () => Promise<void>;
  readonly store: WalletStore;
  readonly session: Pick<
    WalletSession<VaultHolding, unknown>,
    'state' | 'unlock' | 'use' | 'lock'
  >;
  readonly passkey: Pick<typeof import('./passkey.js'), 'enrolPasskey' | 'unlockPasskey'>;
  readonly browser: PasskeyBrowser;
  readonly enrollment: PasskeyEnrollmentOptions;
  readonly read: LocalProviderOptions['read'];
  readonly confirm: NonNullable<LocalProviderOptions['confirm']>;
  readonly fee: LocalProviderOptions['fee'];
  readonly chainId: LocalProviderOptions['chainId'];
  readonly clock: () => number;
  readonly custodyChoice?: () => 'local' | 'embedded' | 'injected' | null;
}

const WALLET = 'vault-wallet';
const DEVICE_LOCK = 'vault-device-lock';
const sessionKey = (key: string) => `vault-session:${key}`;
const operations = new WeakMap<WalletStore, Promise<unknown>>();

export function createVault(options: VaultOptions) {
  const { store, session } = options;
  const crypto = options.crypto ?? browserCrypto();
  const {
    addKeySlot,
    addKeySlotWithKey,
    changePin,
    changePinWithKey,
    createLock,
    openLock,
    openLockWithKey,
    removeKeySlot,
  } = createSeal(crypto);

  function run<T>(operation: () => Promise<T>): Promise<T> {
    const previous = operations.get(store) ?? Promise.resolve();
    const pending = previous
      .catch(() => {})
      .then(async () => {
        await options.beforeOperation?.();
        try {
          return await operation();
        } finally {
          await options.afterOperation?.();
        }
      })
      .catch((error: unknown) => {
        if (error instanceof VaultError) throw error;
        if (error instanceof SessionError && error.code === 'SESSION_LOCKED') {
          throw new VaultError('SESSION_LOCKED');
        }
        throw new VaultError('VAULT_REFUSED');
      });
    operations.set(store, pending);
    void pending
      .finally(() => {
        if (operations.get(store) === pending) operations.delete(store);
      })
      .catch(() => {});
    return pending;
  }

  let migrationFailure: VaultError | undefined;

  const randomId = () => hexlify(crypto.getRandomValues(new Uint8Array(16)));

  function parseIndex(value: unknown): VaultIndex {
    if (!value || typeof value !== 'object') throw new VaultError('VAULT_REFUSED');
    const index = value as VaultIndex;
    if (
      index.version !== VAULT_INDEX_VERSION ||
      typeof index.lockId !== 'string' ||
      !Array.isArray(index.secrets) ||
      !Array.isArray(index.accounts) ||
      (index.activeId !== null &&
        !index.accounts.some((account) => account.id === index.activeId)) ||
      new Set(index.accounts.map((account) => account.id)).size !== index.accounts.length ||
      new Set(index.secrets.map((secret) => secret.id)).size !== index.secrets.length ||
      new Set(index.accounts.map((account) => account.address.toLowerCase())).size !==
        index.accounts.length ||
      index.secrets.some(
        (secret) =>
          typeof secret.id !== 'string' ||
          !['phrase', 'single-key'].includes(secret.kind) ||
          !Number.isSafeInteger(secret.nextIndex) ||
          secret.nextIndex < 1 ||
          secret.nextIndex > 2 ** 31 ||
          (secret.kind === 'single-key' && secret.nextIndex !== 1)
      ) ||
      index.accounts.some(
        (account) =>
          !index.secrets.some((secret) => secret.id === account.secretId) ||
          !Number.isSafeInteger(account.index) ||
          account.index < 0 ||
          account.index >= 2 ** 31 ||
          getAddress(account.address) !== account.address ||
          validName(account.name) !== account.name ||
          typeof account.hidden !== 'boolean'
      )
    )
      throw new VaultError('VAULT_REFUSED');
    return index;
  }

  async function migrateInternal(): Promise<'none' | 'done' | 'resumed' | 'failed'> {
    try {
      const saved = await store.get<VaultIndex>(VAULT_INDEX_KEY);
      const legacy = await store.get<StoredWallet>(WALLET);
      if (saved) {
        const index = parseIndex(saved);
        if (legacy && index.migratedFrom === 1) {
          for (const secret of index.secrets) {
            const item = await store.get<ItemRecord>(secretItemKey(secret.id));
            if (!item) throw new VaultError('SECRET_MISSING');
            if (
              secret.itemContext === legacy.address &&
              JSON.stringify(item) !== JSON.stringify(legacy.item)
            )
              throw new VaultError('VAULT_REFUSED');
          }
          await store.write([[WALLET]]);
          migrationFailure = undefined;
          return 'resumed';
        }
        migrationFailure = undefined;
        return 'none';
      }
      if (!legacy) return 'none';
      const shared = await store.get<StoredLock>(DEVICE_LOCK);
      const id = randomId();
      const accountId = randomId();
      const createdAt = options.clock();
      const index: VaultIndex & { legacyLock?: StoredLock } = {
        ...(!shared
          ? {
              legacyLock: {
                id: legacy.id,
                lock: legacy.lock,
                ...(legacy.pinLength === undefined ? {} : { pinLength: legacy.pinLength }),
                ...(legacy.passkey ? { passkey: legacy.passkey } : {}),
              },
            }
          : {}),
        version: VAULT_INDEX_VERSION,
        lockId: shared?.id ?? legacy.id,
        secrets: [
          {
            id,
            kind: legacy.kind,
            fingerprint: legacy.address,
            nextIndex: 1,
            itemContext: legacy.address,
            createdAt,
          },
        ],
        accounts: [
          {
            id: accountId,
            secretId: id,
            index: 0,
            address: legacy.address,
            name: 'Account 1',
            hidden: false,
            createdAt,
          },
        ],
        activeId: options.custodyChoice?.() === 'embedded' ? null : accountId,
        migratedFrom: 1,
        createdCount: 1,
      };
      await store.write([
        [secretItemKey(id), legacy.item],
        [VAULT_INDEX_KEY, index],
      ]);
      const verified = parseIndex(await store.get(VAULT_INDEX_KEY));
      const item = await store.get<ItemRecord>(secretItemKey(id));
      if (
        JSON.stringify(verified) !== JSON.stringify(index) ||
        JSON.stringify(item) !== JSON.stringify(legacy.item)
      )
        throw new VaultError('VAULT_REFUSED');
      await store.write([[WALLET]]);
      migrationFailure = undefined;
      return 'done';
    } catch (cause) {
      migrationFailure = new VaultError('MIGRATION_FAILED', undefined, cause);
      return 'failed';
    }
  }

  async function readIndex(mutable = false): Promise<VaultIndex | undefined> {
    if (mutable && migrationFailure) throw migrationFailure;
    const saved = await store.get<VaultIndex>(VAULT_INDEX_KEY);
    if (saved && !migrationFailure) return parseIndex(saved);
    const legacy = await store.get<StoredWallet>(WALLET);
    if (legacy) {
      if (mutable) throw new VaultError('MIGRATION_FAILED', undefined, migrationFailure);
      const shared = await store.get<StoredLock>(DEVICE_LOCK);
      return {
        version: 2,
        lockId: shared?.id ?? legacy.id,
        secrets: [
          {
            id: legacy.id,
            kind: legacy.kind,
            fingerprint: legacy.address,
            nextIndex: 1,
            itemContext: legacy.address,
            createdAt: 0,
          },
        ],
        accounts: [
          {
            id: legacy.id,
            secretId: legacy.id,
            index: 0,
            address: legacy.address,
            name: 'Account 1',
            hidden: false,
            createdAt: 0,
          },
        ],
        activeId: legacy.id,
        createdCount: 1,
      };
    }
    return saved ? parseIndex(saved) : undefined;
  }

  async function requiredIndex(mutable = false): Promise<VaultIndex> {
    const index = await readIndex(mutable);
    if (!index) throw new VaultError('WALLET_MISSING');
    return index;
  }

  async function lockRecord(): Promise<StoredLock> {
    const shared = await store.get<StoredLock>(DEVICE_LOCK);
    if (shared) return shared;
    const legacy = await store.get<StoredWallet>(WALLET);
    if (legacy) return legacy;
    const index = await store.get<VaultIndex & { legacyLock?: StoredLock }>(VAULT_INDEX_KEY);
    if (index?.legacyLock) return index.legacyLock;
    throw new VaultError('WALLET_MISSING');
  }

  async function saveLock(input: StoredLock): Promise<void> {
    const record: StoredLock = {
      id: input.id,
      lock: input.lock,
      ...(input.pinLength === undefined ? {} : { pinLength: input.pinLength }),
      ...(input.passkey ? { passkey: input.passkey } : {}),
    };
    const legacy = await store.get<StoredWallet>(WALLET);
    const entries: StoreEntry[] = [[DEVICE_LOCK, record]];
    if (legacy) {
      const { passkey: _passkey, ...rest } = legacy;
      entries.push([WALLET, { ...rest, ...record }]);
    }
    await store.write(entries);
  }

  function validName(name: string): string {
    const value = name.trim();
    if (value.length < 1 || value.length > 24) throw new VaultError('NAME_INVALID');
    return value;
  }

  function accountIn(index: VaultIndex, id: string): StoredAccount {
    const account = index.accounts.find((entry) => entry.id === id);
    if (!account) throw new VaultError('ACCOUNT_MISSING');
    return account;
  }

  function secretIn(index: VaultIndex, id: string): StoredSecret {
    const secret = index.secrets.find((entry) => entry.id === id);
    if (!secret) throw new VaultError('SECRET_MISSING');
    return secret;
  }

  function view(index: VaultIndex, account: StoredAccount): VaultAccountView {
    const secret = secretIn(index, account.secretId);
    return {
      id: account.id,
      secretId: secret.id,
      kind: secret.kind,
      index: account.index,
      path: secret.kind === 'phrase' ? `m/44'/60'/0'/0/${account.index}` : null,
      address: account.address,
      name: account.name,
      hidden: account.hidden,
      lastOfSecret: index.accounts.filter((entry) => entry.secretId === secret.id).length === 1,
    };
  }

  function unlocked(index: VaultIndex): VaultHolding {
    return session.use((holding) => {
      if (holding.id !== index.lockId) throw new VaultError('SESSION_LOCKED');
      return holding;
    });
  }

  function assertHolding(holding: VaultHolding): void {
    session.use((current) => {
      if (current !== holding) throw new VaultError('SESSION_LOCKED');
    });
  }

  async function secretItem(secret: StoredSecret): Promise<ItemRecord> {
    if (migrationFailure) {
      const legacy = await store.get<StoredWallet>(WALLET);
      if (legacy?.id === secret.id) return legacy.item;
    }
    const item = await store.get<ItemRecord>(secretItemKey(secret.id));
    if (!item) throw new VaultError('SECRET_MISSING');
    return item;
  }

  function assertUnique(
    index: VaultIndex | undefined,
    address: string,
    exceptSecret?: string
  ): void {
    const existing = index?.accounts.find(
      (account) =>
        account.secretId !== exceptSecret &&
        account.address.toLowerCase() === address.toLowerCase()
    );
    if (existing) throw new VaultError('ACCOUNT_EXISTS', existing.id);
  }

  async function deviceKey(): Promise<CryptoKey> {
    const key = await readDeviceKey(store);
    if (!key) throw new VaultError('VAULT_REFUSED');
    return key;
  }

  async function freshProof<T>(
    record: StoredLock,
    proof: VaultProof,
    operation: (opened: OpenedLock, device: CryptoKey, slotKey?: Uint8Array) => Promise<T>
  ): Promise<T> {
    if (!proof || (proof.kind !== 'pin' && proof.kind !== 'passkey')) {
      throw new VaultError('PROOF_REQUIRED');
    }
    const device = await deviceKey();
    if (proof.kind === 'pin') {
      const attempt = await attemptPin(store, options.clock, () =>
        openLock(record.lock, proof.pin, device)
      );
      if (attempt.status === 'waiting') throw new VaultError('PIN_WAITING');
      if (attempt.status === 'refused') throw new VaultError('PIN_REFUSED');
      return operation(attempt.value, device);
    }
    if (!record.passkey) throw new VaultError('PASSKEY_MISSING');
    const result = await options.passkey.unlockPasskey(options.browser, record.passkey.slot);
    if (!result.ok) throw new VaultError(result.code);
    try {
      const opened = await openLockWithKey(
        record.lock,
        record.passkey.id,
        result.value,
        device
      );
      await resetPinAttempts(store);
      return await operation(opened, device, result.value);
    } finally {
      result.value.fill(0);
    }
  }

  function keyBytes(value: string): Uint8Array {
    if (!/^(?:0x)?[0-9a-fA-F]{64}$/.test(value)) throw new VaultError('VAULT_REFUSED');
    return getBytes(value.startsWith('0x') ? value : `0x${value}`);
  }

  function inputBytes(input: { phrase: string } | { privateKey: string }) {
    return 'phrase' in input
      ? { bytes: phraseToEntropy(input.phrase), kind: 'phrase' as const }
      : { bytes: keyBytes(input.privateKey), kind: 'single-key' as const };
  }

  async function install(
    bytes: Uint8Array,
    kind: SecretKind,
    pin?: string,
    name?: string
  ): Promise<VaultAccountView> {
    try {
      const index = await readIndex(true);
      const holding = index ? unlocked(index) : undefined;
      const address =
        kind === 'phrase'
          ? await deriveAccount(bytes)
          : await importAccount(new Uint8Array(bytes));
      assertUnique(index, address);
      const createdAt = options.clock();
      const count = (index?.createdCount ?? index?.accounts.length ?? 0) + 1;
      const account: StoredAccount = {
        id: randomId(),
        secretId: randomId(),
        index: 0,
        address,
        name: validName(name ?? `${kind === 'phrase' ? 'Account' : 'Imported key'} ${count}`),
        hidden: false,
        createdAt,
      };
      const secret: StoredSecret = {
        id: account.secretId,
        kind,
        fingerprint: address,
        nextIndex: 1,
        ...(kind === 'phrase' ? { words: (bytes.length === 16 ? 12 : 24) as 12 | 24 } : {}),
        createdAt,
      };
      let record = index ? await lockRecord() : await store.get<StoredLock>(DEVICE_LOCK);
      let opened: OpenedLock;
      if (holding) {
        opened = holding.use((value) => value);
      } else {
        if (pin === undefined) throw new VaultError('PROOF_REQUIRED');
        const device = await getOrCreateDeviceKey(store, crypto);
        record ??= {
          id: randomId(),
          lock: await createLock(pin, device),
          pinLength: pin.length,
        };
        opened = await freshProof(record, { kind: 'pin', pin }, async (value) => value);
      }
      if (!record) throw new VaultError('VAULT_REFUSED');
      const item = await opened.seal(bytes, kind, secret.id);
      if (holding) assertHolding(holding);
      const next: VaultIndex = {
        ...index,
        version: 2,
        lockId: record.id,
        secrets: [...(index?.secrets ?? []), secret],
        accounts: [...(index?.accounts ?? []), account],
        activeId: account.id,
        createdCount: count,
      };
      const entries: StoreEntry[] = [
        [secretItemKey(secret.id), item],
        [VAULT_INDEX_KEY, next],
      ];
      if (!index)
        entries.push(
          [DEVICE_LOCK, record],
          ['pin-attempts', { failures: 0, lastFailure: 0 } satisfies PinAttempts]
        );
      await store.write(entries);
      if (!holding) session.unlock(new VaultHolding(record.id, opened));
      return view(next, account);
    } finally {
      bytes.fill(0);
    }
  }

  async function create(words?: 12 | 24): Promise<string>;
  async function create(pin: string): Promise<{ phrase: string; account: VaultAccountView }>;
  async function create(phrase: string, pin: string): Promise<void>;
  async function create(
    input: 12 | 24 | string = 12,
    pin?: string
  ): Promise<string | void | { phrase: string; account: VaultAccountView }> {
    return run(async () => {
      if (await readIndex(true)) throw new VaultError('WALLET_EXISTS');
      if (typeof input !== 'string') return generatePhrase(input, crypto);
      if (pin !== undefined) {
        await install(phraseToEntropy(input), 'phrase', pin);
        return;
      }
      const phrase = generatePhrase(12, crypto);
      const account = await install(phraseToEntropy(phrase), 'phrase', input);
      return { phrase, account };
    });
  }

  async function useKey<T>(
    accountId: string | undefined,
    operation: KeyOperation<T>,
    expectedLockId?: string
  ): Promise<T> {
    const index = await requiredIndex();
    const account = accountIn(index, accountId ?? index.activeId ?? '');
    if (expectedLockId !== undefined && expectedLockId !== index.lockId)
      throw new VaultError('SESSION_LOCKED');
    const secret = secretIn(index, account.secretId);
    const item = await secretItem(secret);
    const holding = unlocked(index);
    return holding.use((opened) =>
      opened.withItem(item, secret.kind, secret.itemContext ?? secret.id, (bytes) => {
        const use: KeyOperation<T> = (key) => {
          assertHolding(holding);
          return operation(key);
        };
        return secret.kind === 'phrase'
          ? withDerivedKey(bytes, use, account.index)
          : withImportedKey(bytes, use);
      })
    );
  }

  async function reveal<T>(
    secretId: string,
    proof: VaultProof,
    operation: (kind: SecretKind, value: string) => T | Promise<T>
  ): Promise<T> {
    const index = await requiredIndex();
    const secret = secretIn(index, secretId);
    const item = await secretItem(secret);
    return freshProof(await lockRecord(), proof, (opened) =>
      opened.withItem(item, secret.kind, secret.itemContext ?? secret.id, (bytes) =>
        operation(
          secret.kind,
          secret.kind === 'phrase' ? entropyToPhrase(bytes) : hexlify(bytes)
        )
      )
    );
  }

  async function removeAccounts(
    index: VaultIndex,
    removed: readonly StoredAccount[]
  ): Promise<{ removedSecret: boolean; vaultEmpty: boolean }> {
    const accounts = index.accounts.filter(
      (account) => !removed.some((entry) => entry.id === account.id)
    );
    const secrets = index.secrets.filter((secret) =>
      accounts.some((account) => account.secretId === secret.id)
    );
    const discarded = index.secrets.filter((secret) => !secrets.includes(secret));
    const vaultEmpty = accounts.length === 0;
    const embedded = await store.get('embedded-lock');
    const next: VaultIndex = {
      ...index,
      accounts,
      secrets,
      activeId: accounts.some((account) => account.id === index.activeId)
        ? index.activeId
        : (accounts.find((account) => !account.hidden)?.id ??
          (embedded ? null : (accounts[0]?.id ?? null))),
    };
    const entries: StoreEntry[] = discarded.map((secret) => [secretItemKey(secret.id)]);
    entries.push(vaultEmpty && !embedded ? [VAULT_INDEX_KEY] : [VAULT_INDEX_KEY, next]);
    if (vaultEmpty && !embedded) entries.push([DEVICE_LOCK], ['pin-attempts'], ['device-key']);
    if (await store.get(WALLET)) entries.push([WALLET]);
    await store.write(entries);
    if (vaultEmpty && !embedded) session.lock();
    return { removedSecret: discarded.length > 0, vaultEmpty };
  }

  function withKey<T>(operation: KeyOperation<T>): Promise<T>;
  function withKey<T>(accountId: string, operation: KeyOperation<T>): Promise<T>;
  function withKey<T>(
    accountOrOperation: string | KeyOperation<T>,
    operation?: KeyOperation<T>
  ): Promise<T> {
    return run(() =>
      typeof accountOrOperation === 'string'
        ? useKey(accountOrOperation, operation!)
        : useKey(undefined, accountOrOperation)
    );
  }

  return {
    storedPinLength(): Promise<number | null> {
      return run(async () => {
        const { pinLength } = await lockRecord();
        if (pinLength === undefined) return null;
        if (!Number.isInteger(pinLength) || pinLength < 6 || pinLength > 12)
          throw new VaultError('VAULT_REFUSED');
        return pinLength;
      });
    },
    pinAttemptsRemaining(): Promise<number> {
      return run(async () => {
        await lockRecord();
        return (await readPinAttempts(store, options.clock)).remaining;
      });
    },
    checkProof(proof: VaultProof): Promise<void> {
      return run(async () => freshProof(await lockRecord(), proof, async () => {}));
    },
    ensureSessionLock(pin: string): Promise<void> {
      return run(async () => {
        let record = await store.get<StoredLock>(DEVICE_LOCK);
        if (!record && (await readIndex())) record = await lockRecord();
        record ??= await store.get<StoredWallet>(WALLET);
        const device = await getOrCreateDeviceKey(store, crypto);
        if (!record) {
          record = {
            id: hexlify(crypto.getRandomValues(new Uint8Array(16))),
            lock: await createLock(pin, device),
            pinLength: pin.length,
          };
        }
        const opened = await freshProof(record, { kind: 'pin', pin }, async (value) => value);
        await store.put<StoredLock>(DEVICE_LOCK, {
          id: record.id,
          lock: record.lock,
          ...(record.pinLength === undefined ? {} : { pinLength: record.pinLength }),
          ...(record.passkey ? { passkey: record.passkey } : {}),
        });
        session.unlock(new VaultHolding(record.id, opened));
      });
    },
    unlockSession(proof: VaultProof): Promise<void> {
      return run(async () => {
        const record = await lockRecord();
        await freshProof(record, proof, async (opened) => {
          session.unlock(new VaultHolding(record.id, opened));
        });
      });
    },
    withSessionProof<T>(
      proof: VaultProof,
      operation: (opened: OpenedLock) => Promise<T>
    ): Promise<T> {
      return run(async () => freshProof(await lockRecord(), proof, operation));
    },
    sealSession(key: string, value: string): Promise<void> {
      return run(async () => {
        const holding = session.use((value) => value);
        const bytes = new TextEncoder().encode(value);
        try {
          const item = await holding.use((opened) => opened.seal(bytes, 'session', key));
          session.use((current) => {
            if (current !== holding) throw new VaultError('SESSION_LOCKED');
          });
          await store.put(sessionKey(key), item);
        } finally {
          bytes.fill(0);
        }
      });
    },
    openSession(key: string): Promise<string | null> {
      return run(async () => {
        if (session.state === 'locked') return null;
        const item = await store.get<ItemRecord>(sessionKey(key));
        if (!item) return null;
        const holding = session.use((value) => value);
        const value = await holding.use((opened) =>
          opened.withItem(item, 'session', key, (bytes) => new TextDecoder().decode(bytes))
        );
        return session.use((current) => {
          if (current !== holding) throw new VaultError('SESSION_LOCKED');
          return value;
        });
      });
    },
    deleteSession(key: string): Promise<void> {
      return run(() => store.delete(sessionKey(key)));
    },
    releaseSessionLock(): Promise<void> {
      return run(async () => {
        session.lock();
        const index = await readIndex();
        if (!index?.accounts.length && !(await store.get(WALLET))) {
          await store.write([
            [DEVICE_LOCK],
            [VAULT_INDEX_KEY],
            ['pin-attempts'],
            ['device-key'],
          ]);
        }
      });
    },
    migrate: () => run(migrateInternal),
    state(): Promise<VaultState> {
      return run(async () => {
        await migrateInternal();
        const index = await readIndex();
        const record = index ? await lockRecord() : await store.get<StoredLock>(DEVICE_LOCK);
        const { waitSeconds } = await readPinAttempts(store, options.clock);
        const accounts = index?.accounts.map((account) => view(index, account)) ?? [];
        const active = accounts.find((account) => account.id === index?.activeId);
        return {
          hasWallet: accounts.length > 0,
          accounts,
          activeId: index?.activeId ?? null,
          address: active?.address ?? null,
          kind: active?.kind ?? null,
          hasPasskey: record?.passkey !== undefined,
          locked:
            session.state === 'locked' ||
            !record ||
            session.use((holding) => holding.id !== record.id),
          waitSeconds,
          ...(migrationFailure
            ? {
                migrationError: {
                  code: 'MIGRATION_FAILED' as const,
                  cause: migrationFailure.cause,
                },
              }
            : {}),
        };
      });
    },
    create,
    addPhrase(
      input: { generate: true } | { phrase: string },
      name?: string
    ): Promise<VaultAccountView> {
      return run(async () => {
        const index = await requiredIndex(true);
        unlocked(index);
        return install(
          phraseToEntropy('phrase' in input ? input.phrase : generatePhrase(12, crypto)),
          'phrase',
          undefined,
          name
        );
      });
    },
    addKey(privateKey: string, name?: string): Promise<VaultAccountView> {
      return run(async () => {
        const index = await requiredIndex(true);
        unlocked(index);
        return install(keyBytes(privateKey), 'single-key', undefined, name);
      });
    },
    deriveNext(secretId: string, name?: string): Promise<VaultAccountView> {
      return run(async () => {
        const index = await requiredIndex(true);
        const holding = unlocked(index);
        const secret = secretIn(index, secretId);
        if (secret.kind !== 'phrase') throw new VaultError('NOT_A_PHRASE');
        if (secret.nextIndex >= 2 ** 31) throw new VaultError('INDEX_LIMIT');
        const item = await secretItem(secret);
        const address = await holding.use((opened) =>
          opened.withItem(item, secret.kind, secret.itemContext ?? secret.id, (bytes) =>
            deriveAccount(bytes, secret.nextIndex)
          )
        );
        assertUnique(index, address);
        const count = (index.createdCount ?? index.accounts.length) + 1;
        const account: StoredAccount = {
          id: randomId(),
          secretId,
          index: secret.nextIndex,
          address,
          name: validName(name ?? `Account ${count}`),
          hidden: false,
          createdAt: options.clock(),
        };
        const next: VaultIndex = {
          ...index,
          accounts: [...index.accounts, account],
          activeId: account.id,
          secrets: index.secrets.map((entry) =>
            entry.id === secretId ? { ...entry, nextIndex: secret.nextIndex + 1 } : entry
          ),
          createdCount: count,
        };
        assertHolding(holding);
        await store.write([[VAULT_INDEX_KEY, next]]);
        return view(next, account);
      });
    },
    rename(accountId: string, name: string): Promise<void> {
      return run(async () => {
        const index = await requiredIndex(true);
        unlocked(index);
        accountIn(index, accountId);
        const value = validName(name);
        await store.write([
          [
            VAULT_INDEX_KEY,
            {
              ...index,
              accounts: index.accounts.map((account) =>
                account.id === accountId ? { ...account, name: value } : account
              ),
            },
          ],
        ]);
      });
    },
    reorder(orderedIds: readonly string[]): Promise<void> {
      return run(async () => {
        const index = await requiredIndex(true);
        unlocked(index);
        if (
          orderedIds.length !== index.accounts.length ||
          new Set(orderedIds).size !== orderedIds.length ||
          orderedIds.some((id) => !index.accounts.some((account) => account.id === id))
        )
          throw new VaultError('ORDER_INVALID');
        await store.write([
          [
            VAULT_INDEX_KEY,
            {
              ...index,
              accounts: orderedIds.map((id) => accountIn(index, id)),
            },
          ],
        ]);
      });
    },
    setHidden(accountId: string, hidden: boolean): Promise<void> {
      return run(async () => {
        const index = await requiredIndex(true);
        unlocked(index);
        accountIn(index, accountId);
        await store.write([
          [
            VAULT_INDEX_KEY,
            {
              ...index,
              accounts: index.accounts.map((account) =>
                account.id === accountId ? { ...account, hidden } : account
              ),
            },
          ],
        ]);
      });
    },
    setActive(accountId: string | null): Promise<void> {
      return run(async () => {
        const index = await requiredIndex(true);
        unlocked(index);
        if (accountId !== null) accountIn(index, accountId);
        await store.write([[VAULT_INDEX_KEY, { ...index, activeId: accountId }]]);
      });
    },
    removeAccount(
      accountId: string,
      proof: VaultProof
    ): Promise<{ removedSecret: boolean; vaultEmpty: boolean }> {
      return run(async () => {
        const index = await requiredIndex(true);
        const account = accountIn(index, accountId);
        const record = await lockRecord();
        return freshProof(record, proof, async (opened) => {
          const result = await removeAccounts(index, [account]);
          if (
            session.state === 'locked' &&
            (!result.vaultEmpty || (await store.get('embedded-lock')))
          )
            session.unlock(new VaultHolding(record.id, opened));
          return result;
        });
      });
    },
    showSecret(
      secretId: string,
      proof: VaultProof
    ): Promise<{ kind: SecretKind; value: string }> {
      return run(() => reveal(secretId, proof, (kind, value) => ({ kind, value })));
    },
    replaceSecret(
      secretId: string,
      input: { phrase: string } | { privateKey: string },
      pin: string,
      confirmedLoss: boolean
    ): Promise<VaultAccountView> {
      return run(async () => {
        const index = await requiredIndex(true);
        secretIn(index, secretId);
        if (!confirmedLoss) throw new VaultError('REPLACEMENT_CONFIRMATION_REQUIRED');
        const { bytes, kind } = inputBytes(input);
        try {
          const fingerprint =
            kind === 'phrase'
              ? await deriveAccount(bytes)
              : await importAccount(new Uint8Array(bytes));
          const previous = index.accounts.filter((account) => account.secretId === secretId);
          const accounts: StoredAccount[] = [];
          for (const old of kind === 'single-key' ? previous.slice(0, 1) : previous) {
            const account = {
              ...old,
              index: kind === 'phrase' ? old.index : 0,
              address: kind === 'phrase' ? await deriveAccount(bytes, old.index) : fingerprint,
            };
            assertUnique(index, account.address, secretId);
            accounts.push(account);
          }
          const record = await lockRecord();
          return await freshProof(record, { kind: 'pin', pin }, async (opened) => {
            const id = randomId();
            const secret: StoredSecret = {
              id,
              kind,
              fingerprint,
              nextIndex:
                kind === 'phrase'
                  ? Math.max(
                      secretIn(index, secretId).nextIndex,
                      ...accounts.map((account) => account.index + 1)
                    )
                  : 1,
              ...(kind === 'phrase'
                ? { words: (bytes.length === 16 ? 12 : 24) as 12 | 24 }
                : {}),
              createdAt: options.clock(),
            };
            const replaced = accounts.map((account) => ({
              ...account,
              secretId: id,
            }));
            const first = replaced[0];
            if (!first) throw new VaultError('ACCOUNT_MISSING');
            const next: VaultIndex = {
              ...index,
              secrets: index.secrets.map((entry) => (entry.id === secretId ? secret : entry)),
              accounts: index.accounts.flatMap((account) =>
                account.secretId !== secretId
                  ? [account]
                  : replaced.filter((entry) => entry.id === account.id)
              ),
              activeId: first.id,
            };
            const item = await opened.seal(bytes, kind, id);
            await store.write([
              [secretItemKey(id), item],
              [VAULT_INDEX_KEY, next],
              [secretItemKey(secretId)],
            ]);
            session.unlock(new VaultHolding(record.id, opened));
            return view(next, first);
          });
        } finally {
          bytes.fill(0);
        }
      });
    },
    resetWithSecret(
      input: { phrase: string } | { privateKey: string },
      pin: string,
      confirmedLoss: boolean
    ): Promise<VaultAccountView> {
      return run(async () => {
        if (!confirmedLoss) throw new VaultError('REPLACEMENT_CONFIRMATION_REQUIRED');
        const { bytes, kind } = inputBytes(input);
        try {
          const address =
            kind === 'phrase'
              ? await deriveAccount(bytes)
              : await importAccount(new Uint8Array(bytes));
          const device = await getOrCreateDeviceKey(store, crypto);
          const record: StoredLock = {
            id: randomId(),
            lock: await createLock(pin, device),
            pinLength: pin.length,
          };
          const opened = await openLock(record.lock, pin, device);
          const secret: StoredSecret = {
            id: randomId(),
            kind,
            fingerprint: address,
            nextIndex: 1,
            ...(kind === 'phrase' ? { words: (bytes.length === 16 ? 12 : 24) as 12 | 24 } : {}),
            createdAt: options.clock(),
          };
          const account: StoredAccount = {
            id: randomId(),
            secretId: secret.id,
            index: 0,
            address,
            name: kind === 'phrase' ? 'Account 1' : 'Imported key 1',
            hidden: false,
            createdAt: options.clock(),
          };
          const next: VaultIndex = {
            version: 2,
            lockId: record.id,
            secrets: [secret],
            accounts: [account],
            activeId: account.id,
            createdCount: 1,
          };
          const old = await store.get<VaultIndex>(VAULT_INDEX_KEY);
          const embedded = await store.get<{ keys: readonly string[] }>('embedded-lock');
          const entries: StoreEntry[] = (old?.secrets ?? []).map((entry) => [
            secretItemKey(entry.id),
          ]);
          entries.push(
            ...(embedded?.keys ?? []).map((key): StoreEntry => [sessionKey(key)]),
            ['embedded-lock'],
            [WALLET],
            [secretItemKey(secret.id), await opened.seal(bytes, kind, secret.id)],
            [DEVICE_LOCK, record],
            [VAULT_INDEX_KEY, next],
            ['pin-attempts', { failures: 0, lastFailure: 0 } satisfies PinAttempts]
          );
          await store.write(entries);
          migrationFailure = undefined;
          session.lock();
          session.unlock(new VaultHolding(record.id, opened));
          return view(next, account);
        } finally {
          bytes.fill(0);
        }
      });
    },
    restore(
      phrase: string,
      pin: string,
      _replace = false,
      _confirmedLoss = false
    ): Promise<void> {
      return run(async () => {
        await install(phraseToEntropy(phrase), 'phrase', pin);
      });
    },
    importKey(
      key: string,
      pin: string,
      _replace = false,
      _confirmedLoss = false
    ): Promise<void> {
      return run(async () => {
        const index = await readIndex(true);
        if (index) unlocked(index);
        await install(keyBytes(key), 'single-key', pin);
      });
    },
    unlockPin(pin: string): Promise<void> {
      return run(async () => {
        await requiredIndex();
        const record = await lockRecord();
        await freshProof(record, { kind: 'pin', pin }, async (opened) => {
          session.unlock(new VaultHolding(record.id, opened));
        });
      });
    },
    unlockPasskey(): Promise<void> {
      return run(async () => {
        await requiredIndex();
        const record = await lockRecord();
        await freshProof(record, { kind: 'passkey' }, async (opened) => {
          session.unlock(new VaultHolding(record.id, opened));
        });
      });
    },
    lock(): void {
      session.lock();
    },
    withKey,
    provider(accountId?: string, providerOptions?: ProviderOptions) {
      return run(async () => {
        const index = await requiredIndex();
        const account = accountIn(index, accountId ?? index.activeId ?? '');
        return createLocalProvider({
          address: account.address,
          chainId: options.chainId,
          read: options.read,
          confirm: options.confirm,
          fee: options.fee,
          ...providerOptions,
          withKey: (operation) => run(() => useKey(account.id, operation, index.lockId)),
        });
      });
    },
    changePin(proof: VaultProof, nextPin: string): Promise<void> {
      return run(async () => {
        const record = await lockRecord();
        await freshProof(record, proof, async (_opened, device, slotKey) => {
          const lock =
            proof.kind === 'pin'
              ? await changePin(record.lock, proof.pin, nextPin, device)
              : await changePinWithKey(
                  record.lock,
                  record.passkey!.id,
                  slotKey!,
                  device,
                  nextPin
                );
          await saveLock({ ...record, lock, pinLength: nextPin.length });
          if (!options.keepSession) session.lock();
        });
      });
    },
    addExternalSecret(proof: VaultProof, secret: Uint8Array): Promise<void> {
      const key = externalSecret(secret);
      return run(async () => {
        try {
          const record = await lockRecord();
          await freshProof(record, proof, async (_opened, device, slotKey) => {
            const lock = await sealExternalSlot(
              crypto,
              record.lock,
              device,
              proof.kind === 'pin'
                ? { pin: proof.pin }
                : { id: record.passkey!.id, key: slotKey! },
              key
            );
            await saveLock({ ...record, lock });
          });
        } finally {
          key.fill(0);
        }
      }).finally(() => key.fill(0));
    },
    removeExternalSecret(proof: VaultProof): Promise<void> {
      return run(async () => {
        const record = await lockRecord();
        await freshProof(record, proof, async () => {
          await saveLock({
            ...record,
            lock: removeKeySlot(record.lock, EXTERNAL_SLOT_ID),
          });
        });
      });
    },
    unlockExternalSecret(secret: Uint8Array): Promise<void> {
      const key = externalSecret(secret);
      return run(async () => {
        try {
          const record = await lockRecord();
          const opened = await openExternalSlot(crypto, record.lock, await deviceKey(), key);
          await resetPinAttempts(store);
          session.unlock(new VaultHolding(record.id, opened));
        } finally {
          key.fill(0);
        }
      }).finally(() => key.fill(0));
    },
    addPasskey(proof: VaultProof): Promise<void> {
      return run(async () => {
        const record = await lockRecord();
        await freshProof(record, proof, async (_opened, device, slotKey) => {
          const result = await options.passkey.enrolPasskey(
            options.browser,
            options.enrollment
          );
          if (!result.ok) throw new VaultError(result.code);
          const { key, ...slot } = result.value;
          try {
            const id = hexlify(crypto.getRandomValues(new Uint8Array(16)));
            let lock =
              proof.kind === 'pin'
                ? await addKeySlot(record.lock, proof.pin, device, id, key)
                : await addKeySlotWithKey(
                    record.lock,
                    record.passkey!.id,
                    slotKey!,
                    device,
                    id,
                    key
                  );
            if (record.passkey) lock = removeKeySlot(lock, record.passkey.id);
            await saveLock({ ...record, lock, passkey: { id, slot } });
            if (!options.keepSession) session.lock();
          } finally {
            key.fill(0);
          }
        });
      });
    },
    removePasskey(proof: VaultProof): Promise<void> {
      return run(async () => {
        const record = await lockRecord();
        await freshProof(record, proof, async () => {
          if (!record.passkey) throw new VaultError('PASSKEY_MISSING');
          const lock = removeKeySlot(record.lock, record.passkey.id);
          const { passkey: _passkey, ...rest } = record;
          await saveLock({ ...rest, lock });
          if (!options.keepSession) session.lock();
        });
      });
    },
    showPhrase<T>(
      proof: VaultProof,
      operation: (phrase: string) => T | Promise<T>
    ): Promise<T> {
      return run(async () => {
        const index = await requiredIndex();
        const account = accountIn(index, index.activeId ?? '');
        if (secretIn(index, account.secretId).kind !== 'phrase')
          throw new VaultError('PHRASE_UNAVAILABLE');
        return reveal(account.secretId, proof, (_kind, value) => operation(value));
      });
    },
    showKey<T>(proof: VaultProof, operation: (key: string) => T | Promise<T>): Promise<T> {
      return run(async () => {
        const index = await requiredIndex();
        const account = accountIn(index, index.activeId ?? '');
        if (secretIn(index, account.secretId).kind !== 'single-key')
          throw new VaultError('KEY_UNAVAILABLE');
        return reveal(account.secretId, proof, (_kind, value) => operation(value));
      });
    },
    remove(proof: VaultProof): Promise<void> {
      return run(async () => {
        const index = await requiredIndex(true);
        await freshProof(await lockRecord(), proof, async () => {
          await removeAccounts(index, index.accounts);
        });
      });
    },
  };
}
