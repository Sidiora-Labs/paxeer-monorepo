import { getBytes, hexlify } from 'ethers';
import {
  deriveAccount,
  importAccount,
  withDerivedKey,
  withImportedKey,
  type KeyOperation,
} from './account';
import type {
  PasskeyBrowser,
  PasskeyEnrollmentOptions,
  PasskeyErrorCode,
  PasskeySlot,
} from './passkey';
import { entropyToPhrase, generatePhrase, phraseToEntropy } from './phrase';
import { attemptPin, pinWaitSeconds, type PinAttempts } from './pin';
import { createLocalProvider, type LocalProviderOptions } from './provider';
import {
  addKeySlot,
  addKeySlotWithKey,
  changePin,
  changePinWithKey,
  createLock,
  openLock,
  openLockWithKey,
  removeKeySlot,
  type ItemRecord,
  type LockRecord,
  type OpenedLock,
} from './seal';
import { SessionError, type WalletSession } from './session';
import { getOrCreateDeviceKey, type WalletStore } from './store';

export type WalletKind = 'phrase' | 'single-key';
export type VaultProof =
  { readonly kind: 'pin'; readonly pin: string } | { readonly kind: 'passkey' };
export type VaultErrorCode =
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
  constructor(readonly code: VaultErrorCode) {
    super(code);
  }
}

interface StoredLock {
  readonly id: string;
  readonly lock: LockRecord;
  readonly passkey?: { readonly id: string; readonly slot: PasskeySlot };
}

interface StoredWallet extends StoredLock {
  readonly address: string;
  readonly kind: WalletKind;
  readonly item: ItemRecord;
}

export interface VaultState {
  readonly hasWallet: boolean;
  readonly address: string | undefined;
  readonly kind: WalletKind | undefined;
  readonly hasPasskey: boolean;
  readonly locked: boolean;
  readonly waitSeconds: number;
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
  readonly store: WalletStore;
  readonly session: Pick<WalletSession<VaultHolding, unknown>, 'state' | 'unlock' | 'use' | 'lock'>;
  readonly passkey: Pick<typeof import('./passkey'), 'enrolPasskey' | 'unlockPasskey'>;
  readonly browser: PasskeyBrowser;
  readonly enrollment: PasskeyEnrollmentOptions;
  readonly read: LocalProviderOptions['read'];
  readonly confirm: NonNullable<LocalProviderOptions['confirm']>;
  readonly fee: LocalProviderOptions['fee'];
  readonly chainId: LocalProviderOptions['chainId'];
  readonly clock: () => number;
}

const WALLET = 'vault-wallet';
const DEVICE_LOCK = 'vault-device-lock';
const sessionKey = (key: string) => `vault-session:${key}`;
const operations = new WeakMap<WalletStore, Promise<unknown>>();

export function createVault(options: VaultOptions) {
  const { store, session } = options;

  function run<T>(operation: () => Promise<T>): Promise<T> {
    const previous = operations.get(store) ?? Promise.resolve();
    const pending = previous
      .catch(() => {})
      .then(operation)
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

  async function wallet(): Promise<StoredWallet> {
    const record = await store.get<StoredWallet>(WALLET);
    if (!record) throw new VaultError('WALLET_MISSING');
    const shared = await store.get<StoredLock>(DEVICE_LOCK);
    return shared ? { ...record, ...shared } : record;
  }

  async function lockRecord(): Promise<StoredLock> {
    const shared = await store.get<StoredLock>(DEVICE_LOCK);
    if (shared) return shared;
    return wallet();
  }

  async function saveLock(input: StoredLock): Promise<void> {
    const record: StoredLock = {
      id: input.id,
      lock: input.lock,
      ...(input.passkey ? { passkey: input.passkey } : {}),
    };
    const local = await store.get<StoredWallet>(WALLET);
    const entries = [];
    if (local) {
      const { passkey: _passkey, ...rest } = local;
      entries.push([WALLET, { ...rest, ...record }] as const);
    }
    if (await store.get(DEVICE_LOCK)) entries.push([DEVICE_LOCK, record] as const);
    await store.write(entries);
  }

  async function deviceKey(): Promise<CryptoKey> {
    const key = await store.get<CryptoKey>('device-key');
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
      const opened = await openLockWithKey(record.lock, record.passkey.id, result.value, device);
      return await operation(opened, device, result.value);
    } finally {
      result.value.fill(0);
    }
  }

  async function install(
    bytes: Uint8Array,
    kind: WalletKind,
    pin: string,
    replace = false,
    confirmedLoss = false
  ): Promise<void> {
    try {
      const existing = await store.get<StoredWallet>(WALLET);
      if (existing && !replace) throw new VaultError('WALLET_EXISTS');
      const address =
        kind === 'phrase' ? await deriveAccount(bytes) : await importAccount(new Uint8Array(bytes));
      if (existing && existing.address !== address && !confirmedLoss) {
        throw new VaultError('REPLACEMENT_CONFIRMATION_REQUIRED');
      }
      const device = await getOrCreateDeviceKey(store);
      const shared = await store.get<StoredLock>(DEVICE_LOCK);
      const lock = shared?.lock ?? (await createLock(pin, device));
      const opened = shared
        ? await freshProof(shared, { kind: 'pin', pin }, async (value) => value)
        : await openLock(lock, pin, device);
      const item = await opened.seal(bytes, kind, address);
      const id = shared?.id ?? hexlify(crypto.getRandomValues(new Uint8Array(16)));
      await store.write([
        [WALLET, { ...shared, id, address, kind, lock, item } satisfies StoredWallet],
        ['pin-attempts', { failures: 0, lastFailure: 0 } satisfies PinAttempts],
      ]);
      session.lock();
      session.unlock(new VaultHolding(id, opened));
    } finally {
      bytes.fill(0);
    }
  }

  async function create(words?: 12 | 24): Promise<string>;
  async function create(phrase: string, pin: string): Promise<void>;
  async function create(input: 12 | 24 | string = 12, pin?: string): Promise<string | void> {
    return run(async () => {
      if (await store.get(WALLET)) throw new VaultError('WALLET_EXISTS');
      if (typeof input !== 'string') return generatePhrase(input);
      if (pin === undefined) throw new VaultError('PROOF_REQUIRED');
      await install(phraseToEntropy(input), 'phrase', pin);
    });
  }

  async function useKey<T>(operation: KeyOperation<T>, expectedId?: string): Promise<T> {
    const record = await wallet();
    if (expectedId !== undefined && record.id !== expectedId)
      throw new VaultError('SESSION_LOCKED');
    return session.use((holding) => {
      if (holding.id !== record.id) throw new VaultError('SESSION_LOCKED');
      return holding.use((opened) =>
        opened.withItem(record.item, record.kind, record.address, (bytes) => {
          const use: KeyOperation<T> = (key) =>
            session.use((current) => {
              if (current !== holding) throw new VaultError('SESSION_LOCKED');
              return operation(key);
            });
          return record.kind === 'phrase'
            ? withDerivedKey(bytes, use)
            : withImportedKey(bytes, use);
        })
      );
    });
  }

  return {
    ensureSessionLock(pin: string): Promise<void> {
      return run(async () => {
        let record = await store.get<StoredLock>(DEVICE_LOCK);
        record ??= await store.get<StoredWallet>(WALLET);
        const device = await getOrCreateDeviceKey(store);
        if (!record) {
          record = {
            id: hexlify(crypto.getRandomValues(new Uint8Array(16))),
            lock: await createLock(pin, device),
          };
        }
        const opened = await freshProof(record, { kind: 'pin', pin }, async (value) => value);
        await store.put<StoredLock>(DEVICE_LOCK, {
          id: record.id,
          lock: record.lock,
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
        await store.delete(DEVICE_LOCK);
        if (!(await store.get(WALLET))) {
          await store.delete('pin-attempts');
          await store.delete('device-key');
        }
      });
    },
    state(): Promise<VaultState> {
      return run(async () => {
        const record = (await store.get(WALLET)) ? await wallet() : undefined;
        const attempts = await store.get<PinAttempts>('pin-attempts');
        const now = options.clock();
        if (
          !Number.isFinite(now) ||
          now < 0 ||
          (attempts &&
            (!Number.isSafeInteger(attempts.failures) ||
              attempts.failures < 0 ||
              !Number.isFinite(attempts.lastFailure) ||
              attempts.lastFailure < 0))
        )
          throw new VaultError('VAULT_REFUSED');
        const waitSeconds = attempts
          ? Math.max(
              0,
              Math.ceil(
                pinWaitSeconds(attempts.failures) - Math.max(0, now - attempts.lastFailure) / 1000
              )
            )
          : 0;
        const locked =
          session.state === 'locked' ||
          !record ||
          session.use((holding) => holding.id !== record.id);
        return {
          hasWallet: record !== undefined,
          address: record?.address,
          kind: record?.kind,
          hasPasskey: record?.passkey !== undefined,
          locked,
          waitSeconds,
        };
      });
    },
    create,
    restore(phrase: string, pin: string, replace = false, confirmedLoss = false): Promise<void> {
      return run(async () => {
        if (!replace && (await store.get(WALLET))) throw new VaultError('WALLET_EXISTS');
        await install(phraseToEntropy(phrase), 'phrase', pin, replace, confirmedLoss);
      });
    },
    importKey(key: string, pin: string, replace = false, confirmedLoss = false): Promise<void> {
      return run(async () => {
        if (!replace && (await store.get(WALLET))) throw new VaultError('WALLET_EXISTS');
        if (!/^(?:0x)?[0-9a-fA-F]{64}$/.test(key)) throw new VaultError('VAULT_REFUSED');
        const bytes = getBytes(key.startsWith('0x') ? key : `0x${key}`);
        await install(bytes, 'single-key', pin, replace, confirmedLoss);
      });
    },
    unlockPin(pin: string): Promise<void> {
      return run(async () => {
        const record = await wallet();
        await freshProof(record, { kind: 'pin', pin }, async (opened) => {
          session.unlock(new VaultHolding(record.id, opened));
        });
      });
    },
    unlockPasskey(): Promise<void> {
      return run(async () => {
        const record = await wallet();
        await freshProof(record, { kind: 'passkey' }, async (opened) => {
          session.unlock(new VaultHolding(record.id, opened));
        });
      });
    },
    lock(): void {
      session.lock();
    },
    withKey<T>(operation: KeyOperation<T>): Promise<T> {
      return run(() => useKey(operation));
    },
    provider() {
      return run(async () => {
        const record = await wallet();
        return createLocalProvider({
          address: record.address,
          chainId: options.chainId,
          read: options.read,
          confirm: options.confirm,
          fee: options.fee,
          withKey: (operation) => run(() => useKey(operation, record.id)),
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
              : await changePinWithKey(record.lock, record.passkey!.id, slotKey!, device, nextPin);
          await saveLock({ ...record, lock });
          session.lock();
        });
      });
    },
    addPasskey(proof: VaultProof): Promise<void> {
      return run(async () => {
        const record = await lockRecord();
        await freshProof(record, proof, async (_opened, device, slotKey) => {
          const result = await options.passkey.enrolPasskey(options.browser, options.enrollment);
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
            session.lock();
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
          session.lock();
        });
      });
    },
    showPhrase<T>(proof: VaultProof, view: (phrase: string) => T | Promise<T>): Promise<T> {
      return run(async () => {
        const record = await wallet();
        if (record.kind !== 'phrase') throw new VaultError('PHRASE_UNAVAILABLE');
        return freshProof(record, proof, (opened) =>
          opened.withItem(record.item, record.kind, record.address, (bytes) =>
            view(entropyToPhrase(bytes))
          )
        );
      });
    },
    showKey<T>(proof: VaultProof, view: (key: string) => T | Promise<T>): Promise<T> {
      return run(async () => {
        const record = await wallet();
        if (record.kind !== 'single-key') throw new VaultError('KEY_UNAVAILABLE');
        return freshProof(record, proof, (opened) =>
          opened.withItem(record.item, record.kind, record.address, (bytes) => view(hexlify(bytes)))
        );
      });
    },
    remove(proof: VaultProof): Promise<void> {
      return run(async () => {
        const record = await wallet();
        await freshProof(record, proof, async () => {
          session.lock();
          await store.delete(WALLET);
          if (!(await store.get(DEVICE_LOCK))) {
            await store.delete('pin-attempts');
            await store.delete('device-key');
          }
        });
      });
    },
  };
}
