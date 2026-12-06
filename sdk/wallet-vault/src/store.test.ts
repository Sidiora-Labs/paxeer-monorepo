import { expect, test } from 'vitest';
import {
  createBrowserStore,
  createMemoryStore,
  getOrCreateDeviceKey,
  readDeviceKey,
  type WalletStore,
} from './store.js';

function browserFactoryDouble(
  options: {
    version?: number;
    stores?: readonly string[];
    entries?: readonly (readonly [string, unknown])[];
    openResults?: readonly ('success' | 'blocked' | 'error' | 'throw')[];
    schemaMetadata?: boolean;
  } = {}
) {
  const entries = new Map<string, unknown>(structuredClone(options.entries ?? []));
  const storeNames = new Set(options.stores);
  const opened: Array<readonly [string, number | undefined]> = [];
  const objectStores: string[] = [];
  const transactions: Array<readonly [string, IDBTransactionMode]> = [];
  const upgrades: number[] = [];
  const blockedOpens: Array<() => void> = [];
  let version = options.version ?? 0;
  let closed = 0;

  function request<T>(result: T) {
    return {
      result,
      onsuccess: null as (() => void) | null,
      onerror: null as (() => void) | null,
    };
  }

  const database = {
    get version() {
      return version;
    },
    objectStoreNames:
      options.schemaMetadata === false
        ? undefined
        : { contains: (name: string) => storeNames.has(name) },
    onversionchange: null as (() => void) | null,
    close() {
      closed++;
    },
    createObjectStore(name: string) {
      expect(storeNames.has(name)).toBe(false);
      storeNames.add(name);
      objectStores.push(name);
    },
    transaction(name: string, mode: IDBTransactionMode) {
      expect(name).toBe('entries');
      expect(storeNames.has(name)).toBe(true);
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
    open(name: string, requestedVersion?: number) {
      opened.push([name, requestedVersion]);
      const result = options.openResults?.[opened.length - 1] ?? 'success';
      if (result === 'throw') throw new Error('Storage unavailable');
      const opening = {
        ...request(database),
        onupgradeneeded: null as (() => void) | null,
        onblocked: null as (() => void) | null,
      };
      function succeed() {
        const nextVersion = requestedVersion ?? (database.version || 1);
        if (nextVersion < database.version) return opening.onerror?.();
        if (nextVersion > database.version) {
          version = nextVersion;
          upgrades.push(nextVersion);
          opening.onupgradeneeded?.();
        }
        opening.onsuccess?.();
      }
      queueMicrotask(() => {
        if (result === 'blocked') {
          blockedOpens.push(succeed);
          return opening.onblocked?.();
        }
        if (result === 'error') return opening.onerror?.();
        succeed();
      });
      return opening;
    },
  };
  return {
    factory: factory as unknown as IDBFactory,
    entries,
    opened,
    objectStores,
    transactions,
    storeNames,
    upgrades,
    blockedOpens,
    database,
    get closed() {
      return closed;
    },
  };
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
  const stores: WalletStore[] = [
    createMemoryStore(),
    await createBrowserStore(browser.factory),
  ];
  async function steps(store: WalletStore) {
    expect(await store.get('missing')).toBeUndefined();
    const original = { version: 1, bytes: new Uint8Array([1, 2, 3]) };
    await store.put('lock', original);
    original.bytes.fill(0);
    const read = await store.get<typeof original>('lock');
    expect(read).toEqual({ version: 1, bytes: new Uint8Array([1, 2, 3]) });
    read!.bytes.fill(9);
    expect((await store.get<typeof original>('lock'))!.bytes).toEqual(
      new Uint8Array([1, 2, 3])
    );
    const before = browser.transactions.length;
    await store.write([
      ['item', new Uint8Array([4, 5])],
      ['attempts', { failures: 5, lastFailure: 1000 }],
    ]);
    if (store === stores[1])
      expect(browser.transactions.slice(before)).toEqual([['entries', 'readwrite']]);
    expect(await store.get('item')).toEqual(new Uint8Array([4, 5]));
    expect(await store.get('attempts')).toEqual({
      failures: 5,
      lastFailure: 1000,
    });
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
  expect(await reopened.get('attempts')).toEqual({
    failures: 5,
    lastFailure: 1000,
  });
  expect(browser.opened).toEqual([
    ['paxeer-wallet-v2', undefined],
    ['paxeer-wallet-v2', undefined],
  ]);
  expect(browser.objectStores).toEqual(['entries']);
  expect(browser.upgrades).toEqual([1]);
  expect(browser.database.version).toBe(1);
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
    await expect(store.write([['secret'], ['index', () => {}]])).rejects.toThrow(
      'STORE_FAILED'
    );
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

async function browser_store_preserves_version_two_wallet_records_and_other_stores() {
  const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, [
    'encrypt',
    'decrypt',
  ]);
  const nonce = crypto.getRandomValues(new Uint8Array(12));
  const plaintext = new Uint8Array([1, 2, 3]);
  const record = {
    version: 2,
    nonce,
    ciphertext: await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key, plaintext),
  };
  const browser = browserFactoryDouble({
    version: 2,
    stores: ['entries', 'evoswap-embedded-lock'],
    entries: [
      ['device-key', key],
      ['vault-wallet', record],
    ],
  });
  const store = await createBrowserStore(browser.factory);
  expect(browser.opened).toEqual([['paxeer-wallet-v2', undefined]]);
  expect(browser.upgrades).toEqual([]);
  expect(browser.objectStores).toEqual([]);
  expect(browser.database.version).toBe(2);
  expect(browser.closed).toBe(0);
  expect(await store.get('vault-wallet')).toEqual(record);
  const recovered = await readDeviceKey(store);
  expect(recovered).toBeInstanceOf(CryptoKey);
  expect(recovered!.extractable).toBe(false);
  expect(recovered!.algorithm).toEqual(key.algorithm);
  expect(recovered!.usages).toEqual(key.usages);
  expect(
    new Uint8Array(
      await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: nonce }, recovered!, record.ciphertext
      )
    )
  ).toEqual(plaintext);
  await store.put('saved-preference', { currency: 'USD' });
  expect(browser.entries.get('saved-preference')).toEqual({ currency: 'USD' });
  expect(await store.get('vault-wallet')).toEqual(record);
  expect(browser.transactions.every(([name]) => name === 'entries')).toBe(true);
  expect([...browser.storeNames]).toEqual(['entries', 'evoswap-embedded-lock']);
  expect(browser.database.version).toBe(2);
  browser.database.onversionchange?.();
  expect(browser.closed).toBe(1);
}

test(
  browser_store_preserves_version_two_wallet_records_and_other_stores.name,
  browser_store_preserves_version_two_wallet_records_and_other_stores
);

async function browser_store_adds_missing_entries_at_version_three_and_keeps_other_stores() {
  const browser = browserFactoryDouble({
    version: 2,
    stores: ['evoswap-embedded-lock'],
  });
  const store = await createBrowserStore(browser.factory);
  expect(browser.opened).toEqual([
    ['paxeer-wallet-v2', undefined],
    ['paxeer-wallet-v2', 3],
  ]);
  expect(browser.closed).toBe(1);
  expect(browser.upgrades).toEqual([3]);
  expect(browser.objectStores).toEqual(['entries']);
  expect(browser.database.version).toBe(3);
  expect([...browser.storeNames]).toEqual(['evoswap-embedded-lock', 'entries']);
  const record = { bytes: new Uint8Array([4, 5, 6]) };
  await store.put('vault-wallet', record);
  expect(await store.get('vault-wallet')).toEqual(record);
  expect(browser.entries.get('vault-wallet')).toEqual(record);
  const reopened = await createBrowserStore(browser.factory);
  expect(await reopened.get('vault-wallet')).toEqual(record);
  expect(browser.opened).toEqual([
    ['paxeer-wallet-v2', undefined],
    ['paxeer-wallet-v2', 3],
    ['paxeer-wallet-v2', undefined],
  ]);
  expect(browser.upgrades).toEqual([3]);
  expect(browser.objectStores).toEqual(['entries']);
  expect([...browser.storeNames]).toEqual(['evoswap-embedded-lock', 'entries']);
  browser.database.onversionchange?.();
  expect(browser.closed).toBe(2);
}

test(
  browser_store_adds_missing_entries_at_version_three_and_keeps_other_stores.name,
  browser_store_adds_missing_entries_at_version_three_and_keeps_other_stores
);

async function browser_store_opens_higher_database_versions_without_an_upgrade() {
  const browser = browserFactoryDouble({ version: 42, stores: ['entries'] });
  const store = await createBrowserStore(browser.factory);
  await store.put('record', 'kept');
  expect(await store.get('record')).toBe('kept');
  expect(browser.opened).toEqual([['paxeer-wallet-v2', undefined]]);
  expect(browser.database.version).toBe(42);
  expect(browser.upgrades).toEqual([]);
  expect(browser.objectStores).toEqual([]);
}

test(
  browser_store_opens_higher_database_versions_without_an_upgrade.name,
  browser_store_opens_higher_database_versions_without_an_upgrade
);

async function browser_store_reports_blocked_initial_and_upgrade_opens() {
  for (const upgrading of [false, true]) {
    const browser = browserFactoryDouble({
      version: 2,
      stores: ['evoswap-embedded-lock'],
      openResults: upgrading ? ['success', 'blocked'] : ['blocked'],
    });
    await expect(createBrowserStore(browser.factory)).rejects.toThrow('STORE_BLOCKED');
    expect(browser.opened).toEqual(
      upgrading
        ? [['paxeer-wallet-v2', undefined], ['paxeer-wallet-v2', 3]]
        : [['paxeer-wallet-v2', undefined]]
    );
    expect(browser.database.version).toBe(2);
    expect([...browser.storeNames]).toEqual(['evoswap-embedded-lock']);
  }
}

test(
  browser_store_reports_blocked_initial_and_upgrade_opens.name,
  browser_store_reports_blocked_initial_and_upgrade_opens
);

async function browser_store_closes_a_late_connection_after_a_blocked_initial_open() {
  const browser = browserFactoryDouble({
    version: 2,
    stores: ['evoswap-embedded-lock'],
    openResults: ['blocked'],
  });
  await expect(createBrowserStore(browser.factory)).rejects.toThrow('STORE_BLOCKED');
  expect(browser.closed).toBe(0);
  expect(browser.blockedOpens).toHaveLength(1);
  browser.blockedOpens[0]!();
  expect(browser.closed).toBe(1);
  expect(browser.opened).toEqual([['paxeer-wallet-v2', undefined]]);
  expect(browser.database.version).toBe(2);
  expect(browser.upgrades).toEqual([]);
  expect(browser.objectStores).toEqual([]);
  expect([...browser.storeNames]).toEqual(['evoswap-embedded-lock']);
  expect(browser.transactions).toEqual([]);
}

test(
  browser_store_closes_a_late_connection_after_a_blocked_initial_open.name,
  browser_store_closes_a_late_connection_after_a_blocked_initial_open
);

async function browser_store_closes_a_late_connection_after_a_blocked_upgrade_open() {
  const browser = browserFactoryDouble({
    version: 2,
    stores: ['evoswap-embedded-lock'],
    openResults: ['success', 'blocked'],
  });
  await expect(createBrowserStore(browser.factory)).rejects.toThrow('STORE_BLOCKED');
  expect(browser.closed).toBe(1);
  expect(browser.blockedOpens).toHaveLength(1);
  browser.blockedOpens[0]!();
  expect(browser.closed).toBe(2);
  expect(browser.opened).toEqual([
    ['paxeer-wallet-v2', undefined],
    ['paxeer-wallet-v2', 3],
  ]);
  expect(browser.database.version).toBe(3);
  expect(browser.upgrades).toEqual([3]);
  expect(browser.objectStores).toEqual(['entries']);
  expect([...browser.storeNames]).toEqual(['evoswap-embedded-lock', 'entries']);
  expect(browser.transactions).toEqual([]);
  const reopened = await createBrowserStore(browser.factory);
  await reopened.put('vault-wallet', 'kept');
  expect(await reopened.get('vault-wallet')).toBe('kept');
  browser.database.onversionchange?.();
  expect(browser.closed).toBe(3);
}

test(
  browser_store_closes_a_late_connection_after_a_blocked_upgrade_open.name,
  browser_store_closes_a_late_connection_after_a_blocked_upgrade_open
);

async function browser_store_reports_failed_initial_and_upgrade_opens() {
  for (const failure of ['error', 'throw'] as const) {
    for (const upgrading of [false, true]) {
      const browser = browserFactoryDouble({
        version: 2,
        stores: ['evoswap-embedded-lock'],
        openResults: upgrading ? ['success', failure] : [failure],
      });
      await expect(createBrowserStore(browser.factory)).rejects.toThrow('STORE_FAILED');
      expect(browser.opened).toEqual(
        upgrading
          ? [['paxeer-wallet-v2', undefined], ['paxeer-wallet-v2', 3]]
          : [['paxeer-wallet-v2', undefined]]
      );
      expect(browser.database.version).toBe(2);
      expect([...browser.storeNames]).toEqual(['evoswap-embedded-lock']);
    }
  }
}

test(
  browser_store_reports_failed_initial_and_upgrade_opens.name,
  browser_store_reports_failed_initial_and_upgrade_opens
);

async function browser_store_verifies_entries_for_transaction_only_storage_ports() {
  const browser = browserFactoryDouble({ schemaMetadata: false });
  const first = await createBrowserStore(browser.factory);
  expect(browser.transactions).toEqual([['entries', 'readonly']]);
  const record = { bytes: new Uint8Array([1, 2, 3]) };
  await first.put('vault-wallet', record);
  const reopened = await createBrowserStore(browser.factory);
  expect(await reopened.get('vault-wallet')).toEqual(record);
  expect(browser.opened).toEqual([
    ['paxeer-wallet-v2', undefined],
    ['paxeer-wallet-v2', undefined],
  ]);
  expect(browser.objectStores).toEqual(['entries']);
  expect(browser.upgrades).toEqual([1]);
}

test(
  browser_store_verifies_entries_for_transaction_only_storage_ports.name,
  browser_store_verifies_entries_for_transaction_only_storage_ports
);

async function browser_store_rejects_a_failed_transaction_only_storage_probe() {
  const browser = browserFactoryDouble({ schemaMetadata: false });
  browser.database.transaction = () => {
    throw new Error('Storage unavailable');
  };
  await expect(createBrowserStore(browser.factory)).rejects.toThrow('STORE_FAILED');
  expect(browser.closed).toBe(1);
  expect(browser.entries.size).toBe(0);
  expect(browser.opened).toEqual([['paxeer-wallet-v2', undefined]]);
}

test(
  browser_store_rejects_a_failed_transaction_only_storage_probe.name,
  browser_store_rejects_a_failed_transaction_only_storage_probe
);
