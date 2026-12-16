// @vitest-environment jsdom
import { webcrypto } from 'node:crypto';
import { act, useLayoutEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Session } from '@supabase/supabase-js';
import { ethers } from 'ethers';
import type { CustodyMode } from '@/domains/shell';
import { createLocalWalletEngine, type LocalWalletEnvironment } from '@/lib/wallet/local';
import type { SessionChannel } from '@/lib/wallet/v2/session';
import { createMemoryStore, type StoreEntry, type WalletStore } from '@/lib/wallet/v2/store';
import { custodyChoiceRepository } from '@/platform/storage/repositories';
import type { WalletConfig } from './config';
import { IdentitySession, type IdentityOptions } from './identity';
import { createIdentityStorage, type IdentityStorage } from './identity-store';
import { identityStorageKey } from './session';
import {
  WalletProvider,
  useWallet,
  useWalletState,
  type WalletContextValue,
  type WalletState,
} from './WalletProvider';
import {
  ACCESS_TOKEN,
  EMAIL,
  EMAIL_CODE,
  loadConstructions,
  startGateway,
  type TestGateway,
} from './test/gateway';
import { announceInjected, INJECTED_UUID } from './test/injected';

const PIN = '593827';
const PHRASE = `${'test '.repeat(11)}junk`;
const OTHER_PHRASE = `${'abandon '.repeat(11)}about`;
const ADDRESS = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';
const SINGLE_KEY = `${'0'.repeat(63)}1`;
const SINGLE_ADDRESS = '0x7E5F4552091A69125d5DfCb7b8C2659029395Bdf';
const REFUSED_KEY = `${'a'.repeat(63)}z`;
const SIGNED_IN = {
  access_token: ACCESS_TOKEN,
  refresh_token: 'renewal',
  token_type: 'bearer',
  expires_in: 3600,
  user: {
    id: 'holder',
    email: EMAIL,
    app_metadata: {},
    user_metadata: {},
    aud: 'authenticated',
    created_at: '',
  },
} satisfies Session;

function signal() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

class ObservedStore implements WalletStore {
  private readonly memory = createMemoryStore();
  private readonly keys = new Set<string>();
  private nextRead?: { enter: () => void; released: Promise<void> };
  readonly writes: StoreEntry[] = [];

  pauseWalletRead() {
    const entered = signal();
    const released = signal();
    this.nextRead = { enter: entered.resolve, released: released.promise };
    return { entered: entered.promise, release: released.resolve };
  }

  async get<T>(key: string): Promise<T | undefined> {
    if (key === 'vault-index' && this.nextRead) {
      const pause = this.nextRead;
      this.nextRead = undefined;
      pause.enter();
      await pause.released;
    }
    return this.memory.get<T>(key);
  }

  async put<T>(key: string, value: T): Promise<void> {
    await this.write([[key, value]]);
  }

  async write(entries: readonly StoreEntry[]): Promise<void> {
    await this.memory.write(entries);
    for (const [key, value] of entries) {
      if (value === undefined) this.keys.delete(key);
      else this.keys.add(key);
      this.writes.push([key, structuredClone(value)]);
    }
  }

  async delete(key: string): Promise<void> {
    await this.memory.delete(key);
    this.keys.delete(key);
  }

  async compareAndWrite(
    key: string,
    expected: string | undefined,
    entries: readonly StoreEntry[]
  ): Promise<boolean> {
    const matched = await this.memory.compareAndWrite!(key, expected, entries);
    if (matched)
      for (const [entryKey, value] of entries) {
        if (value === undefined) this.keys.delete(entryKey);
        else this.keys.add(entryKey);
        this.writes.push([entryKey, structuredClone(value)]);
      }
    return matched;
  }

  async entries(): Promise<StoreEntry[]> {
    return Promise.all([...this.keys].map(async (key) => [key, await this.get(key)] as const));
  }
}

class PageStorage implements IdentityStorage {
  readonly values = new Map<string, string>();
  getItem(key: string) {
    return this.values.get(key) ?? null;
  }
  setItem(key: string, value: string) {
    this.values.set(key, value);
  }
  removeItem(key: string) {
    this.values.delete(key);
  }
}

class IdentityDouble extends IdentitySession {
  constructor(
    config: WalletConfig,
    readonly storage: IdentityStorage
  ) {
    super(
      IdentitySession.create(config, { persistSession: false, detectSessionInUrl: false }).client
    );
  }
  override async session(): Promise<Session | null> {
    const value = await this.storage.getItem(identityStorageKey(gateway.config));
    return value === null ? null : (JSON.parse(value) as Session);
  }
  override async sendEmailCode(email: string) {
    if (email !== EMAIL) throw new Error('EMAIL_REFUSED');
  }
  override async verifyEmailCode(email: string, code: string) {
    if (email !== EMAIL || code !== EMAIL_CODE) throw new Error('EMAIL_CODE_REFUSED');
    await this.storage.setItem(identityStorageKey(gateway.config), JSON.stringify(SIGNED_IN));
    return { id: SIGNED_IN.user.id, email };
  }
}

class BrowserChannel extends EventTarget implements SessionChannel {
  static readonly opened = new Set<BrowserChannel>();
  constructor(readonly name: string) {
    super();
    BrowserChannel.opened.add(this);
  }
  postMessage(message: unknown) {
    for (const channel of BrowserChannel.opened) {
      if (channel !== this && channel.name === this.name)
        channel.dispatchEvent(new MessageEvent('message', { data: structuredClone(message) }));
    }
  }
  close() {
    BrowserChannel.opened.delete(this);
  }
}

class BrowserWindow extends EventTarget {
  readonly BroadcastChannel = BrowserChannel;
}
class BrowserDocument extends EventTarget {
  hidden = false;
}

let gateway: TestGateway;
let root: Root | null;
let container: HTMLDivElement;
let current: WalletContextValue | null;
let facade: WalletState | null;
let store: ObservedStore;
let page: PageStorage;
let environment: LocalWalletEnvironment;
let clients: IdentityDouble[];
let modes: Array<CustodyMode | null>;
let locks: number;
let stopInjected: (() => void) | undefined;
let nativeSetItem: Storage['setItem'];
let storageWrites: Array<{ key: string; value: string }>;

function Probe() {
  const value = useWallet();
  const state = useWalletState();
  useLayoutEffect(() => {
    current = value;
    facade = state;
    modes.push(value.mode);
  });
  return null;
}

function wallet(): WalletContextValue {
  if (!current) throw new Error('CONTEXT_MISSING');
  return current;
}

const createIdentity = (config: WalletConfig, options: IdentityOptions = {}) => {
  if (!options.storage) throw new Error('IDENTITY_STORAGE_REQUIRED');
  const client = new IdentityDouble(config, options.storage);
  clients.push(client);
  return client;
};

async function seedDevice(embeddedLock = false) {
  const device = createLocalWalletEngine(environment, {
    chainId: 125,
    read: async () => {
      throw new Error('READ_UNAVAILABLE');
    },
    fee: () => ({ maxFeePerGas: 30n, maxPriorityFeePerGas: 2n }),
    confirm: () => true,
  });
  try {
    const vault = await device.vault();
    await vault.create(PHRASE, PIN);
    if (embeddedLock) {
      page.setItem(identityStorageKey(gateway.config), JSON.stringify(SIGNED_IN));
      const storage = createIdentityStorage(page, { store, vault });
      await storage.enableLock(
        PIN,
        identityStorageKey(gateway.config),
        loadConstructions().address
      );
      custodyChoiceRepository.write('embedded');
    }
  } finally {
    device.session.lock();
    await device.flush();
    device.session.dispose();
  }
}

async function mount() {
  await act(async () => {
    root = createRoot(container);
    root.render(
      <WalletProvider
        config={gateway.config}
        createIdentity={createIdentity}
        identityStorage={page}
        eventTarget={environment.window}
        local={environment}
        localOnLock={() => {
          ++locks;
        }}
        confirm={() => true}
      >
        <Probe />
      </WalletProvider>
    );
  });
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(current).not.toBeNull();
    expect(current?.status).not.toBe('loading');
    expect(current?.status).not.toBe('connecting');
  });
}

async function openSession(mode: 'embedded' | 'injected', withDevice = true) {
  if (withDevice) await seedDevice(mode === 'embedded');
  if (mode === 'injected') stopInjected = announceInjected(environment.window!).stop;
  await mount();
  await act(async () => {
    if (mode === 'injected') await wallet().connectInjected(INJECTED_UUID);
    else if (withDevice) await wallet().unlockEmbeddedPin(PIN);
    else {
      await wallet().sendEmailCode(EMAIL);
      await wallet().verifyEmailCode(EMAIL, EMAIL_CODE);
    }
  });
  expect(wallet().mode).toBe(mode);
  expect(wallet().status).toBe('ready');
  expect(wallet().wallet).not.toBeNull();
  expect(wallet().localState.locked).toBe(mode !== 'embedded' || !withDevice);
  if (mode === 'embedded' && withDevice) {
    expect(wallet().localSession).toBeNull();
    expect(wallet().localState.accounts).toHaveLength(1);
    expect(wallet().localState.activeId).toBeNull();
    expect(wallet().localState.locked).toBe(false);
  } else {
    expect(wallet().localSession?.snapshot.locked).toBe(withDevice ? true : undefined);
  }
  if (mode === 'embedded') expect(await clients.at(-1)!.gatewayToken()).toBe(ACCESS_TOKEN);
}

function snapshot() {
  const value = wallet();
  return {
    mode: value.mode,
    status: value.status,
    chainId: value.chainId,
    address: value.address,
    identity: value.identity,
    wallet: value.wallet,
    account: facade?.activeAccount,
    localState: value.localState,
    localSession: value.localSession?.snapshot,
    embeddedSession: value.embeddedSession?.snapshot,
    choice: custodyChoiceRepository.read(),
    savedChoice: localStorage.getItem(custodyChoiceRepository.registration.key),
    choiceWrites: storageWrites.filter(
      (entry) => entry.key === custodyChoiceRepository.registration.key
    ),
    locks,
  };
}

function expectUnchanged(before: ReturnType<typeof snapshot>) {
  expect(snapshot()).toEqual(before);
  expect(wallet().wallet).toBe(before.wallet);
  expect(wallet().identity).toBe(before.identity);
  expect(facade?.activeAccount).toBe(before.account);
}

async function expectCallable(before: ReturnType<typeof snapshot>) {
  if (!before.wallet || !before.address) throw new Error('WALLET_REQUIRED');
  expect(await before.wallet.accounts()).toEqual([before.address]);
  expect(await before.wallet.chainId()).toBe(before.chainId);
  const message = loadConstructions().message;
  const start = gateway.requests.length;
  expect(ethers.verifyMessage(message, await before.wallet.signMessage(message))).toBe(
    before.address
  );
  if (before.mode === 'embedded') {
    expect(await clients.at(-1)!.gatewayToken()).toBe(ACCESS_TOKEN);
    const requests = gateway.requests
      .slice(start)
      .filter((request) => request.path.startsWith('/v1/wallet/'));
    expect(requests.length).toBeGreaterThan(0);
    for (const request of requests) expect(request.authorization).toBe(`Bearer ${ACCESS_TOKEN}`);
  }
}

async function expectFailure(operation: () => Promise<void>, code: string) {
  const before = snapshot();
  await expectCallable(before);
  const records = await store.entries();
  const pause = store.pauseWalletRead();
  let result!: Promise<void>;
  await act(async () => {
    result = operation();
    await pause.entered;
  });
  try {
    expect(wallet().busy).toBe(true);
    expectUnchanged(before);
  } finally {
    await act(async () => {
      pause.release();
      await expect(result).rejects.toMatchObject({ code, message: code });
    });
  }
  expectUnchanged(before);
  expect(wallet().error).toBe(
    code === 'SESSION_LOCKED' ? 'The wallet locked. Unlock it and try again.' : 'That did not work'
  );
  expect(wallet().busy).toBe(false);
  expect(await store.entries()).toEqual(records);
  await expectCallable(before);
}

async function walletExists(mode: 'embedded' | 'injected') {
  await openSession(mode);
  for (const operation of [() => wallet().createLocalWallet(PHRASE, PIN)])
    await expectFailure(operation, 'WALLET_EXISTS');
}

async function confirmationRequired(mode: 'embedded' | 'injected') {
  await openSession(mode);
  for (const operation of [
    async () => {
      await wallet().replaceSecret(
        wallet().localState.accounts[0].secretId,
        { phrase: OTHER_PHRASE },
        PIN,
        false
      );
    },
    async () => {
      await wallet().replaceSecret(
        wallet().localState.accounts[0].secretId,
        { privateKey: SINGLE_KEY },
        PIN,
        false
      );
    },
  ])
    await expectFailure(operation, 'REPLACEMENT_CONFIRMATION_REQUIRED');
}

async function refusedKey(mode: 'embedded' | 'injected') {
  await openSession(mode);
  await expectFailure(
    () => wallet().importLocalKey(REFUSED_KEY, PIN, true),
    mode === 'injected' ? 'SESSION_LOCKED' : 'VAULT_REFUSED'
  );
}

async function expectSuccessfulSwitch(
  mode: 'embedded' | 'injected',
  operation: () => Promise<void>,
  address: string
) {
  await openSession(mode, false);
  const before = snapshot();
  await expectCallable(before);
  const start = modes.length - 1;
  const writes = storageWrites.length;
  const pause = store.pauseWalletRead();
  let result!: Promise<void>;
  await act(async () => {
    result = operation();
    await pause.entered;
  });
  try {
    expect(wallet().busy).toBe(true);
    expectUnchanged(before);
  } finally {
    await act(async () => {
      pause.release();
      await result;
    });
  }
  expect(wallet().mode).toBe('local');
  expect(wallet().status).toBe('ready');
  expect(wallet().address).toBe(address);
  expect(wallet().identity).toBeNull();
  expect(wallet().busy).toBe(false);
  expect(wallet().error).toBeNull();
  expect(wallet().localState).toMatchObject({ hasWallet: true, address, locked: false });
  expect(wallet().localSession?.snapshot.locked).toBe(false);
  expect(custodyChoiceRepository.read()).toBe('local');
  expect(
    modes.slice(start).filter((value, index, values) => index === 0 || value !== values[index - 1])
  ).toEqual([mode, 'local']);
  const choices = storageWrites
    .slice(writes)
    .filter((entry) => entry.key === custodyChoiceRepository.registration.key);
  expect(choices).toHaveLength(1);
  expect(JSON.parse(choices[0].value)).toMatchObject({ value: 'local' });
  expect(locks).toBe(before.locks + 1);
  expect(wallet().wallet).not.toBe(before.wallet);
  expect(await wallet().wallet!.accounts()).toEqual([address]);
  expect(ethers.verifyMessage('Device account', await wallet().signMessage('Device account'))).toBe(
    address
  );
  await expect(before.wallet!.signMessage(loadConstructions().message)).rejects.toThrow();
}

function browserEntries(storage: Storage) {
  return Array.from({ length: storage.length }, (_, index) => {
    const key = storage.key(index)!;
    return [key, storage.getItem(key)];
  });
}

beforeEach(async () => {
  const bytes = structuredClone(new Uint8Array());
  vi.stubGlobal('Uint8Array', bytes.constructor);
  vi.stubGlobal('ArrayBuffer', bytes.buffer.constructor);
  vi.stubGlobal('crypto', webcrypto);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  localStorage.clear();
  sessionStorage.clear();
  gateway = await startGateway();
  root = null;
  current = null;
  facade = null;
  container = document.createElement('div');
  document.body.appendChild(container);
  store = new ObservedStore();
  page = new PageStorage();
  clients = [];
  modes = [];
  locks = 0;
  stopInjected = undefined;
  storageWrites = [];
  nativeSetItem = Storage.prototype.setItem;
  Storage.prototype.setItem = function (key: string, value: string) {
    nativeSetItem.call(this, key, value);
    storageWrites.push({ key, value });
  };
  environment = {
    store,
    now: () => 0,
    window: new BrowserWindow(),
    document: new BrowserDocument(),
  };
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  current = null;
  facade = null;
  stopInjected?.();
  for (const client of clients) client.stop();
  for (const channel of BrowserChannel.opened) channel.close();
  Storage.prototype.setItem = nativeSetItem;
  container.remove();
  vi.unstubAllGlobals();
  await gateway.close();
});

async function embedded_session_stays_after_a_create_where_the_device_holds_a_wallet() {
  await walletExists('embedded');
}
test(
  embedded_session_stays_after_a_create_where_the_device_holds_a_wallet.name,
  embedded_session_stays_after_a_create_where_the_device_holds_a_wallet,
  20000
);

async function embedded_session_stays_after_a_replacement_that_needs_its_confirmation() {
  await confirmationRequired('embedded');
}
test(
  embedded_session_stays_after_a_replacement_that_needs_its_confirmation.name,
  embedded_session_stays_after_a_replacement_that_needs_its_confirmation,
  20000
);

async function embedded_session_stays_after_an_import_of_a_refused_key() {
  await refusedKey('embedded');
}
test(
  embedded_session_stays_after_an_import_of_a_refused_key.name,
  embedded_session_stays_after_an_import_of_a_refused_key,
  20000
);

async function browser_wallet_session_stays_after_a_create_where_the_device_holds_a_wallet() {
  await walletExists('injected');
}
test(
  browser_wallet_session_stays_after_a_create_where_the_device_holds_a_wallet.name,
  browser_wallet_session_stays_after_a_create_where_the_device_holds_a_wallet,
  20000
);

async function browser_wallet_session_stays_after_a_replacement_that_needs_its_confirmation() {
  await confirmationRequired('injected');
}
test(
  browser_wallet_session_stays_after_a_replacement_that_needs_its_confirmation.name,
  browser_wallet_session_stays_after_a_replacement_that_needs_its_confirmation,
  20000
);

async function browser_wallet_session_stays_after_an_import_of_a_refused_key() {
  await refusedKey('injected');
}
test(
  browser_wallet_session_stays_after_an_import_of_a_refused_key.name,
  browser_wallet_session_stays_after_an_import_of_a_refused_key,
  20000
);

async function embedded_session_switches_once_after_a_successful_create() {
  await expectSuccessfulSwitch('embedded', () => wallet().createLocalWallet(PHRASE, PIN), ADDRESS);
}
test(
  embedded_session_switches_once_after_a_successful_create.name,
  embedded_session_switches_once_after_a_successful_create,
  20000
);

async function browser_wallet_session_switches_once_after_a_successful_import() {
  await expectSuccessfulSwitch(
    'injected',
    () => wallet().importLocalKey(SINGLE_KEY, PIN),
    SINGLE_ADDRESS
  );
}
test(
  browser_wallet_session_switches_once_after_a_successful_import.name,
  browser_wallet_session_switches_once_after_a_successful_import,
  20000
);

async function unlocked_device_session_stays_unlocked_after_a_failed_replacement() {
  await mount();
  await act(async () => wallet().restoreLocalWallet(PHRASE, PIN));
  expect(wallet().localState.locked).toBe(false);
  await expectFailure(async () => {
    await wallet().replaceSecret(
      wallet().localState.accounts[0].secretId,
      { phrase: OTHER_PHRASE },
      PIN,
      false
    );
  }, 'REPLACEMENT_CONFIRMATION_REQUIRED');
  await expectFailure(async () => {
    await wallet().replaceSecret(
      wallet().localState.accounts[0].secretId,
      { privateKey: SINGLE_KEY },
      PIN,
      false
    );
  }, 'REPLACEMENT_CONFIRMATION_REQUIRED');
  expect(wallet().status).toBe('ready');
  expect(wallet().localState.locked).toBe(false);
}
test(
  unlocked_device_session_stays_unlocked_after_a_failed_replacement.name,
  unlocked_device_session_stays_unlocked_after_a_failed_replacement,
  20000
);

async function failed_call_leaves_no_secret_in_the_provider_and_the_device_session_as_it_was() {
  await mount();
  await act(async () => wallet().restoreLocalWallet(PHRASE, PIN));
  for (const locked of [false, true]) {
    if (locked) await act(async () => wallet().lockLocal());
    for (const [code, operation] of [
      ['WALLET_EXISTS', () => wallet().createLocalWallet(PHRASE, PIN)],
      [
        'REPLACEMENT_CONFIRMATION_REQUIRED',
        () =>
          wallet().replaceSecret(
            wallet().localState.accounts[0].secretId,
            { phrase: OTHER_PHRASE },
            PIN,
            false
          ),
      ],
      [
        locked ? 'SESSION_LOCKED' : 'VAULT_REFUSED',
        () => wallet().importLocalKey(REFUSED_KEY, PIN, true),
      ],
    ] as const) {
      const before = snapshot();
      const records = await store.entries();
      await act(async () => {
        await expect(operation()).rejects.toMatchObject({ code });
      });
      expectUnchanged(before);
      expect(wallet().error).toBe(
        code === 'SESSION_LOCKED'
          ? 'The wallet locked. Unlock it and try again.'
          : 'That did not work'
      );
      expect(wallet().busy).toBe(false);
      expect(wallet().localState.locked).toBe(locked);
      expect(wallet().localSession?.snapshot.locked).toBe(locked);
      expect(await store.entries()).toEqual(records);
      const visible = [
        ...Object.values(wallet()).filter((value) => typeof value === 'string'),
        JSON.stringify(wallet().localState),
        JSON.stringify(facade),
        JSON.stringify(await store.entries()),
        JSON.stringify(store.writes),
        JSON.stringify(browserEntries(localStorage)),
        JSON.stringify(browserEntries(sessionStorage)),
        JSON.stringify([...page.values]),
        JSON.stringify(storageWrites),
      ];
      for (const text of visible) {
        for (const secret of [PHRASE, OTHER_PHRASE, SINGLE_KEY, REFUSED_KEY, PIN])
          expect(text).not.toContain(secret);
      }
      if (!locked) await expectCallable(before);
    }
  }
}
test(
  failed_call_leaves_no_secret_in_the_provider_and_the_device_session_as_it_was.name,
  failed_call_leaves_no_secret_in_the_provider_and_the_device_session_as_it_was,
  20000
);
