import { getBytes, hexlify, JsonRpcProvider, toUtf8Bytes, verifyMessage } from 'ethers';
import { afterEach, expect, test } from 'vitest';
import * as passkey from './passkey.js';
import { VAULT_INDEX_KEY, secretItemKey, type VaultIndex } from './accounts.js';
import type { ItemRecord } from './seal.js';
import { WalletSession } from './session.js';
import { createMemoryStore } from './store.js';
import { createVault, VaultHolding } from './vault.js';

const PIN = '593827';
const WRONG_PIN = '957382';
const PHRASE = `${'test '.repeat(11)}junk`;
const ADDRESS = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';
const SINGLE_KEY = `${'0'.repeat(63)}1`;
const SINGLE_ADDRESS = '0x7E5F4552091A69125d5DfCb7b8C2659029395Bdf';
const MESSAGE = hexlify(toUtf8Bytes('Approve the device account'));
const cleanups: Array<() => void> = [];

function setup(store = createMemoryStore()) {
  const session = new WalletSession<VaultHolding, ReturnType<typeof setTimeout>>({
    now: Date.now,
    setTimeout,
    clearTimeout,
  });
  const node = new JsonRpcProvider('http://localhost', 125, {
    staticNetwork: true,
  });
  cleanups.push(() => {
    session.dispose();
    node.destroy();
  });
  const vault = createVault({
    store,
    session,
    passkey,
    browser: {},
    enrollment: {
      rpName: 'Paxeer Wallet',
      hostname: 'wallet.example',
      displayLabel: 'Device wallet',
    },
    read: (request) => node.send(request.method, request.params ?? []),
    confirm: () => true,
    fee: () => ({ maxFeePerGas: 30n, maxPriorityFeePerGas: 2n }),
    chainId: 125,
    clock: Date.now,
  });
  return { vault, store, session };
}

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

async function signature(vault: ReturnType<typeof createVault>, address: string) {
  const provider = await vault.provider();
  const result = await provider.request({
    method: 'personal_sign',
    params: [MESSAGE, address],
  });
  expect(typeof result).toBe('string');
  expect(verifyMessage(getBytes(MESSAGE), result as string)).toBe(address);
}

async function import_adds_a_second_account_without_replace() {
  const { vault, store } = setup();
  await vault.restore(PHRASE, PIN);
  const before = (await store.get<VaultIndex>(VAULT_INDEX_KEY))!;
  expect(before.accounts).toHaveLength(1);
  await vault.importKey(SINGLE_KEY, PIN);
  expect((await vault.state()).accounts.map((account) => account.address)).toEqual([
    ADDRESS,
    SINGLE_ADDRESS,
  ]);
  expect(await store.get(secretItemKey(before.secrets[0].id))).toBeDefined();
  await vault.setActive(before.accounts[0].id);
  await signature(vault, ADDRESS);
}

test(
  import_adds_a_second_account_without_replace.name,
  import_adds_a_second_account_without_replace
);

async function import_over_another_address_asks_for_the_confirmation() {
  const { vault, store } = setup();
  await vault.restore(PHRASE, PIN);
  const before = await store.get<VaultIndex>(VAULT_INDEX_KEY);
  vault.lock();
  await expect(
    vault.replaceSecret(before!.secrets[0].id, { privateKey: SINGLE_KEY }, PIN, false)
  ).rejects.toMatchObject({
    code: 'REPLACEMENT_CONFIRMATION_REQUIRED',
  });
  expect(await store.get(VAULT_INDEX_KEY)).toEqual(before);
  expect((await vault.state()).address).toBe(ADDRESS);
  await vault.unlockPin(PIN);
  await signature(vault, ADDRESS);
}

test(
  import_over_another_address_asks_for_the_confirmation.name,
  import_over_another_address_asks_for_the_confirmation
);

async function import_replaces_the_wallet_when_both_are_set() {
  const { vault, store, session } = setup();
  await vault.restore(PHRASE, PIN);
  const before = await store.get<VaultIndex>(VAULT_INDEX_KEY);
  for (const key of ['invalid', '0'.repeat(64)]) {
    await expect(
      vault.replaceSecret(before!.secrets[0].id, { privateKey: key }, PIN, true)
    ).rejects.toMatchObject({
      code: 'VAULT_REFUSED',
    });
    expect(await store.get(VAULT_INDEX_KEY)).toEqual(before);
    expect(await store.get('vault-device-lock')).toBeDefined();
  }
  await vault.replaceSecret(before!.secrets[0].id, { privateKey: SINGLE_KEY }, PIN, true);
  expect(await vault.state()).toMatchObject({
    address: SINGLE_ADDRESS,
    kind: 'single-key',
    hasWallet: true,
    locked: false,
  });
  expect(session.state).toBe('unlocked');
  await signature(vault, SINGLE_ADDRESS);
}

test(
  import_replaces_the_wallet_when_both_are_set.name,
  import_replaces_the_wallet_when_both_are_set
);

async function import_replacement_leaves_no_secret_of_the_wallet_before() {
  const store = createMemoryStore();
  const keys = new Set<string>();
  const write = store.write.bind(store);
  store.write = async (entries) => {
    await write(entries);
    for (const [key] of entries) keys.add(key);
  };
  const { vault } = setup(store);
  await vault.restore(PHRASE, PIN);
  const before = (await store.get<VaultIndex>(VAULT_INDEX_KEY))!;
  const item = await store.get<ItemRecord>(secretItemKey(before.secrets[0].id));
  expect(item).toBeDefined();
  await vault.replaceSecret(before!.secrets[0].id, { privateKey: SINGLE_KEY }, PIN, true);
  expect((await vault.state()).accounts).toEqual([
    expect.objectContaining({ address: SINGLE_ADDRESS, kind: 'single-key' }),
  ]);
  const values = await Promise.all([...keys].map((key) => store.get(key)));
  const stored = JSON.stringify(values);
  expect(stored).not.toContain(ADDRESS);
  expect(stored).not.toContain(JSON.stringify(item));
  expect(stored).not.toContain(PHRASE);
  const restarted = setup(store);
  expect((await restarted.vault.state()).locked).toBe(true);
  await expect(
    restarted.vault.showPhrase({ kind: 'pin', pin: PIN }, (phrase) => phrase)
  ).rejects.toMatchObject({ code: 'PHRASE_UNAVAILABLE' });
  await expect(
    restarted.vault.showKey({ kind: 'pin', pin: WRONG_PIN }, (key) => key)
  ).rejects.toMatchObject({ code: 'PIN_REFUSED' });
  expect(await restarted.vault.showKey({ kind: 'pin', pin: PIN }, (key) => key)).toBe(
    `0x${SINGLE_KEY}`
  );
}

test(
  import_replacement_leaves_no_secret_of_the_wallet_before.name,
  import_replacement_leaves_no_secret_of_the_wallet_before
);

async function import_replacement_keeps_the_shared_lock_of_the_device() {
  const { vault, store } = setup();
  await vault.restore(PHRASE, PIN);
  await vault.ensureSessionLock(PIN);
  await vault.sealSession('device-session', 'Shared device session');
  const shared = await store.get('vault-device-lock');
  const before = await store.get<VaultIndex>(VAULT_INDEX_KEY);
  expect(shared).toBeDefined();
  vault.lock();
  await expect(
    vault.replaceSecret(before!.secrets[0].id, { privateKey: SINGLE_KEY }, WRONG_PIN, true)
  ).rejects.toMatchObject({
    code: 'PIN_REFUSED',
  });
  expect(await store.get('vault-device-lock')).toEqual(shared);
  expect(await store.get(VAULT_INDEX_KEY)).toEqual(before);
  expect((await vault.state()).address).toBe(ADDRESS);
  await vault.unlockPin(PIN);
  await signature(vault, ADDRESS);
  await vault.replaceSecret(before!.secrets[0].id, { privateKey: SINGLE_KEY }, PIN, true);
  expect(await store.get('vault-device-lock')).toEqual(shared);
  expect((await vault.state()).address).toBe(SINGLE_ADDRESS);
  expect(await vault.openSession('device-session')).toBe('Shared device session');
  await signature(vault, SINGLE_ADDRESS);
}

test(
  import_replacement_keeps_the_shared_lock_of_the_device.name,
  import_replacement_keeps_the_shared_lock_of_the_device
);
