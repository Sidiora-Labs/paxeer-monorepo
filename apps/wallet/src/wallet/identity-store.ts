import type { WalletStore } from '@/lib/wallet/v2/store';
import type { createVault, VaultProof } from '@/lib/wallet/v2/vault';
import type { ItemRecord } from '@/lib/wallet/v2/seal';

export interface IdentityStorage {
  getItem(key: string): string | null | Promise<string | null>;
  setItem(key: string, value: string): void | Promise<void>;
  removeItem(key: string): void | Promise<void>;
}

export interface EmbeddedLockState {
  readonly address: string;
  readonly keys: readonly string[];
}

export const EMBEDDED_LOCK_KEY = 'embedded-lock';

type SessionVault = Pick<
  ReturnType<typeof createVault>,
  | 'ensureSessionLock'
  | 'unlockSession'
  | 'withSessionProof'
  | 'sealSession'
  | 'openSession'
  | 'deleteSession'
  | 'releaseSessionLock'
>;

export interface IdentityStorageOptions {
  readonly store: WalletStore;
  readonly vault: SessionVault;
}

const operations = new WeakMap<WalletStore, Promise<unknown>>();

export function createIdentityStorage(
  clear: IdentityStorage,
  { store, vault }: IdentityStorageOptions
) {
  const knownKeys = new Set<string>();
  function run<T>(operation: () => Promise<T>): Promise<T> {
    const previous = operations.get(store) ?? Promise.resolve();
    const pending = previous.catch(() => {}).then(operation);
    operations.set(store, pending);
    void pending
      .finally(() => {
        if (operations.get(store) === pending) operations.delete(store);
      })
      .catch(() => {});
    return pending;
  }
  const state = () => store.get<EmbeddedLockState>(EMBEDDED_LOCK_KEY);

  async function forget(removeClear = true): Promise<void> {
    const record = await state();
    if (!record) return;
    for (const key of record.keys) {
      await vault.deleteSession(key);
      if (removeClear) await clear.removeItem(key);
    }
    await store.delete(EMBEDDED_LOCK_KEY);
    await vault.releaseSessionLock();
  }

  return {
    state,
    getItem(key: string): Promise<string | null> {
      return run(async () => {
        knownKeys.add(key);
        return (await state()) ? vault.openSession(key) : clear.getItem(key);
      });
    },
    setItem(key: string, value: string): Promise<void> {
      return run(async () => {
        knownKeys.add(key);
        const record = await state();
        if (!record) return clear.setItem(key, value);
        await vault.sealSession(key, value);
        if (!record.keys.includes(key)) {
          await store.put(EMBEDDED_LOCK_KEY, { ...record, keys: [...record.keys, key] });
        }
      });
    },
    removeItem(key: string): Promise<void> {
      return run(async () => {
        knownKeys.add(key);
        if (await state()) await vault.deleteSession(key);
        else await clear.removeItem(key);
      });
    },
    enableLock(pin: string, key: string, address: string): Promise<void> {
      return run(async () => {
        if (await state()) throw new Error('EMBEDDED_LOCK_EXISTS');
        knownKeys.add(key);
        knownKeys.add(`${key}-code-verifier`);
        knownKeys.add(`${key}-user`);
        const values = new Map<string, string>();
        for (const candidate of knownKeys) {
          const value = await clear.getItem(candidate);
          if (value !== null) values.set(candidate, value);
        }
        if (!values.has(key)) throw new Error('IDENTITY_SESSION_MISSING');
        await vault.ensureSessionLock(pin);
        for (const [candidate, value] of values) {
          await vault.sealSession(candidate, value);
          if ((await vault.openSession(candidate)) !== value)
            throw new Error('IDENTITY_SESSION_NOT_SEALED');
        }
        try {
          for (const candidate of values.keys()) await clear.removeItem(candidate);
          await store.put<EmbeddedLockState>(EMBEDDED_LOCK_KEY, { address, keys: [...knownKeys] });
        } catch (error) {
          for (const [candidate, value] of values) await clear.setItem(candidate, value);
          throw error;
        }
      });
    },
    disableLock(proof: VaultProof): Promise<void> {
      return run(async () => {
        const record = await state();
        if (!record) throw new Error('EMBEDDED_LOCK_MISSING');
        await vault.withSessionProof(proof, async (opened) => {
          const values = new Map<string, string>();
          for (const key of record.keys) {
            const item = await store.get<ItemRecord>(`vault-session:${key}`);
            if (item)
              values.set(
                key,
                await opened.withItem(item, 'session', key, (bytes) =>
                  new TextDecoder().decode(bytes)
                )
              );
          }
          for (const [key, value] of values) await clear.setItem(key, value);
        });
        await forget(false);
      });
    },
    forget: () => run(() => forget()),
    unlock: (proof: VaultProof) => vault.unlockSession(proof),
  };
}
