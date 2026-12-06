import { browserCrypto } from './ports.js';
export type StoreEntry = readonly [key: string, value: unknown] | readonly [key: string];

export interface WalletStore {
  get<T>(key: string): Promise<T | undefined>;
  put<T>(key: string, value: T): Promise<void>;
  delete(key: string): Promise<void>;
  write(entries: readonly StoreEntry[]): Promise<void>;
  compareAndWrite?(
    key: string,
    expected: string | undefined,
    entries: readonly StoreEntry[]
  ): Promise<boolean>;
}

export function createMemoryStore(): WalletStore {
  const values = new Map<string, unknown>();
  return {
    async get<T>(key: string) {
      return structuredClone(values.get(key)) as T | undefined;
    },
    async put(key, value) {
      await this.write([[key, value]]);
    },
    async delete(key) {
      values.delete(key);
    },
    async write(entries) {
      try {
        const copies = entries.map((entry) => structuredClone(entry));
        for (const entry of copies) {
          if (entry.length === 1) values.delete(entry[0]);
          else values.set(entry[0], entry[1]);
        }
      } catch {
        throw new Error('STORE_FAILED');
      }
    },
    async compareAndWrite(key, expected, entries) {
      if (values.get(key) !== expected) return false;
      await this.write(entries);
      return true;
    },
  };
}

export async function createBrowserStore(factory: IDBFactory): Promise<WalletStore> {
  const database = await new Promise<IDBDatabase>((resolve, reject) => {
    let failed = false;
    function fail(code: 'STORE_FAILED' | 'STORE_BLOCKED') {
      failed = true;
      reject(new Error(code));
    }
    function open(version?: number) {
      try {
        const request =
          version === undefined
            ? factory.open('paxeer-wallet-v2')
            : factory.open('paxeer-wallet-v2', version);
        request.onupgradeneeded = () => {
          if (!request.result.objectStoreNames?.contains('entries'))
            request.result.createObjectStore('entries');
        };
        request.onsuccess = () => {
          const database = request.result;
          if (failed) {
            database.close();
            return;
          }
          try {
            if (database.objectStoreNames) {
              if (!database.objectStoreNames.contains('entries')) {
                const nextVersion = database.version + 1;
                database.close();
                open(nextVersion);
                return;
              }
            } else {
              // Verify entries through transactions when an injected port omits schema metadata.
              database.transaction('entries', 'readonly').objectStore('entries');
            }
            resolve(database);
          } catch {
            database.close();
            fail('STORE_FAILED');
          }
        };
        request.onerror = () => fail('STORE_FAILED');
        request.onblocked = () => fail('STORE_BLOCKED');
      } catch {
        fail('STORE_FAILED');
      }
    }
    open();
  });
  database.onversionchange = () => database.close();

  function transact<T>(
    mode: IDBTransactionMode,
    action: (store: IDBObjectStore) => IDBRequest<T> | void
  ): Promise<T | undefined> {
    return new Promise((resolve, reject) => {
      let transaction: IDBTransaction | undefined;
      try {
        transaction = database.transaction('entries', mode);
        let value: T | undefined;
        transaction.oncomplete = () => resolve(value);
        transaction.onabort = () => reject(new Error('STORE_FAILED'));
        transaction.onerror = () => reject(new Error('STORE_FAILED'));
        const request = action(transaction.objectStore('entries'));
        if (request)
          request.onsuccess = () => {
            value = request.result;
          };
      } catch {
        transaction?.abort();
        reject(new Error('STORE_FAILED'));
      }
    });
  }

  return {
    async get<T>(key: string) {
      return transact<T>('readonly', (store) => store.get(key));
    },
    async put(key, value) {
      await transact('readwrite', (store) => {
        store.put(value, key);
      });
    },
    async delete(key) {
      await transact('readwrite', (store) => {
        store.delete(key);
      });
    },
    async write(entries) {
      await transact('readwrite', (store) => {
        for (const entry of entries) {
          if (entry.length === 1) store.delete(entry[0]);
          else store.put(entry[1], entry[0]);
        }
      });
    },
    async compareAndWrite(key, expected, entries) {
      return new Promise<boolean>((resolve, reject) => {
        const transaction = database.transaction('entries', 'readwrite');
        const objectStore = transaction.objectStore('entries');
        let matched = false;
        transaction.oncomplete = () => resolve(matched);
        transaction.onerror = transaction.onabort = () => reject(new Error('STORE_FAILED'));
        const request = objectStore.get(key);
        request.onsuccess = () => {
          if (request.result !== expected) return;
          try {
            for (const entry of entries) {
              if (entry.length === 1) objectStore.delete(entry[0]);
              else objectStore.put(entry[1], entry[0]);
            }
            matched = true;
          } catch {
            transaction.abort();
          }
        };
      });
    },
  };
}

const deviceKeys = new WeakMap<WalletStore, Promise<CryptoKey>>();

export async function readDeviceKey(store: WalletStore): Promise<CryptoKey | undefined> {
  const key = await store.get<CryptoKey>('device-key');
  if (
    key !== undefined &&
    (key.type !== 'secret' ||
      key.extractable ||
      key.algorithm.name !== 'AES-GCM' ||
      (key.algorithm as AesKeyAlgorithm).length !== 256 ||
      !key.usages.includes('encrypt') ||
      !key.usages.includes('decrypt'))
  )
    throw new Error('DEVICE_KEY_INVALID');
  return key;
}

// The non-exportable key lives in the browser profile; copied records alone cannot be opened by guessing the PIN.
export function getOrCreateDeviceKey(
  store: WalletStore,
  crypto: Crypto = browserCrypto()
): Promise<CryptoKey> {
  const pending = deviceKeys.get(store);
  if (pending) return pending;
  const operation = (async () => {
    try {
      const existing = await readDeviceKey(store);
      if (existing) return existing;
      const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, [
        'encrypt',
        'decrypt',
      ]);
      await store.put('device-key', key);
      return key;
    } catch {
      throw new Error('DEVICE_KEY_FAILED');
    }
  })();
  deviceKeys.set(store, operation);
  void operation.finally(() => deviceKeys.delete(store)).catch(() => {});
  return operation;
}
