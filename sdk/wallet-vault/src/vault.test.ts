import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { getBytes, hexlify, toUtf8Bytes, verifyMessage } from 'ethers';
import { afterEach, expect, test } from 'vitest';
import type { RequestArguments } from './ports.js';
import * as passkey from './passkey.js';
import { VAULT_INDEX_KEY, secretItemKey, type VaultIndex } from './accounts.js';
import { deriveAccount } from './account.js';
import { phraseToEntropy, validatePhrase } from './phrase.js';
import { openLock, type ItemRecord, type LockRecord } from './seal.js';
import { WalletSession } from './session.js';
import { createMemoryStore, type WalletStore } from './store.js';
import { createVault, VaultHolding, type VaultProof } from './vault.js';

const PIN = '593827';
const NEXT_PIN = '684729';
const WRONG_PIN = '957382';
const PHRASE = `${'test '.repeat(11)}junk`;
const ADDRESS = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';
const SINGLE_KEY = `${'0'.repeat(63)}1`;
const SINGLE_ADDRESS = '0x7E5F4552091A69125d5DfCb7b8C2659029395Bdf';
const MESSAGE = hexlify(toUtf8Bytes('Approve the device account'));
const PIN_PROOF: VaultProof = { kind: 'pin', pin: PIN };
const PASSKEY_PROOF: VaultProof = { kind: 'passkey' };
// Each scenario uses fresh vaults and the full PIN derivation cost.
const sessions: Array<WalletSession<VaultHolding, number>> = [];

afterEach(() => {
  for (const session of sessions.splice(0)) session.dispose();
});

class Clock {
  time = 0;
  sequence = 0;
  readonly timers = new Map<number, { at: number; callback: () => void }>();
  readonly now = () => this.time;
  readonly setTimeout = (callback: () => void, delay: number) => {
    const id = ++this.sequence;
    this.timers.set(id, { at: this.time + delay, callback });
    return id;
  };
  readonly clearTimeout = (id: number) => {
    this.timers.delete(id);
  };

  advance(milliseconds: number): void {
    const target = this.time + milliseconds;
    for (;;) {
      const next = [...this.timers].sort((a, b) => a[1].at - b[1].at)[0];
      if (!next || next[1].at > target) break;
      this.time = next[1].at;
      this.timers.delete(next[0]);
      next[1].callback();
    }
    this.time = target;
  }
}

class CredentialsDouble implements Pick<CredentialsContainer, 'create' | 'get'> {
  readonly createCalls: CredentialCreationOptions[] = [];
  readonly getCalls: CredentialRequestOptions[] = [];
  readonly outputs: ArrayBuffer[] = [];
  readonly secrets = new Map<string, CryptoKey>();
  cancelled = false;
  wrongId = false;

  private async answer(id: Uint8Array, extensions?: AuthenticationExtensionsClientInputs) {
    const secret = this.secrets.get(hexlify(id));
    if (!secret) return null;
    const { prf } = extensions as AuthenticationExtensionsClientInputs & {
      prf: { eval: { first: Uint8Array<ArrayBuffer> } };
    };
    const first = await crypto.subtle.sign('HMAC', secret, prf.eval.first);
    this.outputs.push(first);
    return {
      id: hexlify(id),
      type: 'public-key',
      rawId: new Uint8Array(this.wrongId ? [255] : id).buffer,
      getClientExtensionResults: () => ({
        prf: { enabled: true, results: { first } },
      }),
    };
  }

  async create(options: CredentialCreationOptions = {}): Promise<Credential | null> {
    this.createCalls.push(options);
    if (this.cancelled) throw new DOMException('CANCELLED', 'NotAllowedError');
    const id = crypto.getRandomValues(new Uint8Array(16));
    this.secrets.set(
      hexlify(id),
      await crypto.subtle.generateKey({ name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
    );
    return this.answer(id, options.publicKey?.extensions);
  }

  async get(options: CredentialRequestOptions = {}): Promise<Credential | null> {
    this.getCalls.push(options);
    if (this.cancelled) throw new DOMException('CANCELLED', 'NotAllowedError');
    const id = options.publicKey?.allowCredentials?.[0].id;
    if (!id) return null;
    const bytes = ArrayBuffer.isView(id)
      ? new Uint8Array(id.buffer, id.byteOffset, id.byteLength)
      : new Uint8Array(id);
    return this.answer(bytes, options.publicKey?.extensions);
  }
}

function setup(
  store = createMemoryStore(),
  clock = new Clock(),
  credentials = new CredentialsDouble()
) {
  const session = new WalletSession<VaultHolding, number>({
    now: clock.now,
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
    idleMinutes: 1,
  });
  sessions.push(session);
  const reads: RequestArguments[] = [];
  const approvals: string[] = [];
  const vault = createVault({
    store,
    session,
    passkey,
    browser: {
      credentials,
      PublicKeyCredential: {
        isUserVerifyingPlatformAuthenticatorAvailable: async () => true,
        getClientCapabilities: async () => ({ 'extension:prf': true }),
      },
    },
    enrollment: {
      rpName: 'Paxeer Wallet',
      hostname: 'wallet.example',
      displayLabel: 'Device wallet',
    },
    read: async (request) => {
      reads.push(request);
      throw new Error('READ_UNAVAILABLE');
    },
    confirm: (request) => {
      approvals.push(request.method);
      return true;
    },
    fee: () => ({ maxFeePerGas: 30n, maxPriorityFeePerGas: 2n }),
    chainId: 125,
    clock: clock.now,
  });
  return { vault, store, clock, session, credentials, reads, approvals };
}

async function signature(vault: ReturnType<typeof createVault>, address: string) {
  const provider = await vault.provider();
  const result = await provider.request({
    method: 'personal_sign',
    params: [MESSAGE, address],
  });
  expect(typeof result).toBe('string');
  expect(verifyMessage(getBytes(MESSAGE), result as string)).toBe(address);
  return provider;
}

async function vault_creates_a_wallet_and_opens_it_with_the_pin() {
  const { vault, store, reads, approvals } = setup();
  expect(await vault.state()).toEqual({
    hasWallet: false,
    accounts: [],
    activeId: null,
    address: null,
    kind: null,
    hasPasskey: false,
    locked: true,
    waitSeconds: 0,
  });
  const words = await vault.create();
  const longWords = await vault.create(24);
  expect(words.split(' ')).toHaveLength(12);
  expect(longWords.split(' ')).toHaveLength(24);
  expect(validatePhrase(words)).toBe(true);
  expect(validatePhrase(longWords)).toBe(true);
  expect(await store.get(VAULT_INDEX_KEY)).toBeUndefined();
  expect(await store.get('device-key')).toBeUndefined();
  await expect(vault.create(words, '123456')).rejects.toThrow('VAULT_REFUSED');
  expect((await vault.state()).hasWallet).toBe(false);
  await vault.create(words, PIN);
  const entropy = phraseToEntropy(words);
  const address = await deriveAccount(entropy);
  entropy.fill(0);
  expect(await vault.state()).toEqual({
    hasWallet: true,
    accounts: [
      expect.objectContaining({
        address,
        kind: 'phrase',
        index: 0,
        name: 'Account 1',
      }),
    ],
    activeId: expect.any(String),
    address,
    kind: 'phrase',
    hasPasskey: false,
    locked: false,
    waitSeconds: 0,
  });
  const index = (await store.get<VaultIndex>(VAULT_INDEX_KEY))!;
  const secret = index.secrets[0];
  const item = (await store.get<ItemRecord>(secretItemKey(secret.id)))!;
  const record = (await store.get<{ lock: LockRecord }>('vault-device-lock'))!;
  const device = await store.get<CryptoKey>('device-key');
  expect(index.accounts[0].address).toBe(address);
  expect(device?.extractable).toBe(false);
  const opened = await openLock(record.lock, PIN, device!);
  await opened.withItem(item, 'phrase', secret.id, (bytes) => {
    const expected = phraseToEntropy(words);
    expect(bytes).toEqual(expected);
    expected.fill(0);
  });
  await expect(opened.withItem(item, 'phrase', `${secret.id}:other`, () => {})).rejects.toThrow(
    'ITEM_REFUSED'
  );
  await signature(vault, address);
  vault.lock();
  await vault.unlockPin(PIN);
  await signature(vault, address);
  expect(reads).toEqual([]);
  expect(approvals).toEqual(['personal_sign', 'personal_sign']);
}

async function vault_erases_used_keys_and_invalidates_the_provider_on_lock() {
  const { vault, session, clock } = setup();
  await vault.restore(PHRASE, PIN);
  const provider = await signature(vault, ADDRESS);
  let retained: Uint8Array | undefined;
  await vault.withKey(async (key) => {
    retained = key;
    expect(key.some((byte) => byte !== 0)).toBe(true);
    await Promise.resolve();
  });
  expect(retained).toEqual(new Uint8Array(32));
  await expect(
    vault.withKey((key) => {
      retained = key;
      throw new Error('PRIVATE_CONTENT');
    })
  ).rejects.toThrow('VAULT_REFUSED');
  expect(retained).toEqual(new Uint8Array(32));
  const held = session.use((holding) => holding);
  vault.lock();
  expect(() => held.use(() => {})).toThrow('SESSION_LOCKED');
  expect((await vault.state()).address).toBe(ADDRESS);
  await expect(
    provider.request({ method: 'personal_sign', params: [MESSAGE, ADDRESS] })
  ).rejects.toMatchObject({ code: 4100 });
  await vault.unlockPin(PIN);
  await signature(vault, ADDRESS);
  clock.advance(60_000);
  expect((await vault.state()).locked).toBe(true);
  await expect(vault.withKey(() => {})).rejects.toThrow('SESSION_LOCKED');
}

async function vault_pin_wait_survives_restart_and_expires_at_its_deadline() {
  const { vault, store, clock } = setup();
  await vault.restore(PHRASE, PIN);
  vault.lock();
  for (let attempt = 0; attempt < 5; ++attempt) {
    await expect(vault.unlockPin(WRONG_PIN)).rejects.toThrow('PIN_REFUSED');
  }
  expect((await vault.state()).waitSeconds).toBe(30);
  const restarted = setup(store, clock);
  await expect(restarted.vault.unlockPin(PIN)).rejects.toThrow('PIN_WAITING');
  clock.advance(29_001);
  expect((await restarted.vault.state()).waitSeconds).toBe(1);
  clock.advance(999);
  await restarted.vault.unlockPin(PIN);
  expect((await restarted.vault.state()).waitSeconds).toBe(0);
  await signature(restarted.vault, ADDRESS);
  expect(restarted.reads).toEqual([]);
  expect(restarted.approvals).toEqual(['personal_sign']);
}

async function vault_restores_the_same_address_from_the_recovery_phrase() {
  const first = setup();
  await first.vault.restore(`  ${PHRASE.toUpperCase().replaceAll(' ', '\n')}  `, PIN);
  expect((await first.vault.state()).address).toBe(ADDRESS);
  await signature(first.vault, ADDRESS);
  first.vault.lock();
  const restarted = setup(first.store, first.clock);
  expect((await restarted.vault.state()).locked).toBe(true);
  await restarted.vault.unlockPin(PIN);
  await signature(restarted.vault, ADDRESS);
}

async function vault_restores_the_same_address_with_an_independent_pin() {
  const independent = setup();
  await independent.vault.restore(PHRASE, NEXT_PIN);
  await signature(independent.vault, ADDRESS);
}

async function vault_recovery_resets_the_pin_and_removes_the_passkey() {
  const first = setup();
  await first.vault.restore(PHRASE, PIN);
  first.vault.lock();
  await first.vault.addPasskey(PIN_PROOF);
  const before = await first.store.get(VAULT_INDEX_KEY);
  await expect(first.vault.resetWithSecret({ phrase: PHRASE }, '123456', true)).rejects.toThrow(
    'VAULT_REFUSED'
  );
  expect(await first.store.get(VAULT_INDEX_KEY)).toEqual(before);
  await first.vault.resetWithSecret({ phrase: PHRASE }, NEXT_PIN, true);
  expect((await first.vault.state()).hasPasskey).toBe(false);
  first.vault.lock();
  await expect(first.vault.unlockPin(PIN)).rejects.toThrow('PIN_REFUSED');
  await first.vault.unlockPin(NEXT_PIN);
  await signature(first.vault, ADDRESS);
}

async function vault_recovery_requires_confirmation_before_replacing_another_wallet() {
  const first = setup();
  await first.vault.restore(PHRASE, NEXT_PIN);
  const provider = await signature(first.vault, ADDRESS);
  const otherPhrase = await independentPhrase();
  const saved = await first.store.get(VAULT_INDEX_KEY);
  await expect(
    first.vault.resetWithSecret({ phrase: otherPhrase }, PIN, false)
  ).rejects.toThrow('REPLACEMENT_CONFIRMATION_REQUIRED');
  expect(await first.store.get(VAULT_INDEX_KEY)).toEqual(saved);
  await first.vault.resetWithSecret({ phrase: otherPhrase }, PIN, true);
  expect((await first.vault.state()).address).not.toBe(ADDRESS);
  await expect(
    provider.request({ method: 'personal_sign', params: [MESSAGE, ADDRESS] })
  ).rejects.toMatchObject({ code: 4100 });
}

async function independentPhrase() {
  return setup().vault.create(24);
}

async function vault_imports_a_single_key_and_has_no_phrase_to_show(prefix: string) {
  const { vault, store, session, clock } = setup();
  for (const invalid of [
    '',
    'a'.repeat(63),
    'a'.repeat(65),
    'g'.repeat(64),
    '0'.repeat(64),
    'f'.repeat(64),
  ]) {
    await expect(vault.importKey(invalid, PIN)).rejects.toThrow('VAULT_REFUSED');
    expect((await vault.state()).hasWallet).toBe(false);
  }
  await vault.importKey(`${prefix}${SINGLE_KEY}`, PIN);
  expect(await vault.state()).toMatchObject({
    address: SINGLE_ADDRESS,
    kind: 'single-key',
    locked: false,
  });
  let calls = 0;
  await expect(
    vault.showPhrase(PIN_PROOF, () => {
      ++calls;
    })
  ).rejects.toThrow('PHRASE_UNAVAILABLE');
  expect(calls).toBe(0);
  await vault.showKey(PIN_PROOF, (key) => {
    expect(key).toBe(`0x${SINGLE_KEY}`);
    ++calls;
  });
  await expect(
    vault.showKey({ kind: 'pin', pin: WRONG_PIN }, () => {
      ++calls;
    })
  ).rejects.toThrow('PIN_REFUSED');
  expect(calls).toBe(1);
  await signature(vault, SINGLE_ADDRESS);
  let retained: Uint8Array | undefined;
  await vault.withKey((key) => {
    retained = key;
    expect(hexlify(key)).toBe(`0x${SINGLE_KEY}`);
  });
  expect(retained).toEqual(new Uint8Array(32));
  vault.lock();
  const restarted = setup(store, clock);
  await restarted.vault.unlockPin(PIN);
  await signature(restarted.vault, SINGLE_ADDRESS);
  session.dispose();
  restarted.session.dispose();
}

async function vault_shows_the_phrase_only_after_a_new_proof() {
  const { vault, session } = setup();
  await vault.restore(PHRASE, PIN);
  let calls = 0;
  const view = async (words: string) => {
    ++calls;
    await Promise.resolve();
    expect(words).toBe(PHRASE);
    return words.split(' ').length;
  };
  await expect(vault.showPhrase(undefined as unknown as VaultProof, view)).rejects.toThrow(
    'PROOF_REQUIRED'
  );
  await expect(vault.showPhrase({ kind: 'pin', pin: WRONG_PIN }, view)).rejects.toThrow(
    'PIN_REFUSED'
  );
  expect(calls).toBe(0);
  expect(await vault.showPhrase(PIN_PROOF, view)).toBe(12);
  expect(calls).toBe(1);
  await expect(vault.showPhrase(undefined as unknown as VaultProof, view)).rejects.toThrow(
    'PROOF_REQUIRED'
  );
  expect(calls).toBe(1);
  await expect(vault.showKey(PIN_PROOF, () => {})).rejects.toThrow('KEY_UNAVAILABLE');
  await expect(
    vault.showPhrase(PIN_PROOF, () => {
      throw new Error(PHRASE);
    })
  ).rejects.toMatchObject({ message: 'VAULT_REFUSED', code: 'VAULT_REFUSED' });
  session.dispose();
}

async function vault_refuses_security_changes_without_a_new_proof() {
  const { vault } = setup();
  await vault.restore(PHRASE, PIN);
  for (const action of [
    () => vault.changePin({ kind: 'pin', pin: WRONG_PIN }, NEXT_PIN),
    () => vault.addPasskey({ kind: 'pin', pin: WRONG_PIN }),
    () => vault.removePasskey({ kind: 'pin', pin: WRONG_PIN }),
    () => vault.remove({ kind: 'pin', pin: WRONG_PIN }),
  ]) {
    await expect(action()).rejects.toThrow('PIN_REFUSED');
  }
  expect((await vault.state()).hasWallet).toBe(true);
  expect((await vault.state()).hasPasskey).toBe(false);
}

async function vault_pin_change_rejects_the_old_pin_and_requires_the_new_proof() {
  const { vault } = setup();
  await vault.restore(PHRASE, PIN);
  const view = (words: string) => {
    expect(words).toBe(PHRASE);
    return words.split(' ').length;
  };
  await vault.changePin(PIN_PROOF, NEXT_PIN);
  expect((await vault.state()).locked).toBe(true);
  await expect(vault.unlockPin(PIN)).rejects.toThrow('PIN_REFUSED');
  await vault.unlockPin(NEXT_PIN);
  expect(await vault.showPhrase({ kind: 'pin', pin: NEXT_PIN }, view)).toBe(12);
  vault.lock();
  expect(await vault.showPhrase({ kind: 'pin', pin: NEXT_PIN }, view)).toBe(12);
  expect((await vault.state()).locked).toBe(true);
}

async function vault_passkey_enrollment_can_be_cancelled_without_changing_the_wallet() {
  const { vault, store, credentials } = setup();
  await vault.restore(PHRASE, PIN);
  await expect(vault.unlockPasskey()).rejects.toThrow('PASSKEY_MISSING');
  credentials.cancelled = true;
  const original = await store.get(VAULT_INDEX_KEY);
  await expect(vault.addPasskey(PIN_PROOF)).rejects.toThrow('CANCELLED');
  expect(await store.get(VAULT_INDEX_KEY)).toEqual(original);
  credentials.cancelled = false;
  await vault.addPasskey(PIN_PROOF);
  expect(await vault.state()).toMatchObject({ hasPasskey: true, locked: true });
  expect(credentials.createCalls).toHaveLength(2);
}

async function vault_passkey_proof_refuses_cancellation_and_the_wrong_credential() {
  const { vault, store, clock, credentials } = setup();
  await vault.restore(PHRASE, PIN);
  await vault.addPasskey(PIN_PROOF);
  const restarted = setup(store, clock, credentials);
  credentials.cancelled = true;
  await expect(restarted.vault.unlockPasskey()).rejects.toThrow('CANCELLED');
  expect((await restarted.vault.state()).locked).toBe(true);
  credentials.cancelled = false;
  credentials.wrongId = true;
  await expect(restarted.vault.unlockPasskey()).rejects.toThrow('REFUSED');
  await expect(restarted.vault.checkProof(PASSKEY_PROOF)).rejects.toThrow('REFUSED');
  expect((await restarted.vault.state()).locked).toBe(true);
  credentials.wrongId = false;
  await expect(restarted.vault.checkProof({ kind: 'pin', pin: WRONG_PIN })).rejects.toThrow(
    'PIN_REFUSED'
  );
  expect(await restarted.vault.pinAttemptsRemaining()).toBe(4);
  await restarted.vault.checkProof(PASSKEY_PROOF);
  expect((await restarted.vault.state()).locked).toBe(true);
  expect(await restarted.vault.pinAttemptsRemaining()).toBe(5);
  await restarted.vault.unlockPasskey();
  await signature(restarted.vault, ADDRESS);
  const proofCalls = credentials.getCalls.length;
  await restarted.vault.showPhrase(PASSKEY_PROOF, (words) => expect(words).toBe(PHRASE));
  expect(credentials.getCalls).toHaveLength(proofCalls + 1);
  for (const output of credentials.outputs)
    expect(new Uint8Array(output)).toEqual(new Uint8Array(32));
}

async function vault_passkey_slot_opens_the_wallet_and_its_removal_leaves_the_pin() {
  const { vault, store, clock, credentials } = setup();
  await vault.restore(PHRASE, PIN);
  await vault.addPasskey(PIN_PROOF);
  const restarted = setup(store, clock, credentials);
  await restarted.vault.unlockPasskey();
  const proofCalls = credentials.getCalls.length;
  await restarted.vault.showPhrase(PASSKEY_PROOF, (words) => expect(words).toBe(PHRASE));
  expect(credentials.getCalls).toHaveLength(proofCalls + 1);
  await restarted.vault.changePin(PASSKEY_PROOF, NEXT_PIN);
  expect(credentials.getCalls).toHaveLength(proofCalls + 2);
  await restarted.vault.unlockPasskey();
  await signature(restarted.vault, ADDRESS);
  const oldSlot = await store.get<{
    passkey: { id: string };
    lock: LockRecord;
  }>('vault-device-lock');
  await restarted.vault.addPasskey(PASSKEY_PROOF);
  const nextSlot = await store.get<{
    passkey: { id: string };
    lock: LockRecord;
  }>('vault-device-lock');
  expect(nextSlot!.passkey.id).not.toBe(oldSlot!.passkey.id);
  expect(nextSlot!.lock.slots).toHaveLength(2);
  expect(nextSlot!.lock.slots.some((entry) => entry.id === oldSlot!.passkey.id)).toBe(false);
  await restarted.vault.unlockPasskey();
  const count = credentials.getCalls.length;
  credentials.cancelled = true;
  await expect(restarted.vault.removePasskey(PASSKEY_PROOF)).rejects.toThrow('CANCELLED');
  expect((await restarted.vault.state()).hasPasskey).toBe(true);
  credentials.cancelled = false;
  await restarted.vault.removePasskey(PASSKEY_PROOF);
  expect(credentials.getCalls).toHaveLength(count + 2);
  expect(await restarted.vault.state()).toMatchObject({
    hasPasskey: false,
    locked: true,
  });
  const without = await store.get<{ lock: LockRecord; passkey?: unknown }>('vault-device-lock');
  expect(without!.passkey).toBeUndefined();
  expect(without!.lock.slots.map((entry) => entry.kind)).toEqual(['pin']);
  await expect(restarted.vault.unlockPasskey()).rejects.toThrow('PASSKEY_MISSING');
  await expect(restarted.vault.unlockPin(PIN)).rejects.toThrow('PIN_REFUSED');
  await restarted.vault.unlockPin(NEXT_PIN);
  await signature(restarted.vault, ADDRESS);
  for (const output of credentials.outputs)
    expect(new Uint8Array(output)).toEqual(new Uint8Array(32));
}

async function vault_removal_deletes_item_lock_counter_and_device_key(
  proofKind: 'pin' | 'passkey'
) {
  const { vault, store, session, credentials } = setup();
  await vault.restore(PHRASE, PIN);
  if (proofKind === 'passkey') await vault.addPasskey(PIN_PROOF);
  await vault.unlockPin(PIN);
  const holding = session.use((value) => value);
  const device = await store.get<CryptoKey>('device-key');
  const record = await store.get(VAULT_INDEX_KEY);
  expect(record).toBeDefined();
  expect(await store.get('pin-attempts')).toEqual({
    failures: 0,
    lastFailure: 0,
  });
  await expect(vault.remove(undefined as unknown as VaultProof)).rejects.toThrow(
    'PROOF_REQUIRED'
  );
  expect(await store.get(VAULT_INDEX_KEY)).toEqual(record);
  const count = credentials.getCalls.length;
  await vault.remove(proofKind === 'pin' ? PIN_PROOF : PASSKEY_PROOF);
  if (proofKind === 'passkey') expect(credentials.getCalls).toHaveLength(count + 1);
  expect(await store.get(VAULT_INDEX_KEY)).toBeUndefined();
  expect(await store.get('pin-attempts')).toBeUndefined();
  expect(await store.get('device-key')).toBeUndefined();
  expect(() => holding.use(() => {})).toThrow('SESSION_LOCKED');
  expect(await vault.state()).toEqual({
    hasWallet: false,
    accounts: [],
    activeId: null,
    address: null,
    kind: null,
    hasPasskey: false,
    locked: true,
    waitSeconds: 0,
  });
  await expect(vault.unlockPin(PIN)).rejects.toThrow('WALLET_MISSING');
  await vault.importKey(SINGLE_KEY, NEXT_PIN);
  const next = await store.get<CryptoKey>('device-key');
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    device!,
    new Uint8Array([1])
  );
  await expect(
    crypto.subtle.decrypt({ name: 'AES-GCM', iv }, next!, ciphertext)
  ).rejects.toThrow();
  await signature(vault, SINGLE_ADDRESS);
  session.dispose();
}

async function vault_adds_wallets_without_replacing_the_first() {
  const { vault, store, session } = setup();
  await vault.restore(PHRASE, PIN);
  const before = await store.get(VAULT_INDEX_KEY);
  for (const action of [() => vault.create(), () => vault.create(PHRASE, NEXT_PIN)]) {
    await expect(action()).rejects.toThrow('WALLET_EXISTS');
    expect(await store.get(VAULT_INDEX_KEY)).toEqual(before);
  }
  await vault.importKey(SINGLE_KEY, NEXT_PIN);
  expect((await vault.state()).accounts.map((account) => account.address)).toEqual([
    ADDRESS,
    SINGLE_ADDRESS,
  ]);
  await vault.setActive((await vault.state()).accounts[0].id);
  await signature(vault, ADDRESS);
  vault.lock();
  await expect(vault.create(24)).rejects.toThrow('WALLET_EXISTS');
  await expect(vault.restore(await independentPhrase(), PIN)).rejects.toThrow('SESSION_LOCKED');
  await vault.unlockPin(PIN);
  await signature(vault, ADDRESS);
  const shared: WalletStore = createMemoryStore();
  const first = setup(shared);
  const second = setup(shared);
  const results = await Promise.allSettled([
    first.vault.restore(PHRASE, PIN),
    second.vault.importKey(SINGLE_KEY, NEXT_PIN),
  ]);
  expect(results[0].status).toBe('fulfilled');
  expect(results[1]).toMatchObject({
    status: 'rejected',
    reason: { code: 'SESSION_LOCKED' },
  });
  expect((await first.vault.state()).address).toBe(ADDRESS);
  session.dispose();
  first.session.dispose();
  second.session.dispose();
}

function v2_names_no_page_storage_no_network_call_and_no_console_output() {
  const directory = join(__dirname);
  const files: string[] = [];
  function visit(path: string) {
    for (const entry of readdirSync(path, { withFileTypes: true })) {
      const child = join(path, entry.name);
      if (entry.isDirectory()) {
        if (entry.name !== 'legacy') visit(child);
      } else if (!/\.(?:test|spec)\.[^.]+$/.test(entry.name)) files.push(child);
    }
  }
  visit(directory);
  expect(files.some((file) => file.endsWith('/vault.ts'))).toBe(true);
  expect(files.length).toBeGreaterThanOrEqual(10);
  for (const file of files) {
    const source = readFileSync(file, 'utf8');
    expect(source, file).not.toMatch(
      /localStorage|sessionStorage|XMLHttpRequest|WebSocket|sendBeacon|console/
    );
    expect(source, file).not.toMatch(/\bfetch\s*(?:\?\.)?\s*\(/);
  }
}

test(
  vault_creates_a_wallet_and_opens_it_with_the_pin.name,
  vault_creates_a_wallet_and_opens_it_with_the_pin
);
test(
  vault_erases_used_keys_and_invalidates_the_provider_on_lock.name,
  vault_erases_used_keys_and_invalidates_the_provider_on_lock
);
test(
  vault_pin_wait_survives_restart_and_expires_at_its_deadline.name,
  vault_pin_wait_survives_restart_and_expires_at_its_deadline
);
test(
  vault_restores_the_same_address_from_the_recovery_phrase.name,
  vault_restores_the_same_address_from_the_recovery_phrase
);
test(
  vault_restores_the_same_address_with_an_independent_pin.name,
  vault_restores_the_same_address_with_an_independent_pin
);
test(
  vault_recovery_resets_the_pin_and_removes_the_passkey.name,
  vault_recovery_resets_the_pin_and_removes_the_passkey
);
test(
  vault_recovery_requires_confirmation_before_replacing_another_wallet.name,
  vault_recovery_requires_confirmation_before_replacing_another_wallet
);
test.each(['', '0x'])(
  `${vault_imports_a_single_key_and_has_no_phrase_to_show.name} (prefix: '%s')`,
  (prefix) => vault_imports_a_single_key_and_has_no_phrase_to_show(prefix)
);
test(
  vault_shows_the_phrase_only_after_a_new_proof.name,
  vault_shows_the_phrase_only_after_a_new_proof
);
test(
  vault_refuses_security_changes_without_a_new_proof.name,
  vault_refuses_security_changes_without_a_new_proof
);
test(
  vault_pin_change_rejects_the_old_pin_and_requires_the_new_proof.name,
  vault_pin_change_rejects_the_old_pin_and_requires_the_new_proof
);
test(
  vault_passkey_enrollment_can_be_cancelled_without_changing_the_wallet.name,
  vault_passkey_enrollment_can_be_cancelled_without_changing_the_wallet
);
test(
  vault_passkey_proof_refuses_cancellation_and_the_wrong_credential.name,
  vault_passkey_proof_refuses_cancellation_and_the_wrong_credential
);
test(
  vault_passkey_slot_opens_the_wallet_and_its_removal_leaves_the_pin.name,
  vault_passkey_slot_opens_the_wallet_and_its_removal_leaves_the_pin
);
test.each(['pin', 'passkey'] as const)(
  `${vault_removal_deletes_item_lock_counter_and_device_key.name} (%s)`,
  (proofKind) => vault_removal_deletes_item_lock_counter_and_device_key(proofKind)
);
test(
  vault_adds_wallets_without_replacing_the_first.name,
  vault_adds_wallets_without_replacing_the_first
);
test(
  v2_names_no_page_storage_no_network_call_and_no_console_output.name,
  v2_names_no_page_storage_no_network_call_and_no_console_output
);

async function vault_pin_format_belongs_to_the_shared_lock_and_survives_restart() {
  const { vault, store, session, clock } = setup();
  await vault.restore(PHRASE, PIN);
  await vault.deriveNext((await vault.state()).accounts[0].secretId);
  await vault.addKey(SINGLE_KEY);
  for (const account of (await vault.state()).accounts) {
    await vault.setActive(account.id);
    expect(await vault.storedPinLength()).toBe(6);
  }
  await vault.changePin(PIN_PROOF, '59382746');
  expect(await vault.storedPinLength()).toBe(8);
  const restarted = setup(store, clock);
  expect(await restarted.vault.storedPinLength()).toBe(8);
  await expect(restarted.vault.checkProof(PIN_PROOF)).rejects.toThrow('PIN_REFUSED');
  await restarted.vault.checkProof({ kind: 'pin', pin: '59382746' });
  expect((await restarted.vault.state()).locked).toBe(true);
  const record = (await store.get<{
    pinLength?: number;
    lock: LockRecord;
    id: string;
  }>('vault-device-lock'))!;
  const { pinLength: _length, ...legacy } = record;
  await store.put('vault-device-lock', legacy);
  expect(await restarted.vault.storedPinLength()).toBeNull();
  await restarted.vault.changePin({ kind: 'pin', pin: '59382746' }, NEXT_PIN);
  expect(await restarted.vault.storedPinLength()).toBe(6);
  session.dispose();
  restarted.session.dispose();
}

async function vault_proof_checks_leave_the_session_and_its_deadline_unchanged() {
  const { vault, session, clock, store } = setup();
  await vault.restore(PHRASE, PIN);
  const holding = session.use((value) => value);
  clock.advance(59_999);
  await vault.checkProof(PIN_PROOF);
  expect(session.use((value) => value)).toBe(holding);
  await expect(vault.checkProof({ kind: 'pin', pin: WRONG_PIN })).rejects.toThrow(
    'PIN_REFUSED'
  );
  expect(session.use((value) => value)).toBe(holding);
  clock.advance(1);
  expect(session.state).toBe('locked');
  await vault.checkProof(PIN_PROOF);
  expect(session.state).toBe('locked');
  await expect(vault.withKey(() => {})).rejects.toThrow('SESSION_LOCKED');
  expect(await vault.pinAttemptsRemaining()).toBe(5);
  await store.delete('device-key');
  await expect(vault.checkProof(PIN_PROOF)).rejects.toThrow('VAULT_REFUSED');
  expect(await store.get('device-key')).toBeUndefined();
  session.dispose();
}

test(
  vault_pin_format_belongs_to_the_shared_lock_and_survives_restart.name,
  vault_pin_format_belongs_to_the_shared_lock_and_survives_restart
);
test(
  vault_proof_checks_leave_the_session_and_its_deadline_unchanged.name,
  vault_proof_checks_leave_the_session_and_its_deadline_unchanged
);
