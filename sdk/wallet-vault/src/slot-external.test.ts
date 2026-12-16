import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { createMemoryStore } from './store.js';
import { WalletSession } from './session.js';
import { createVault, VaultHolding } from './vault.js';
import * as passkey from './passkey.js';
import { EXTERNAL_SLOT_ID } from './slot-external.js';
import type { LockRecord } from './seal.js';

const PIN = '739182';
const PHRASE =
  'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
function fixture() {
  const store = createMemoryStore();
  const session = new WalletSession<VaultHolding, number>({
    now: () => 1,
    setTimeout: () => 0,
    clearTimeout() {},
  });
  const vault = createVault({
    store,
    session,
    passkey,
    crypto,
    keepSession: true,
    browser: {},
    enrollment: {
      hostname: 'wallet.test',
      rpName: 'Wallet',
      displayLabel: 'Device',
    },
    clock: () => 1,
    read: async () => {
      throw new Error('UNAVAILABLE');
    },
    fee: () => ({ gasPrice: 1n }),
    confirm: () => false,
    chainId: 125,
  });
  return { store, session, vault };
}

let current: ReturnType<typeof fixture>;
let secret: Uint8Array;
const proof = { kind: 'pin', pin: PIN } as const;

beforeEach(async () => {
  current = fixture();
  secret = crypto.getRandomValues(new Uint8Array(32));
  await current.vault.restore(PHRASE, PIN);
});

afterEach(() => {
  current.session.dispose();
  secret.fill(0);
});

test('external slot enrollment requires fresh proof and stores a sealed key', async () => {
  const { store, vault } = current;
  await expect(
    vault.addExternalSecret({ kind: 'pin', pin: '828493' }, secret)
  ).rejects.toMatchObject({ code: 'PIN_REFUSED' });
  await vault.addExternalSecret(proof, secret);
  const record = await store.get<{ lock: LockRecord }>('vault-device-lock');
  const slot = record!.lock.slots.find((entry) => entry.id === EXTERNAL_SLOT_ID)!;
  expect(slot.kind).toBe('key');
  expect(slot.ciphertext).not.toEqual(secret);
  expect((await vault.state()).locked).toBe(false);
});

describe('enrolled external slot', () => {
  beforeEach(async () => {
    await current.vault.addExternalSecret(proof, secret);
  });

  test('external secret opens the same vault after a lock and removal requires fresh proof', async () => {
    const { vault } = current;
    const original = await vault.state();
    vault.lock();
    await expect(
      vault.unlockExternalSecret(crypto.getRandomValues(new Uint8Array(32)))
    ).rejects.toThrow();
    expect((await vault.state()).locked).toBe(true);
    await vault.unlockExternalSecret(secret);
    expect(await vault.state()).toMatchObject({
      address: original.address,
      locked: false,
    });
    await expect(
      vault.showSecret(original.accounts[0]!.secretId, {
        kind: 'pin',
        pin: '828493',
      })
    ).rejects.toMatchObject({ code: 'PIN_REFUSED' });
    await expect(
      vault.removeExternalSecret({ kind: 'pin', pin: '828493' })
    ).rejects.toThrow();
    vault.lock();
    await vault.unlockExternalSecret(secret);
    expect((await vault.state()).locked).toBe(false);
  });

  test('external slot survives a PIN change and its removal preserves the new PIN', async () => {
    const { vault } = current;
    const original = await vault.state();
    await vault.changePin(proof, '937281');
    expect((await vault.state()).locked).toBe(false);
    vault.lock();
    await vault.unlockExternalSecret(secret);
    await vault.removeExternalSecret({ kind: 'pin', pin: '937281' });
    vault.lock();
    await expect(vault.unlockExternalSecret(secret)).rejects.toThrow();
    await vault.unlockPin('937281');
    expect((await vault.state()).address).toBe(original.address);
  });
});

test('external slots reject invalid secret sizes and retain the platform-owned input', async () => {
  const { vault } = current;
  for (const size of [0, 16, 31, 33, 64]) {
    expect(() =>
      vault.addExternalSecret({ kind: 'pin', pin: PIN }, new Uint8Array(size))
    ).toThrow('EXTERNAL_SECRET_INVALID');
  }
  const copy = new Uint8Array(secret);
  await vault.addExternalSecret({ kind: 'pin', pin: PIN }, secret);
  expect(secret).toEqual(copy);
});
