import { getBytes, hexlify, toUtf8Bytes, verifyMessage } from 'ethers';
import { afterEach, expect, test } from 'vitest';
import { deriveAccount } from './account.js';
import { VAULT_INDEX_KEY, secretItemKey, type VaultIndex } from './accounts.js';
import * as passkey from './passkey.js';
import { phraseToEntropy } from './phrase.js';
import { createLock, openLock, type ItemRecord } from './seal.js';
import { WalletSession } from './session.js';
import { createMemoryStore, getOrCreateDeviceKey } from './store.js';
import { createVault, VaultHolding, type VaultProof } from './vault.js';

const PIN = '593827';
const PHRASE = `${'test '.repeat(11)}junk`;
const OTHER_PHRASE = `${'abandon '.repeat(11)}about`;
const KEY = `${'0'.repeat(63)}1`;
const proof: VaultProof = { kind: 'pin', pin: PIN };
const cleanups: Array<() => void> = [];

function setup(store = createMemoryStore(), choice: 'local' | 'embedded' = 'local') {
  const session = new WalletSession<VaultHolding, ReturnType<typeof setTimeout>>({
    now: Date.now,
    setTimeout,
    clearTimeout,
  });
  cleanups.push(() => session.dispose());
  const vault = createVault({
    store,
    session,
    passkey,
    browser: {},
    enrollment: {
      rpName: 'Wallet',
      hostname: 'wallet.example',
      displayLabel: 'Wallet',
    },
    chainId: 125,
    clock: Date.now,
    custodyChoice: () => choice,
    read: async () => {
      throw new Error('READ_UNAVAILABLE');
    },
    confirm: () => true,
    fee: () => ({ maxFeePerGas: 30n, maxPriorityFeePerGas: 2n }),
  });
  return { vault, session, store };
}

afterEach(() => cleanups.splice(0).forEach((cleanup) => cleanup()));

async function firstAccount(vault: ReturnType<typeof createVault>) {
  await vault.restore(PHRASE, PIN);
  return (await vault.state()).accounts[0];
}

async function signs(vault: ReturnType<typeof createVault>, id: string, address: string) {
  const provider = await vault.provider(id);
  const text = 'Confirm this account';
  const signature = await provider.request({
    method: 'personal_sign',
    params: [hexlify(toUtf8Bytes(text)), address],
  });
  expect(verifyMessage(text, signature as string)).toBe(address);
  expect(await provider.request({ method: 'eth_accounts' })).toEqual([address]);
}

async function vault_derives_the_next_index_of_a_phrase() {
  const { vault, store } = setup();
  const first = await firstAccount(vault);
  const second = await vault.deriveNext(first.secretId);
  const entropy = phraseToEntropy(PHRASE);
  try {
    expect(second.address).toBe(await deriveAccount(entropy, 1));
  } finally {
    entropy.fill(0);
  }
  expect(second).toMatchObject({
    secretId: first.secretId,
    index: 1,
    path: "m/44'/60'/0'/0/1",
    name: 'Account 2',
    lastOfSecret: false,
  });
  const index = await store.get<VaultIndex>(VAULT_INDEX_KEY);
  expect(index!.secrets).toHaveLength(1);
  expect(index!.secrets[0].nextIndex).toBe(2);
  expect((await vault.state()).activeId).toBe(second.id);
  await signs(vault, second.id, second.address);
  await signs(vault, first.id, first.address);
}

async function vault_never_reuses_an_index_after_remove() {
  const { vault, store } = setup();
  const first = await firstAccount(vault);
  const second = await vault.deriveNext(first.secretId);
  expect(await vault.removeAccount(second.id, proof)).toEqual({
    removedSecret: false,
    vaultEmpty: false,
  });
  const restarted = setup(store);
  await restarted.vault.state();
  await restarted.vault.unlockPin(PIN);
  const third = await restarted.vault.deriveNext(first.secretId);
  expect(third.index).toBe(2);
  expect(third.address).not.toBe(second.address);
  expect(third.name).toBe('Account 3');
  await signs(restarted.vault, third.id, third.address);
}

async function vault_adds_a_second_phrase_beside_the_first() {
  const { vault } = setup();
  const first = await firstAccount(vault);
  const second = await vault.addPhrase({ phrase: OTHER_PHRASE }, 'Savings');
  expect(second.secretId).not.toBe(first.secretId);
  expect(second).toMatchObject({ name: 'Savings', index: 0, kind: 'phrase' });
  expect((await vault.state()).accounts.map((account) => account.id)).toEqual([
    first.id,
    second.id,
  ]);
  await signs(vault, first.id, first.address);
  await signs(vault, second.id, second.address);
  const generated = await vault.addPhrase({ generate: true });
  expect(generated.secretId).not.toBe(second.secretId);
  expect((await vault.showSecret(generated.secretId, proof)).value.split(' ')).toHaveLength(12);
}

async function vault_adds_an_imported_key_beside_a_phrase() {
  const { vault } = setup();
  const first = await firstAccount(vault);
  const key = await vault.addKey(KEY);
  expect(key).toMatchObject({
    kind: 'single-key',
    index: 0,
    path: null,
    name: 'Imported key 2',
    lastOfSecret: true,
  });
  expect((await vault.state()).accounts).toHaveLength(2);
  await signs(vault, first.id, first.address);
  await signs(vault, key.id, key.address);
  await expect(vault.deriveNext(key.secretId)).rejects.toMatchObject({
    code: 'NOT_A_PHRASE',
  });
}

async function vault_refuses_a_duplicate_address_with_its_account_id() {
  const { vault, store } = setup();
  const first = await firstAccount(vault);
  const before = await store.get(VAULT_INDEX_KEY);
  await expect(vault.addPhrase({ phrase: PHRASE })).rejects.toMatchObject({
    code: 'ACCOUNT_EXISTS',
    accountId: first.id,
  });
  expect(await store.get(VAULT_INDEX_KEY)).toEqual(before);
  let privateKey = '';
  await vault.withKey(first.id, (key) => {
    privateKey = hexlify(key);
  });
  await expect(vault.addKey(privateKey)).rejects.toMatchObject({
    code: 'ACCOUNT_EXISTS',
    accountId: first.id,
  });
  privateKey = '';
  expect(await store.get(VAULT_INDEX_KEY)).toEqual(before);
}

async function vault_refuses_add_while_locked() {
  const { vault, store } = setup();
  const first = await firstAccount(vault);
  vault.lock();
  const before = await store.get(VAULT_INDEX_KEY);
  for (const operation of [
    () => vault.addPhrase({ generate: true }),
    () => vault.addKey(KEY),
    () => vault.restore(OTHER_PHRASE, PIN, true, true),
    () => vault.importKey(KEY, PIN, true, true),
    () => vault.deriveNext(first.secretId),
    () => vault.rename(first.id, 'Savings'),
    () => vault.reorder([first.id]),
    () => vault.setHidden(first.id, true),
    () => vault.setActive(first.id),
  ])
    await expect(operation()).rejects.toMatchObject({ code: 'SESSION_LOCKED' });
  expect(await store.get(VAULT_INDEX_KEY)).toEqual(before);
}

async function vault_shows_the_secret_of_the_named_secret_only() {
  const { vault } = setup();
  const first = await firstAccount(vault);
  const second = await vault.addPhrase({ phrase: OTHER_PHRASE });
  const imported = await vault.addKey(KEY);
  const derived = await vault.deriveNext(first.secretId);
  expect(derived.secretId).toBe(first.secretId);
  for (const [id, kind, value] of [
    [first.secretId, 'phrase', PHRASE],
    [second.secretId, 'phrase', OTHER_PHRASE],
    [imported.secretId, 'single-key', `0x${KEY}`],
  ]) {
    expect(await vault.showSecret(id, proof)).toEqual({ kind, value });
  }
  await expect(
    vault.showSecret(first.secretId, { kind: 'pin', pin: '957382' })
  ).rejects.toMatchObject({ code: 'PIN_REFUSED' });
  await expect(vault.showSecret('missing', proof)).rejects.toMatchObject({
    code: 'SECRET_MISSING',
  });
}

async function vault_removing_the_last_account_of_a_phrase_removes_its_secret() {
  const { vault, store } = setup();
  const first = await firstAccount(vault);
  const second = await vault.deriveNext(first.secretId);
  const imported = await vault.addKey(KEY);
  expect(await vault.removeAccount(first.id, proof)).toEqual({
    removedSecret: false,
    vaultEmpty: false,
  });
  expect(await store.get(secretItemKey(first.secretId))).toBeDefined();
  expect(await vault.removeAccount(second.id, proof)).toEqual({
    removedSecret: true,
    vaultEmpty: false,
  });
  expect(await store.get(secretItemKey(first.secretId))).toBeUndefined();
  expect((await vault.state()).accounts.map((account) => account.id)).toEqual([imported.id]);
  expect(await store.get(secretItemKey(imported.secretId))).toBeDefined();
  await signs(vault, imported.id, imported.address);
}

async function vault_removing_the_last_account_resets_like_remove_today() {
  const { vault, store, session } = setup();
  const first = await firstAccount(vault);
  await expect(
    vault.removeAccount(first.id, { kind: 'pin', pin: '957382' })
  ).rejects.toMatchObject({ code: 'PIN_REFUSED' });
  expect(await vault.removeAccount(first.id, proof)).toEqual({
    removedSecret: true,
    vaultEmpty: true,
  });
  for (const key of [
    VAULT_INDEX_KEY,
    secretItemKey(first.secretId),
    'vault-device-lock',
    'device-key',
    'pin-attempts',
  ])
    expect(await store.get(key)).toBeUndefined();
  expect(session.state).toBe('locked');
  expect(await vault.state()).toMatchObject({
    accounts: [],
    activeId: null,
    hasWallet: false,
    address: null,
    kind: null,
  });
  const created = await vault.create(PIN);
  expect(created.phrase.split(' ')).toHaveLength(12);
  await signs(vault, created.account.id, created.account.address);
}

async function vault_rename_reorder_hide_persist_across_reload() {
  const { vault, store } = setup();
  const first = await firstAccount(vault);
  const second = await vault.deriveNext(first.secretId);
  const third = await vault.addKey(KEY);
  for (const name of ['', ' '.repeat(3), 'x'.repeat(25)])
    await expect(vault.rename(first.id, name)).rejects.toMatchObject({
      code: 'NAME_INVALID',
    });
  for (const ids of [
    [first.id],
    [first.id, first.id, third.id],
    [first.id, second.id, 'missing'],
  ])
    await expect(vault.reorder(ids)).rejects.toMatchObject({
      code: 'ORDER_INVALID',
    });
  await vault.rename(second.id, '  Savings  ');
  await vault.setHidden(first.id, true);
  await vault.reorder([third.id, second.id, first.id]);
  await vault.setActive(second.id);
  vault.lock();
  const restarted = setup(store);
  const state = await restarted.vault.state();
  expect(state.accounts.map((account) => account.id)).toEqual([third.id, second.id, first.id]);
  expect(state.accounts[1].name).toBe('Savings');
  expect(state.accounts[2].hidden).toBe(true);
  expect(state.activeId).toBe(second.id);
  expect(state.locked).toBe(true);
  await restarted.vault.unlockPin(PIN);
  await signs(restarted.vault, second.id, second.address);
}

async function legacyWallet() {
  const store = createMemoryStore();
  const device = await getOrCreateDeviceKey(store);
  const lock = await createLock(PIN, device);
  const opened = await openLock(lock, PIN, device);
  const bytes = phraseToEntropy(PHRASE);
  try {
    const address = await deriveAccount(bytes);
    const item = await opened.seal(bytes, 'phrase', address);
    const legacy = {
      id: hexlify(crypto.getRandomValues(new Uint8Array(16))),
      lock,
      address,
      kind: 'phrase' as const,
      item,
    };
    await store.put('vault-wallet', legacy);
    return { store, legacy };
  } finally {
    bytes.fill(0);
  }
}

async function migration_keeps_the_v1_item_bytes_and_address() {
  const { store, legacy } = await legacyWallet();
  const { vault } = setup(store);
  const state = await vault.state();
  expect(state.address).toBe(legacy.address);
  expect(state.locked).toBe(true);
  const index = await store.get<VaultIndex>(VAULT_INDEX_KEY);
  expect(index!.migratedFrom).toBe(1);
  expect(index!.secrets[0].itemContext).toBe(legacy.address);
  expect(await store.get(secretItemKey(index!.secrets[0].id))).toEqual(legacy.item);
  expect(await store.get('vault-wallet')).toBeUndefined();
  await vault.unlockPin(PIN);
  expect(await vault.showSecret(state.accounts[0].secretId, proof)).toEqual({
    kind: 'phrase',
    value: PHRASE,
  });
  await signs(vault, state.accounts[0].id, legacy.address);
  const next = await vault.deriveNext(state.accounts[0].secretId);
  expect(next.index).toBe(1);
}

async function migration_interrupted_before_the_write_repeats() {
  const { store, legacy } = await legacyWallet();
  const first = setup(store);
  first.session.dispose();
  expect(await store.get(VAULT_INDEX_KEY)).toBeUndefined();
  expect(await store.get('vault-wallet')).toEqual(legacy);
  const restarted = setup(store);
  expect(await restarted.vault.migrate()).toBe('done');
  expect(await restarted.vault.migrate()).toBe('none');
  const state = await restarted.vault.state();
  expect(state.accounts).toHaveLength(1);
  expect(state.address).toBe(legacy.address);
  expect(await store.get(secretItemKey(state.accounts[0].secretId))).toEqual(legacy.item);
}

async function migration_interrupted_after_the_write_finishes_the_delete() {
  const { store, legacy } = await legacyWallet();
  const first = setup(store);
  expect(await first.vault.migrate()).toBe('done');
  const committed = await store.get<VaultIndex>(VAULT_INDEX_KEY);
  await store.put('vault-wallet', legacy);
  first.session.dispose();
  const restarted = setup(store);
  expect(await restarted.vault.migrate()).toBe('resumed');
  expect(await store.get(VAULT_INDEX_KEY)).toEqual(committed);
  expect(await store.get('vault-wallet')).toBeUndefined();
  expect(await store.get(secretItemKey(committed!.secrets[0].id))).toEqual(legacy.item);
  await restarted.vault.unlockPin(PIN);
  await signs(restarted.vault, committed!.accounts[0].id, legacy.address);
}

async function migration_failure_keeps_v1_usable() {
  const { store, legacy } = await legacyWallet();
  await store.put(VAULT_INDEX_KEY, { version: 2 });
  const { vault } = setup(store);
  expect(await vault.migrate()).toBe('failed');
  const state = await vault.state();
  expect(state.migrationError).toMatchObject({ code: 'MIGRATION_FAILED' });
  expect(await store.get('vault-wallet')).toEqual(legacy);
  await vault.unlockPin(PIN);
  expect(await vault.showPhrase(proof, (phrase) => phrase)).toBe(PHRASE);
  await signs(vault, state.accounts[0].id, legacy.address);
  await expect(vault.addPhrase({ generate: true })).rejects.toMatchObject({
    code: 'MIGRATION_FAILED',
  });
  expect(await store.get('vault-wallet')).toEqual(legacy);
  await store.delete(VAULT_INDEX_KEY);
  expect(await vault.migrate()).toBe('done');
  expect((await vault.state()).address).toBe(legacy.address);
}

async function vault_migration_preserves_the_embedded_choice_and_shared_records() {
  const { store, legacy } = await legacyWallet();
  await store.put('vault-device-lock', { id: legacy.id, lock: legacy.lock });
  await store.put('pin-attempts', { failures: 1, lastFailure: 1 });
  await store.put('embedded-lock', { address: legacy.address, keys: [] });
  const saved = await Promise.all(
    ['device-key', 'vault-device-lock', 'pin-attempts', 'embedded-lock'].map((key) =>
      store.get(key)
    )
  );
  const { vault } = setup(store, 'embedded');
  expect((await vault.state()).activeId).toBeNull();
  expect(
    await Promise.all(
      ['device-key', 'vault-device-lock', 'pin-attempts', 'embedded-lock'].map((key) =>
        store.get(key)
      )
    )
  ).toEqual(saved);
  await vault.unlockPin(PIN);
  const [account] = (await vault.state()).accounts;
  expect(await vault.removeAccount(account.id, proof)).toEqual({
    removedSecret: true,
    vaultEmpty: true,
  });
  expect(await store.get('vault-device-lock')).toEqual(saved[1]);
  expect(await store.get('device-key')).toEqual(saved[0]);
}

async function vault_errors_keep_index_and_names_valid() {
  const { vault, store } = setup();
  const first = await firstAccount(vault);
  const index = (await store.get<VaultIndex>(VAULT_INDEX_KEY))!;
  await store.put(VAULT_INDEX_KEY, {
    ...index,
    secrets: index.secrets.map((secret) => ({ ...secret, nextIndex: 2 ** 31 })),
  });
  await expect(vault.deriveNext(first.secretId)).rejects.toMatchObject({
    code: 'INDEX_LIMIT',
  });
  await store.put(VAULT_INDEX_KEY, index);
  await expect(vault.setActive('missing')).rejects.toMatchObject({
    code: 'ACCOUNT_MISSING',
  });
  await expect(vault.deriveNext('missing')).rejects.toMatchObject({
    code: 'SECRET_MISSING',
  });
  await store.delete(secretItemKey(first.secretId));
  await expect(vault.showSecret(first.secretId, proof)).rejects.toMatchObject({
    code: 'SECRET_MISSING',
  });
}

async function vault_replaces_only_the_named_secret_and_preserves_other_accounts() {
  const { vault, store } = setup();
  const first = await firstAccount(vault);
  const derived = await vault.deriveNext(first.secretId);
  const imported = await vault.addKey(KEY);
  const shared = await store.get('vault-device-lock');
  const importedItem = await store.get(secretItemKey(imported.secretId));
  const replaced = await vault.replaceSecret(
    first.secretId,
    { phrase: OTHER_PHRASE },
    PIN,
    true
  );
  expect(replaced.id).toBe(first.id);
  expect(replaced.secretId).not.toBe(first.secretId);
  expect(await store.get(secretItemKey(first.secretId))).toBeUndefined();
  expect(await store.get(secretItemKey(imported.secretId))).toEqual(importedItem);
  expect(await store.get('vault-device-lock')).toEqual(shared);
  const accounts = (await vault.state()).accounts;
  expect(accounts.map((account) => account.id)).toEqual([first.id, derived.id, imported.id]);
  expect(accounts[1]).toMatchObject({
    index: 1,
    secretId: replaced.secretId,
    name: derived.name,
  });
  await signs(vault, accounts[1].id, accounts[1].address);
  await signs(vault, imported.id, imported.address);
  expect(await vault.showSecret(replaced.secretId, proof)).toEqual({
    kind: 'phrase',
    value: OTHER_PHRASE,
  });
}

async function vault_reset_replaces_all_secrets_and_the_embedded_device_lock() {
  const { vault, store } = setup();
  const first = await firstAccount(vault);
  const imported = await vault.addKey(KEY);
  await vault.ensureSessionLock(PIN);
  await vault.sealSession('identity', 'Device identity session');
  await store.put('embedded-lock', {
    address: first.address,
    keys: ['identity'],
  });
  const before = await store.get(VAULT_INDEX_KEY);
  vault.lock();
  await expect(
    vault.resetWithSecret({ phrase: OTHER_PHRASE }, '684729', false)
  ).rejects.toMatchObject({ code: 'REPLACEMENT_CONFIRMATION_REQUIRED' });
  expect(await store.get(VAULT_INDEX_KEY)).toEqual(before);
  const restored = await vault.resetWithSecret({ phrase: OTHER_PHRASE }, '684729', true);
  for (const key of [
    secretItemKey(first.secretId),
    secretItemKey(imported.secretId),
    'embedded-lock',
    'vault-session:identity',
  ])
    expect(await store.get(key)).toBeUndefined();
  expect((await vault.state()).accounts).toEqual([restored]);
  expect(restored.name).toBe('Account 1');
  await signs(vault, restored.id, restored.address);
  vault.lock();
  await expect(vault.unlockPin(PIN)).rejects.toMatchObject({
    code: 'PIN_REFUSED',
  });
  await vault.unlockPin('684729');
  await signs(vault, restored.id, restored.address);
}

for (const scenario of [
  vault_derives_the_next_index_of_a_phrase,
  vault_never_reuses_an_index_after_remove,
  vault_adds_a_second_phrase_beside_the_first,
  vault_adds_an_imported_key_beside_a_phrase,
  vault_refuses_a_duplicate_address_with_its_account_id,
  vault_refuses_add_while_locked,
  vault_shows_the_secret_of_the_named_secret_only,
  vault_removing_the_last_account_of_a_phrase_removes_its_secret,
  vault_removing_the_last_account_resets_like_remove_today,
  vault_rename_reorder_hide_persist_across_reload,
  migration_keeps_the_v1_item_bytes_and_address,
  migration_interrupted_before_the_write_repeats,
  migration_interrupted_after_the_write_finishes_the_delete,
  migration_failure_keeps_v1_usable,
  vault_migration_preserves_the_embedded_choice_and_shared_records,
  vault_errors_keep_index_and_names_valid,
  vault_replaces_only_the_named_secret_and_preserves_other_accounts,
  vault_reset_replaces_all_secrets_and_the_embedded_device_lock,
])
  test(scenario.name, scenario, 20000);
