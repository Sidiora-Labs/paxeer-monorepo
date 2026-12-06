import { expect, test } from 'vitest';
import { createLocalWalletEngine } from '../local';
import { createMemoryStore } from './store';
import { KEPT_SESSION_KEY } from './session-keep';

const PIN = '593827';
const NEXT = '684729';
const PHRASE = `${'test '.repeat(11)}junk`;
function device() {
  const store = createMemoryStore();
  const credential = () =>
    ({
      type: 'public-key',
      id: 'device-passkey',
      rawId: new Uint8Array([1, 2, 3]).buffer,
      getClientExtensionResults: () => ({
        prf: { enabled: true, results: { first: new Uint8Array(32).fill(9).buffer } },
      }),
    }) as unknown as PublicKeyCredential;
  const open = () =>
    createLocalWalletEngine(
      {
        store,
        now: () => 1000,
        timers: { setTimeout: () => 0, clearTimeout: () => {} },
        browser: {
          credentials: { create: async () => credential(), get: async () => credential() },
          PublicKeyCredential: {
            isUserVerifyingPlatformAuthenticatorAvailable: async () => true,
            getClientCapabilities: async () => ({ 'extension:prf': true }),
          },
        },
        enrollment: { rpName: 'Wallet', hostname: 'wallet.test', displayLabel: 'Device wallet' },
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
  return { store, open };
}

test('passkey_changes_do_not_lock', async () => {
  const d = device();
  const engine = d.open();
  const vault = await engine.vault();
  await vault.restore(PHRASE, PIN);
  await vault.addPasskey({ kind: 'pin', pin: PIN });
  expect(await vault.state()).toMatchObject({ locked: false, hasPasskey: true });
  await vault.removePasskey({ kind: 'passkey' });
  expect(await vault.state()).toMatchObject({ locked: false, hasPasskey: false });
  await expect(vault.showPhrase({ kind: 'pin', pin: '957382' }, () => {})).rejects.toMatchObject({
    code: 'PIN_REFUSED',
  });
  engine.release();
  const reopened = d.open();
  expect((await (await reopened.vault()).state()).locked).toBe(false);
  reopened.release();
});

test('keep_rewritten_on_pin_change_without_a_lock', async () => {
  const d = device();
  const engine = d.open();
  const vault = await engine.vault();
  await vault.restore(PHRASE, PIN);
  const before = await d.store.get(KEPT_SESSION_KEY);
  let locks = 0;
  engine.session.onLock(() => {
    locks++;
  });
  await vault.changePin({ kind: 'pin', pin: PIN }, NEXT);
  expect(await d.store.get(KEPT_SESSION_KEY)).not.toEqual(before);
  expect((await vault.state()).locked).toBe(false);
  expect(locks).toBe(0);
  engine.release();
  const reopened = d.open();
  const restored = await reopened.vault();
  expect((await restored.state()).locked).toBe(false);
  await expect(restored.checkProof({ kind: 'pin', pin: PIN })).rejects.toMatchObject({
    code: 'PIN_REFUSED',
  });
  await expect(restored.showPhrase({ kind: 'pin', pin: NEXT }, (phrase) => phrase)).resolves.toBe(
    PHRASE
  );
  reopened.release();
});

test('keep_erased_on_removal_and_on_sign_out', async () => {
  for (const action of ['remove', 'sign-out'] as const) {
    const d = device();
    const engine = d.open();
    const vault = await engine.vault();
    await vault.restore(PHRASE, PIN);
    expect(await d.store.get(KEPT_SESSION_KEY)).toBeDefined();
    if (action === 'remove') await vault.remove({ kind: 'pin', pin: PIN });
    else engine.session.lock('sign-out');
    await engine.flush();
    expect(await d.store.get(KEPT_SESSION_KEY)).toBeUndefined();
    engine.release();
    const reopened = d.open();
    expect(await (await reopened.vault()).state()).toMatchObject({
      locked: true,
      hasWallet: action !== 'remove',
    });
    reopened.release();
  }
});
