import { expect, test } from 'vitest';
import { ethers } from 'ethers';
import { createLocalWalletEngine } from '../local';
import { createMemoryStore } from './store';
import { KEPT_SESSION_KEY } from './session-keep';
import type { ItemRecord } from './seal';

const PHRASE = `${'test '.repeat(11)}junk`;
const PIN = '593827';
function device() {
  const store = createMemoryStore();
  let now = 1000;
  const open = () =>
    createLocalWalletEngine(
      {
        store,
        now: () => now,
        timers: { setTimeout: () => 0, clearTimeout: () => {} },
      },
      {
        chainId: 125,
        read: async () => {
          throw new Error('No network');
        },
        fee: async () => ({ gasPrice: 1n }),
        confirm: () => true,
      }
    );
  return {
    store,
    open,
    advance: (ms: number) => {
      now += ms;
    },
  };
}

test('keep_restores_after_reload_inside_the_idle_time', async () => {
  const d = device();
  const first = d.open();
  const vault = await first.vault();
  await vault.restore(PHRASE, PIN);
  const account = (await vault.state()).accounts[0];
  first.release();
  d.advance(14 * 60_000);
  const second = d.open();
  const restored = await second.vault();
  expect(await restored.state()).toMatchObject({ locked: false, address: account.address });
  const provider = await restored.provider(account.id);
  const signature = await provider.request({
    method: 'personal_sign',
    params: ['0x1234', account.address],
  });
  expect(ethers.verifyMessage(ethers.getBytes('0x1234'), signature as string)).toBe(
    account.address
  );
  second.release();
});

test('keep_refuses_after_the_idle_time_and_erases', async () => {
  const d = device();
  const first = d.open();
  await (await first.vault()).restore(PHRASE, PIN);
  first.release();
  d.advance(15 * 60_000);
  const second = d.open();
  expect((await (await second.vault()).state()).locked).toBe(true);
  expect(await d.store.get(KEPT_SESSION_KEY)).toBeUndefined();
  second.release();
});

test('keep_refuses_after_eight_hours_and_erases', async () => {
  const d = device();
  const first = d.open();
  await (await first.vault()).restore(PHRASE, PIN);
  await first.setIdleMinutes(60);
  for (let hour = 0; hour < 8; hour++) {
    d.advance(59 * 60_000);
    await first.activity();
  }
  first.release();
  d.advance(8 * 60_000);
  const second = d.open();
  expect((await (await second.vault()).state()).locked).toBe(true);
  expect(await d.store.get(KEPT_SESSION_KEY)).toBeUndefined();
  second.release();
});

test('keep_tampered_record_erases_and_locks', async () => {
  const d = device();
  const first = d.open();
  await (await first.vault()).restore(PHRASE, PIN);
  first.release();
  const record = (await d.store.get<{ key: CryptoKey; time: ItemRecord }>(KEPT_SESSION_KEY))!;
  record.time.ciphertext[0] ^= 1;
  await d.store.put(KEPT_SESSION_KEY, record);
  const second = d.open();
  expect((await (await second.vault()).state()).locked).toBe(true);
  expect(await d.store.get(KEPT_SESSION_KEY)).toBeUndefined();
  second.release();
});

test('keep_holds_no_secret_outside_the_store', async () => {
  const d = device();
  const engine = d.open();
  await (await engine.vault()).restore(PHRASE, PIN);
  const saved = (await d.store.get<{ key: CryptoKey; time: ItemRecord }>(KEPT_SESSION_KEY))!;
  expect(Object.keys(saved).sort()).toEqual(['key', 'time']);
  expect(saved.key).toMatchObject({
    type: 'secret',
    extractable: false,
    algorithm: { name: 'AES-GCM', length: 256 },
  });
  await expect(crypto.subtle.exportKey('raw', saved.key)).rejects.toThrow();
  expect(JSON.stringify(saved)).not.toContain(PHRASE);
  expect(JSON.stringify(saved)).not.toContain(PIN);
  engine.release();
  expect(() => engine.session.use((value) => value)).toThrow('SESSION_LOCKED');
  expect(engine.session.snapshot()).toBeUndefined();
  expect(await d.store.get(KEPT_SESSION_KEY)).toBeDefined();
});
