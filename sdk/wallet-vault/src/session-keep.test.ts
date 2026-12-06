import { expect, test } from 'vitest';
import { openVault } from './index.js';
import { KEPT_SESSION_KEY } from './session-keep.js';
import type { SessionChannel } from './session.js';

function browserFactoryDouble() {
  const entries = new Map<string, unknown>();
  const opened: Array<readonly [string, number | undefined]> = [];
  const objectStores: string[] = [];
  const transactions: Array<readonly [string, IDBTransactionMode]> = [];
  let created = false;

  function request<T>(result: T) {
    return {
      result,
      onsuccess: null as (() => void) | null,
      onerror: null as (() => void) | null,
    };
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
  return {
    factory: factory as unknown as IDBFactory,
    entries,
    opened,
    objectStores,
    transactions,
  };
}

const PHRASE =
  'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const PIN = '739182';
function environment() {
  const browser = browserFactoryDouble();
  let now = 1000;
  const timers = new Map<number, { callback: () => void; at: number }>();
  let nextTimer = 0;
  const clock = {
    now: () => now,
    setTimeout(callback: () => void, delay: number) {
      timers.set(++nextTimer, { callback, at: now + delay });
      return nextTimer;
    },
    clearTimeout(timer: unknown) {
      timers.delete(timer as number);
    },
  };
  return {
    browser,
    clock,
    advance(ms: number) {
      now += ms;
    },
    get timerCount() {
      return timers.size;
    },
    async fireTimers() {
      for (const [id, timer] of [...timers]) {
        if (timer.at > now) continue;
        timers.delete(id);
        await timer.callback();
      }
      await new Promise<void>((resolve) => setImmediate(resolve));
    },
    ports: {
      indexedDB: browser.factory,
      crypto,
      clock,
      hostname: 'wallet.test',
    },
  };
}

test('openVault keeps a non-extractable key across reload, preserves fresh proof and erases on lock', async () => {
  const env = environment();
  const first = await openVault(env.ports);
  await first.restore(PHRASE, PIN);
  const account = (await first.accounts())[0]!;
  const saved = env.browser.entries.get(KEPT_SESSION_KEY) as { key: CryptoKey };
  expect(saved.key.extractable).toBe(false);
  await expect(crypto.subtle.exportKey('raw', saved.key)).rejects.toThrow();
  await first.close();
  const second = await openVault(env.ports);
  expect(await second.state()).toMatchObject({
    locked: false,
    address: account.address,
  });
  await expect(second.prove({ kind: 'pin', pin: '828493' })).rejects.toMatchObject({
    code: 'PIN_REFUSED',
  });
  await second.changePin({ kind: 'pin', pin: PIN }, '937281');
  expect((await second.state()).locked).toBe(false);
  const provider = await second.provider(account.id, () => true);
  expect(
    await provider.request({
      method: 'personal_sign',
      params: ['0x1234', account.address],
    })
  ).toMatch(/^0x/);
  await second.lock();
  expect(env.browser.entries.has(KEPT_SESSION_KEY)).toBe(false);
  const third = await openVault(env.ports);
  expect((await third.state()).locked).toBe(true);
  await second.close();
  await third.close();
});

test('activity in one tab renews the other tab deadline without duplicating timers', async () => {
  const env = environment();
  const first = await openVault(env.ports);
  await first.restore(PHRASE, PIN);
  const second = await openVault(env.ports);
  env.advance(14 * 60_000);
  await second.activity();
  env.advance(60_000);
  await env.fireTimers();
  expect(env.timerCount).toBe(2);
  expect((await first.state()).locked).toBe(false);
  expect((await second.state()).locked).toBe(false);
  env.advance(14 * 60_000);
  await env.fireTimers();
  expect((await first.state()).locked).toBe(true);
  expect((await second.state()).locked).toBe(true);
  expect(env.browser.entries.has(KEPT_SESSION_KEY)).toBe(false);
  await first.close();
  await second.close();
});

test('kept sessions enforce default idle, the eight-hour limit, and authenticated times', async () => {
  const env = environment();
  let vault = await openVault(env.ports);
  await vault.restore(PHRASE, PIN);
  await vault.close();
  env.advance(14 * 60_000);
  vault = await openVault(env.ports);
  expect((await vault.state()).locked).toBe(false);
  await vault.close();
  env.advance(60_000);
  vault = await openVault(env.ports);
  expect((await vault.state()).locked).toBe(true);
  await vault.unlock({ pin: PIN });
  await vault.setIdleMinutes(60);
  for (let hour = 0; hour < 8; hour++) {
    env.advance(59 * 60_000);
    await vault.activity();
  }
  env.advance(8 * 60_000);
  expect((await vault.state()).locked).toBe(true);
  await vault.unlock({ pin: PIN });
  await vault.close();
  const record = env.browser.entries.get(KEPT_SESSION_KEY) as {
    time: { ciphertext: Uint8Array };
  };
  record.time.ciphertext[0]! ^= 1;
  vault = await openVault(env.ports);
  expect((await vault.state()).locked).toBe(true);
  expect(env.browser.entries.has(KEPT_SESSION_KEY)).toBe(false);
  await vault.close();
});

test('a new tab takes the kept session and manual lock retires both tabs', async () => {
  const env = environment();
  const channels = new Set<EventTarget>();
  const broadcast = (): SessionChannel => {
    const target = new EventTarget();
    channels.add(target);
    return {
      postMessage(data) {
        for (const peer of channels)
          if (peer !== target) peer.dispatchEvent(new MessageEvent('message', { data }));
      },
      addEventListener: (type, listener) => target.addEventListener(type, listener),
      removeEventListener: (type, listener) => target.removeEventListener(type, listener),
      close() {
        channels.delete(target);
      },
    };
  };
  const first = await openVault({ ...env.ports, broadcast });
  await first.restore(PHRASE, PIN);
  const second = await openVault({ ...env.ports, broadcast });
  expect((await second.state()).locked).toBe(false);
  await first.lock();
  expect((await second.state()).locked).toBe(true);
  await first.close();
  await second.close();
});

test('credentials and cryptography enter through the supplied ports, with the hostname as rp id', async () => {
  const env = environment();
  const calls: Array<CredentialCreationOptions | CredentialRequestOptions> = [];
  const credential = () =>
    ({
      type: 'public-key',
      id: 'device-passkey',
      rawId: new Uint8Array([1, 2, 3]).buffer,
      getClientExtensionResults: () => ({
        prf: {
          enabled: true,
          results: { first: new Uint8Array(32).fill(9).buffer },
        },
      }),
    }) as unknown as PublicKeyCredential;
  const credentials = {
    async create(options?: CredentialCreationOptions) {
      calls.push(options!);
      return credential();
    },
    async get(options?: CredentialRequestOptions) {
      calls.push(options!);
      return credential();
    },
  };
  const { vi } = await import('vitest');
  // Curve blinding uses its library RNG; Web Crypto operations use the vault port.
  vi.stubGlobal('crypto', {
    getRandomValues: env.ports.crypto.getRandomValues.bind(env.ports.crypto),
  });
  try {
    const vault = await openVault({ ...env.ports, credentials });
    await vault.restore(PHRASE, PIN);
    await vault.addPasskey({ kind: 'pin', pin: PIN });
    expect((await vault.state()).locked).toBe(false);
    expect((calls[0] as CredentialCreationOptions).publicKey!.rp.id).toBe('wallet.test');
    await vault.lock();
    await vault.unlock({ passkey: true });
    expect((calls[1] as CredentialRequestOptions).publicKey!.rpId).toBe('wallet.test');
    expect((calls[1] as CredentialRequestOptions).publicKey!.userVerification).toBe('required');
    expect((await vault.state()).locked).toBe(false);
    await vault.removePasskey({ kind: 'pin', pin: PIN });
    expect((await vault.state()).locked).toBe(false);
    await vault.close();
  } finally {
    vi.unstubAllGlobals();
  }
});

test('locking during an unlock proof cannot recreate the kept session', async () => {
  const env = environment();
  const original = env.ports.crypto;
  let release: (() => void) | undefined;
  let entered: (() => void) | undefined;
  let pause = false;
  const waiting = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const injected = {
    getRandomValues: original.getRandomValues.bind(original),
    randomUUID: original.randomUUID.bind(original),
    subtle: new Proxy(original.subtle, {
      get(target, property) {
        if (property === 'deriveKey')
          return async (...args: Parameters<SubtleCrypto['deriveKey']>) => {
            if (pause) {
              entered!();
              await new Promise<void>((resolve) => {
                release = resolve;
              });
            }
            return target.deriveKey(...args);
          };
        const value = Reflect.get(target, property);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    }),
  } as Crypto;
  const vault = await openVault({ ...env.ports, crypto: injected });
  await vault.restore(PHRASE, PIN);
  await vault.lock();
  pause = true;
  const unlocking = vault.unlock({ pin: PIN });
  await waiting;
  await vault.lock();
  release!();
  await expect(unlocking).rejects.toThrow();
  expect((await vault.state()).locked).toBe(true);
  expect(env.browser.entries.has(KEPT_SESSION_KEY)).toBe(false);
  await vault.close();
});

test('removing the vault erases the kept key and a stored one-minute choice reads as five', async () => {
  const env = environment();
  let vault = await openVault({ ...env.ports, idleMinutes: 1 });
  await vault.restore(PHRASE, PIN);
  await vault.close();
  env.advance(60_000);
  vault = await openVault(env.ports);
  expect((await vault.state()).locked).toBe(false);
  await vault.close();
  env.advance(4 * 60_000);
  vault = await openVault(env.ports);
  expect((await vault.state()).locked).toBe(true);
  await vault.unlock({ pin: PIN });
  await vault.remove({ kind: 'pin', pin: PIN });
  expect(env.browser.entries.has(KEPT_SESSION_KEY)).toBe(false);
  expect((await vault.state()).hasWallet).toBe(false);
  await vault.close();
});
