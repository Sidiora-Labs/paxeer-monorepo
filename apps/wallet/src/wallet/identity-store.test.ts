import { expect, test } from 'vitest';
import { createLocalWalletEngine } from '@/lib/wallet/local';
import { createMemoryStore, type WalletStore } from '@/lib/wallet/v2/store';
import { openLock, type ItemRecord, type LockRecord } from '@/lib/wallet/v2/seal';
import { createIdentityStorage, EMBEDDED_LOCK_KEY, type IdentityStorage } from './identity-store';

const PIN = '593827';
const KEY = 'sb-identity-auth-token';
const ADDRESS = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';
const SESSION = JSON.stringify({ access_token: 'access', refresh_token: 'renewal' });

class PageStorage implements IdentityStorage {
  readonly values = new Map<string, string>();
  readonly calls: unknown[][] = [];
  getItem(key: string) {
    this.calls.push(['get', key]);
    return this.values.get(key) ?? null;
  }
  setItem(key: string, value: string) {
    this.calls.push(['set', key, value]);
    this.values.set(key, value);
  }
  removeItem(key: string) {
    this.calls.push(['remove', key]);
    this.values.delete(key);
  }
}

async function storage(store = createMemoryStore(), page = new PageStorage()) {
  const engine = createLocalWalletEngine(
    {
      store,
      now: () => 0,
      timers: { setTimeout: () => 0, clearTimeout: () => {} },
    },
    {
      chainId: 125,
      read: async () => {
        throw new Error('READ_UNAVAILABLE');
      },
      fee: () => ({ maxFeePerGas: 30n, maxPriorityFeePerGas: 2n }),
      confirm: () => true,
    }
  );
  const vault = await engine.vault();
  return { engine, vault, page, store, adapter: createIdentityStorage(page, { store, vault }) };
}

async function identity_storage_without_a_lock_passes_every_call_through() {
  const { adapter, page, store } = await storage();
  page.values.set(KEY, SESSION);
  expect(await adapter.getItem(KEY)).toBe(SESSION);
  await adapter.setItem(`${KEY}-code-verifier`, 'verifier');
  await adapter.removeItem(KEY);
  expect(await adapter.getItem(KEY)).toBeNull();
  expect(page.calls).toEqual([
    ['get', KEY],
    ['set', `${KEY}-code-verifier`, 'verifier'],
    ['remove', KEY],
    ['get', KEY],
  ]);
  expect(await store.get(EMBEDDED_LOCK_KEY)).toBeUndefined();
  expect(await store.get('device-key')).toBeUndefined();
}

async function identity_session_rests_sealed_once_a_lock_is_set() {
  const { adapter, page, store, engine } = await storage();
  page.values.set(KEY, SESSION);
  page.values.set(`${KEY}-code-verifier`, 'verifier');
  page.values.set('unrelated', 'preference');
  await expect(adapter.enableLock('123456', KEY, ADDRESS)).rejects.toThrow();
  expect(page.values.get(KEY)).toBe(SESSION);
  await adapter.enableLock(PIN, KEY, ADDRESS);
  expect(page.values.get(KEY)).toBeUndefined();
  expect(page.values.get(`${KEY}-code-verifier`)).toBeUndefined();
  expect(page.values.get('unrelated')).toBe('preference');
  expect(await adapter.state()).toMatchObject({ address: ADDRESS });
  const item = await store.get<ItemRecord>(`vault-session:${KEY}`);
  expect(item?.cipher).toBe('AES-256-GCM');
  expect(new TextDecoder().decode(item!.ciphertext)).not.toContain('renewal');
  expect(await adapter.getItem(KEY)).toBe(SESSION);
  const lock = await store.get<{ lock: LockRecord }>('vault-device-lock');
  const opened = await openLock(lock!.lock, PIN, (await store.get<CryptoKey>('device-key'))!);
  expect(
    await opened.withItem(item!, 'session', KEY, (bytes) => new TextDecoder().decode(bytes))
  ).toBe(SESSION);
  await expect(opened.withItem(item!, 'session', 'another-key', () => {})).rejects.toThrow(
    'ITEM_REFUSED'
  );
  engine.session.lock();
  expect(await adapter.getItem(KEY)).toBeNull();
  await expect(adapter.setItem(KEY, 'locked write')).rejects.toThrow('SESSION_LOCKED');
  await adapter.unlock({ kind: 'pin', pin: PIN });
  page.calls.length = 0;
  await adapter.setItem(KEY, 'renewed session');
  expect(await adapter.getItem(KEY)).toBe('renewed session');
  expect(page.calls).toEqual([]);
  expect(await store.get(`vault-session:${KEY}`)).not.toEqual(item);
  await adapter.removeItem(KEY);
  expect(await adapter.getItem(KEY)).toBeNull();
  expect(await store.get(`vault-session:${KEY}`)).toBeUndefined();
  engine.session.dispose();
}

async function identity_session_in_clear_is_removed_only_after_the_sealed_one_stands() {
  for (const failure of ['seal', 'read', 'entry', 'none'] as const) {
    const device = createMemoryStore();
    const page = new PageStorage();
    page.values.set(KEY, SESSION);
    let sealedReads = 0;
    const store: WalletStore = {
      async get<T>(key: string): Promise<T | undefined> {
        if (key === `vault-session:${KEY}`) {
          ++sealedReads;
          expect(page.values.get(KEY)).toBe(SESSION);
          if (failure === 'read') throw new Error('STORAGE_READ_REFUSED');
        }
        return device.get<T>(key);
      },
      async put(key, value) {
        if (key === `vault-session:${KEY}` && failure === 'seal')
          throw new Error('STORAGE_WRITE_REFUSED');
        if (key === EMBEDDED_LOCK_KEY && failure === 'entry')
          throw new Error('STORAGE_WRITE_REFUSED');
        await device.put(key, value);
      },
      delete: (key) => device.delete(key),
      write: (entries) => device.write(entries),
      compareAndWrite: (key, expected, entries) => device.compareAndWrite!(key, expected, entries),
    };
    const { adapter, engine } = await storage(store, page);
    if (failure === 'none') {
      await adapter.enableLock(PIN, KEY, ADDRESS);
      expect(sealedReads).toBe(1);
      expect(page.values.has(KEY)).toBe(false);
      expect(await adapter.state()).toBeDefined();
    } else {
      await expect(adapter.enableLock(PIN, KEY, ADDRESS)).rejects.toThrow();
      expect(page.values.get(KEY)).toBe(SESSION);
      expect(await adapter.state()).toBeUndefined();
      expect(await adapter.getItem(KEY)).toBe(SESSION);
      expect(page.calls.some(([method]) => method === 'remove')).toBe(failure === 'entry');
    }
    engine.session.dispose();
  }
}

async function identity_storage_of_two_pages_reads_what_the_other_wrote() {
  const first = await storage();
  first.page.values.set(KEY, SESSION);
  await first.adapter.enableLock(PIN, KEY, ADDRESS);
  first.engine.session.lock();
  await first.engine.flush();
  const second = await storage(first.store, first.page);
  expect(await first.adapter.getItem(KEY)).toBeNull();
  expect(await second.adapter.getItem(KEY)).toBeNull();
  await second.adapter.unlock({ kind: 'pin', pin: PIN });
  expect(await second.adapter.getItem(KEY)).toBe(SESSION);
  await first.adapter.setItem(KEY, 'first renewal');
  expect(await second.adapter.getItem(KEY)).toBe('first renewal');
  await second.adapter.setItem(KEY, 'second renewal');
  expect(await first.adapter.getItem(KEY)).toBe('second renewal');
  await second.adapter.disableLock({ kind: 'pin', pin: PIN });
  expect(await first.adapter.getItem(KEY)).toBe('second renewal');
  expect(await first.adapter.state()).toBeUndefined();
  expect(await first.store.get(`vault-session:${KEY}`)).toBeUndefined();
  expect(await first.store.get('device-key')).toBeUndefined();
  first.engine.session.dispose();
  second.engine.session.dispose();
}

test(
  identity_storage_without_a_lock_passes_every_call_through.name,
  identity_storage_without_a_lock_passes_every_call_through
);
test(
  identity_session_rests_sealed_once_a_lock_is_set.name,
  identity_session_rests_sealed_once_a_lock_is_set
);
test(
  identity_session_in_clear_is_removed_only_after_the_sealed_one_stands.name,
  identity_session_in_clear_is_removed_only_after_the_sealed_one_stands
);
test(
  identity_storage_of_two_pages_reads_what_the_other_wrote.name,
  identity_storage_of_two_pages_reads_what_the_other_wrote
);
