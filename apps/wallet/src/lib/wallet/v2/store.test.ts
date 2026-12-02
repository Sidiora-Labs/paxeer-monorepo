import { expect, test } from 'vitest';
import {
  createBrowserStore,
  createMemoryStore,
  getOrCreateDeviceKey,
  readDeviceKey,
  type WalletStore,
} from './store';

function browserFactoryDouble() {
  const entries = new Map<string, unknown>();
  const opened: Array<readonly [string, number | undefined]> = [];
  const objectStores: string[] = [];
  const transactions: Array<readonly [string, IDBTransactionMode]> = [];
  let created = false;

  function request<T>(result: T) {
    return { result, onsuccess: null as (() => void) | null, onerror: null as (() => void) | null };
  }

  const database = {
    onversionchange: null,
    close() {},
    createObjectStore(name: string) {
      objectStores.push(name);
    },
    transaction(name: string, mode: IDBTransactionMode) {
      expect(name).toBe('entries');
      transactions.push([name, mode]);
      const pending = new Map(entries);
      let aborted = false;
      const transaction = {
        oncomplete: null as (() => void) | null,
        onabort: null as (() => void) | null,
        onerror: null as (() => void) | null,
        abort() {
          aborted = true;
          queueMicrotask(() => transaction.onabort?.());
        },
        objectStore(storeName: string) {
          expect(storeName).toBe('entries');
          return {
            get(key: string) {
              const read = request(structuredClone(pending.get(key)));
              queueMicrotask(() => {
                if (!aborted) read.onsuccess?.();
              });
              return read;
            },
            put(value: unknown, key: string) {
              expect(mode).toBe('readwrite');
              pending.set(key, structuredClone(value));
              return request(key);
            },
            delete(key: string) {
              expect(mode).toBe('readwrite');
              pending.delete(key);
              return request(undefined);
            },
          };
        },
      };
      queueMicrotask(() =>
        queueMicrotask(() => {
          if (aborted) return;
          if (mode === 'readwrite') {
            entries.clear();
            for (const [key, value] of pending) entries.set(key, value);
          }
          transaction.oncomplete?.();
        })
      );
      return transaction;
    },
  };
  const factory = {
    open(name: string, version?: number) {
      opened.push([name, version]);
      const opening = {
        ...request(database),
        onupgradeneeded: null as (() => void) | null,
        onblocked: null as (() => void) | null,
      };
      queueMicrotask(() => {
        if (!created) {
          created = true;
          opening.onupgradeneeded?.();
        }
        opening.onsuccess?.();
      });
      return opening;
    },
  };
  return { factory: factory as unknown as IDBFactory, entries, opened, objectStores, transactions };
}

async function device_key_cannot_be_exported_and_is_kept_as_a_key_object() {
  const browser = browserFactoryDouble();
  for (const store of [createMemoryStore(), await createBrowserStore(browser.factory)]) {
    const [key, same] = await Promise.all([
      getOrCreateDeviceKey(store),
      getOrCreateDeviceKey(store),
    ]);
    expect(key).toBe(same);
    expect(key).toBeInstanceOf(CryptoKey);
    expect(key.extractable).toBe(false);
    expect(key.algorithm).toEqual({ name: 'AES-GCM', length: 256 });
    expect(key.usages).toEqual(['encrypt', 'decrypt']);
    await expect(crypto.subtle.exportKey('raw', key)).rejects.toThrow();
    const kept = await store.get<CryptoKey>('device-key');
    expect(kept).toBeInstanceOf(CryptoKey);
    expect(kept!.extractable).toBe(false);
    const nonce = crypto.getRandomValues(new Uint8Array(12));
    const bytes = new Uint8Array([1, 2, 3]);
    const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key, bytes);
    const recovered = await getOrCreateDeviceKey(store);
    expect(
      new Uint8Array(
        await crypto.subtle.decrypt({ name: 'AES-GCM', iv: nonce }, recovered, ciphertext)
      )
    ).toEqual(bytes);
  }
  const restarted = await createBrowserStore(browser.factory);
  const key = await getOrCreateDeviceKey(restarted);
  expect(key).toBeInstanceOf(CryptoKey);
  expect(browser.entries.get('device-key')).toBeInstanceOf(CryptoKey);
  expect([...browser.entries.keys()]).toEqual(['device-key']);
}

async function store_in_memory_and_store_of_the_browser_follow_one_interface() {
  const browser = browserFactoryDouble();
  const stores: WalletStore[] = [createMemoryStore(), await createBrowserStore(browser.factory)];
  async function steps(store: WalletStore) {
    expect(await store.get('missing')).toBeUndefined();
    const original = { version: 1, bytes: new Uint8Array([1, 2, 3]) };
    await store.put('lock', original);
    original.bytes.fill(0);
    const read = await store.get<typeof original>('lock');
    expect(read).toEqual({ version: 1, bytes: new Uint8Array([1, 2, 3]) });
    read!.bytes.fill(9);
    expect((await store.get<typeof original>('lock'))!.bytes).toEqual(new Uint8Array([1, 2, 3]));
    const before = browser.transactions.length;
    await store.write([
      ['item', new Uint8Array([4, 5])],
      ['attempts', { failures: 5, lastFailure: 1000 }],
    ]);
    if (store === stores[1])
      expect(browser.transactions.slice(before)).toEqual([['entries', 'readwrite']]);
    expect(await store.get('item')).toEqual(new Uint8Array([4, 5]));
    expect(await store.get('attempts')).toEqual({ failures: 5, lastFailure: 1000 });
    await expect(
      store.write([
        ['item', new Uint8Array([8])],
        ['invalid', () => {}],
      ])
    ).rejects.toThrow('STORE_FAILED');
    expect(await store.get('item')).toEqual(new Uint8Array([4, 5]));
    expect(await store.get('invalid')).toBeUndefined();
    await store.put('lock', 'replacement');
    expect(await store.get('lock')).toBe('replacement');
    await store.delete('lock');
    await store.delete('missing');
    expect(await store.get('lock')).toBeUndefined();
    expect(await store.get('item')).toEqual(new Uint8Array([4, 5]));
  }
  for (const store of stores) await steps(store);
  const reopened = await createBrowserStore(browser.factory);
  expect(await reopened.get('item')).toEqual(new Uint8Array([4, 5]));
  expect(await reopened.get('attempts')).toEqual({ failures: 5, lastFailure: 1000 });
  expect(browser.opened).toEqual([
    ['paxeer-wallet-v2', 1],
    ['paxeer-wallet-v2', 1],
  ]);
  expect(browser.objectStores).toEqual(['entries']);
  expect([...browser.entries.keys()].sort()).toEqual(['attempts', 'item']);
}

test(
  device_key_cannot_be_exported_and_is_kept_as_a_key_object.name,
  device_key_cannot_be_exported_and_is_kept_as_a_key_object
);
test(
  store_in_memory_and_store_of_the_browser_follow_one_interface.name,
  store_in_memory_and_store_of_the_browser_follow_one_interface
);

async function store_deletes_secrets_and_updates_the_index_in_one_batch() {
  const browser = browserFactoryDouble();
  for (const store of [createMemoryStore(), await createBrowserStore(browser.factory)]) {
    await store.write([
      ['secret', new Uint8Array([1, 2, 3])],
      ['index', { accounts: ['one'] }],
    ]);
    await expect(store.write([['secret'], ['index', () => {}]])).rejects.toThrow('STORE_FAILED');
    expect(await store.get('secret')).toEqual(new Uint8Array([1, 2, 3]));
    expect(await store.get('index')).toEqual({ accounts: ['one'] });
    const before = browser.transactions.length;
    await store.write([['secret'], ['index', { accounts: [] }]]);
    expect(await store.get('secret')).toBeUndefined();
    expect(await store.get('index')).toEqual({ accounts: [] });
    if (store !== undefined && browser.transactions.length > before) {
      expect(
        browser.transactions.slice(before).filter((entry) => entry[1] === 'readwrite')
      ).toEqual([['entries', 'readwrite']]);
    }
  }
}

test(
  store_deletes_secrets_and_updates_the_index_in_one_batch.name,
  store_deletes_secrets_and_updates_the_index_in_one_batch
);

async function reading_the_device_key_never_creates_or_replaces_it() {
  const store = createMemoryStore();
  expect(await readDeviceKey(store)).toBeUndefined();
  expect(await store.get('device-key')).toBeUndefined();
  const key = await getOrCreateDeviceKey(store);
  const recovered = await readDeviceKey(store);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const bytes = new Uint8Array([1, 2, 3]);
  const encrypted = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, bytes);
  expect(
    new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, recovered!, encrypted))
  ).toEqual(bytes);
  for (const [length, extractable, usages] of [
    [128, false, ['encrypt', 'decrypt']],
    [256, true, ['encrypt', 'decrypt']],
    [256, false, ['encrypt']],
  ] as const) {
    const invalid = await crypto.subtle.generateKey({ name: 'AES-GCM', length }, extractable, [
      ...usages,
    ]);
    await store.put('device-key', invalid);
    await expect(readDeviceKey(store)).rejects.toThrow('DEVICE_KEY_INVALID');
    await expect(getOrCreateDeviceKey(store)).rejects.toThrow('DEVICE_KEY_FAILED');
    expect((await store.get<CryptoKey>('device-key'))?.algorithm).toEqual(invalid.algorithm);
  }
}

test(
  reading_the_device_key_never_creates_or_replaces_it.name,
  reading_the_device_key_never_creates_or_replaces_it
);
