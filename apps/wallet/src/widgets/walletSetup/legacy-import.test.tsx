// @vitest-environment jsdom
import { webcrypto } from 'node:crypto';
import { act, useLayoutEffect, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { HDKey } from '@scure/bip32';
import { mnemonicToSeedSync } from '@scure/bip39';
import { hexlify } from 'ethers';
import {
  LEGACY_DATABASE,
  LEGACY_LOCAL_STORAGE_KEYS,
  type LegacyCryptoJsRecord,
  type LegacyVaultRecord,
} from '@sidioralabs/paxeer-wallet-vault/legacy';
import {
  buildCryptoJsFixture,
  buildLegacyVaultFixture,
  fixturePayload,
  FIXTURE_ADDRESS,
  FIXTURE_DERIVED_ADDRESS,
  FIXTURE_KEY,
  FIXTURE_PHRASE,
  FIXTURE_PIN,
  FIXTURE_SECOND_KEY,
} from '../../../../../sdk/wallet-vault/src/legacy/fixtures';
import { Onboarding } from '@/components/onboarding/Onboarding';
import { SelfCustodyOptions } from '@/components/onboarding/SelfCustodyOptions';
import { ONBOARDING_STEPS } from '@/components/onboarding/use-onboarding-step';
import { Welcome } from '@/components/onboarding/Welcome';
import { SUPPORTED_LOCALES, type Locale } from '@/lib/locale';
import { LEGACY_IMPORT_MESSAGES } from '@/lib/locale/security-messages';
import { createMemoryStore } from '@/lib/wallet/v2/store';
import { LocaleProvider, useLocale } from '@/providers/LocaleProvider';
import { KonstaRoot } from '@/theme/KonstaRoot';
import { WalletProvider, useWallet, type WalletContextValue } from '@/wallet/WalletProvider';
import {
  disposeLegacySecret,
  findLegacyWallet,
  importLegacyAccounts,
  legacyEnvironment,
  openLegacyWallet,
  removeLegacyRecord,
} from '@/wallet/legacy-wallet';
import { LegacyImport } from './LegacyImport';
import { setupHeld } from './hold';
import { currentStep, reduce, startMachine, withPasskey } from './machine';
import { WORDING as SETUP } from './wording';

const W = LEGACY_IMPORT_MESSAGES.en;
const NEW_PIN = '847295';
let root: Root | null;
let container: HTMLDivElement;
let current: WalletContextValue;
let setLocale: (locale: Locale) => void;
let store: ReturnType<typeof createMemoryStore>;
let done: ReturnType<typeof vi.fn<() => void>>;
let cancelled: ReturnType<typeof vi.fn<() => void>>;

/** Local IndexedDB port with request events and transactional cursor deletions. */
class OldDatabase {
  rows: Array<Record<string, unknown>>;
  readonly modes: IDBTransactionMode[] = [];
  readonly factory: Pick<IDBFactory, 'open' | 'databases'>;
  constructor(record?: LegacyVaultRecord) {
    this.rows = record ? [structuredClone(record.value) as Record<string, unknown>] : [];
    this.factory = {
      databases: async () => (record ? [{ name: LEGACY_DATABASE, version: 2 }] : []),
      open: ((name: string, version?: number) => {
        expect(name).toBe(LEGACY_DATABASE);
        expect(version).toBeUndefined();
        const request = {} as IDBOpenDBRequest;
        const db = {
          version: 2,
          close: vi.fn(),
          objectStoreNames: { contains: (value: string) => value === 'vaults' },
          transaction: (name: string, mode: IDBTransactionMode) => {
            expect(name).toBe('vaults');
            this.modes.push(mode);
            const deleted = new Set<number>();
            let aborted = false;
            const transaction = {
              abort: () => {
                aborted = true;
                queueMicrotask(() => transaction.onabort?.());
              },
              onabort: null as (() => void) | null,
              oncomplete: null as (() => void) | null,
              objectStore: () => ({
                getAll: () => {
                  const read = {
                    result: structuredClone(this.rows),
                    onsuccess: null as (() => void) | null,
                  };
                  queueMicrotask(() => {
                    read.onsuccess?.();
                    queueMicrotask(() => transaction.oncomplete?.());
                  });
                  return read;
                },
                openCursor: () => {
                  let index = 0;
                  const cursor = {
                    result: null as unknown,
                    onsuccess: null as (() => void) | null,
                  };
                  const advance = () =>
                    queueMicrotask(() => {
                      if (aborted) return;
                      cursor.result =
                        index < this.rows.length
                          ? {
                              value: structuredClone(this.rows[index]),
                              delete: () => {
                                expect(mode).toBe('readwrite');
                                deleted.add(index);
                              },
                              continue: () => {
                                index += 1;
                                advance();
                              },
                            }
                          : null;
                      cursor.onsuccess?.();
                      if (!cursor.result && !aborted) {
                        this.rows = this.rows.filter((_, position) => !deleted.has(position));
                        queueMicrotask(() => transaction.oncomplete?.());
                      }
                    });
                  advance();
                  return cursor;
                },
              }),
            };
            return transaction;
          },
        };
        Object.defineProperty(request, 'result', { value: db });
        queueMicrotask(() => request.onsuccess?.(new Event('success')));
        return request;
      }) as IDBFactory['open'],
    };
  }
}

function wallet() {
  return current;
}
function Probe() {
  const value = useWallet();
  const locale = useLocale();
  useLayoutEffect(() => {
    current = value;
    setLocale = locale.setLocale;
  });
  return null;
}

beforeEach(() => {
  const bytes = structuredClone(new Uint8Array());
  vi.stubGlobal('Uint8Array', bytes.constructor);
  vi.stubGlobal('ArrayBuffer', bytes.buffer.constructor);
  vi.stubGlobal('crypto', webcrypto);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('indexedDB', new OldDatabase().factory);
  localStorage.clear();
  sessionStorage.clear();
  document.documentElement.dataset.interface = 'phone';
  document.documentElement.dataset.motion = 'reduced';
  window.history.replaceState(null, '', '/wallet/');
  store = createMemoryStore();
  root = null;
  done = vi.fn();
  cancelled = vi.fn();
  container = document.createElement('div');
  document.body.appendChild(container);
});

afterEach(async () => {
  await act(async () => root?.unmount());
  container.remove();
  document.documentElement.removeAttribute('data-interface');
  document.documentElement.removeAttribute('data-motion');
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function mount(children: ReactNode = <LegacyImport onDone={done} onCancel={cancelled} />) {
  await act(async () => {
    root = createRoot(container);
    root.render(
      <KonstaRoot>
        <LocaleProvider>
          <WalletProvider config={null} identity={null} local={{ store }}>
            <Probe />
            {children}
          </WalletProvider>
        </LocaleProvider>
      </KonstaRoot>
    );
  });
  await until(() => wallet()?.status !== 'loading');
}

async function until(check: () => boolean) {
  for (let attempt = 0; attempt < 300; attempt += 1) {
    if (check()) return;
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
  }
  throw new Error('Wallet import did not settle');
}
function button(name: string) {
  const found = [...document.body.querySelectorAll('button')].find((item) => {
    const content = item.cloneNode(true) as HTMLButtonElement;
    for (const hidden of content.querySelectorAll('[aria-hidden="true"]')) hidden.remove();
    return content.textContent?.trim() === name;
  });
  if (!found) throw new Error(`Missing button: ${name}`);
  return found;
}
async function click(name: string) {
  await act(async () => button(name).click());
}
function field(label: string) {
  const element = [...container.querySelectorAll('input')].find(
    (input) =>
      input.getAttribute('aria-label') === label ||
      [...(input.labels ?? [])].some((item) => item.textContent?.includes(label))
  );
  if (!element) throw new Error(`Missing field: ${label}`);
  return element;
}
async function input(label: string, value: string) {
  await act(async () => {
    const target = field(label);
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(target, value);
    target.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
async function open(pin = FIXTURE_PIN) {
  await until(() => Boolean(container.querySelector('input')));
  await input(W.oldPin, pin);
  await click(W.open);
}
async function save(pin = NEW_PIN, existing = false) {
  await until(() =>
    [...container.querySelectorAll('label')].some((label) =>
      label.textContent?.includes(existing ? W.currentPin : W.newPin)
    )
  );
  await input(existing ? W.currentPin : W.newPin, pin);
  if (!existing) await input(W.confirmPin, pin);
  await click(W.save);
  await until(() => container.textContent?.includes(W.removeTitle) ?? false);
}
function storeOlder(record: LegacyCryptoJsRecord) {
  localStorage.setItem('paxeer_wallet_state', record.wallet!);
  localStorage.setItem('paxeer_pin_hash', record.pin!);
  if (record.activeAddress) localStorage.setItem('paxeer_active_account', record.activeAddress);
  localStorage.setItem('paxeer_session', 'earlier session');
  localStorage.setItem('unrelated', 'keep');
}

test('first run offers a discovered phrase vault, imports with a new PIN, and keeps records until answered', async () => {
  const record = await buildLegacyVaultFixture();
  const db = new OldDatabase(record);
  vi.stubGlobal('indexedDB', db.factory);
  await mount(<Onboarding onDone={done} />);
  await until(() => container.textContent?.includes(W.offer) ?? false);
  await click(W.offer);
  expect(window.history.state.onboarding).toBe('legacy-import');
  await open();
  await save();
  expect(wallet().accounts.some((account) => account.address === FIXTURE_DERIVED_ADDRESS)).toBe(
    true
  );
  expect(setupHeld()).toBe('first-run');
  expect(db.rows).toEqual([record.value]);
  expect(db.modes.every((mode) => mode === 'readonly')).toBe(true);
  expect(done).not.toHaveBeenCalled();
  await click(W.keep);
  expect(done).toHaveBeenCalledOnce();
  expect(setupHeld()).toBeNull();
  expect(db.rows).toEqual([record.value]);
  await act(async () => wallet().lockLocal());
  await act(async () => wallet().unlockLocalPin(NEW_PIN));
  const account = wallet().accounts.find((entry) => entry.address === FIXTURE_DERIVED_ADDRESS)!;
  expect(await wallet().showSecret(account.secretId!, { kind: 'pin', pin: NEW_PIN })).toEqual({
    kind: 'phrase',
    value: FIXTURE_PHRASE,
  });
  expect(JSON.stringify(window.history.state)).not.toContain(NEW_PIN);
  expect(JSON.stringify(window.history.state)).not.toContain(FIXTURE_PHRASE);
});

async function enterRecoveryPhrase() {
  await until(() => Boolean(container.querySelector('[data-word-field]')));
  for (const [index, word] of FIXTURE_PHRASE.split(' ').entries()) {
    await input(SETUP.wordLabel(index + 1), word);
  }
  await click(SETUP.restoreAction);
}

async function enterRecoveryPin() {
  for (const value of [NEW_PIN, NEW_PIN]) {
    for (const digit of value) {
      await act(async () => {
        container
          .querySelector('[data-part="pin-field"]')!
          .dispatchEvent(new KeyboardEvent('keydown', { key: digit, bubbles: true }));
      });
    }
  }
  await until(() => document.body.textContent?.includes(SETUP.replaceTitle) ?? false);
}

test('first-run recovery waits for the device state and cancels replacement without changing accounts', async () => {
  await mount(null);
  await act(async () => {
    await wallet().addKeyAccount(FIXTURE_KEY, FIXTURE_PIN, 'Existing');
    wallet().lockLocal();
  });
  const original = wallet().accounts.map((account) => ({ ...account }));
  await act(async () => root?.unmount());
  await mount(<Onboarding initialStep="restore-phrase" />);
  await enterRecoveryPhrase();
  expect(document.body.textContent).not.toContain(SETUP.replaceTitle);
  await enterRecoveryPin();
  expect(wallet().accounts).toEqual(original);
  await click(SETUP.cancel);
  expect(document.body.textContent).toContain(SETUP.errorExistsTitle);
  expect(wallet().accounts).toEqual(original);
  expect(container.querySelector('[data-part="pin-field"]')).toBeNull();
  await click(SETUP.unlockIt);
  await until(() => setupHeld() === null);
  expect(wallet().status).toBe('locked');
  await act(async () => wallet().unlockLocalPin(FIXTURE_PIN));
  expect(
    await wallet().showSecret(original[0].secretId!, { kind: 'pin', pin: FIXTURE_PIN })
  ).toEqual({ kind: 'single-key', value: FIXTURE_KEY });
});

test('first-run recovery requires both replacement consent and loss acknowledgement before writing', async () => {
  await mount(null);
  await act(async () => {
    await wallet().addKeyAccount(FIXTURE_KEY, FIXTURE_PIN, 'Existing');
    wallet().lockLocal();
  });
  const original = wallet().accounts[0]!;
  await act(async () => root?.unmount());
  await mount(<Onboarding initialStep="restore-phrase" />);
  await enterRecoveryPhrase();
  await enterRecoveryPin();
  await click(SETUP.replaceAction);
  expect(document.body.textContent).toContain(SETUP.lossTitlePhrase);
  expect(button(SETUP.replaceAction).disabled).toBe(true);
  expect(wallet().accounts.map((account) => account.id)).toEqual([original.id]);
  const checkbox = document.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
  expect(checkbox).not.toBeNull();
  await act(async () => checkbox.click());
  expect(button(SETUP.replaceAction).disabled).toBe(false);
  await click(SETUP.replaceAction);
  await until(() => Boolean(container.querySelector('[data-view="setup-done"]')));
  expect(wallet().accounts).toHaveLength(1);
  expect(wallet().accounts[0].address).toBe(FIXTURE_DERIVED_ADDRESS);
  expect(wallet().accounts[0].id).not.toBe(original.id);
  expect(setupHeld()).toBe('first-run');
  expect(
    await wallet().showSecret(wallet().accounts[0].secretId!, { kind: 'pin', pin: NEW_PIN })
  ).toEqual({ kind: 'phrase', value: FIXTURE_PHRASE });
  await click(SETUP.openWallet);
  await until(() => setupHeld() === null);
  expect(JSON.stringify(window.history.state)).not.toContain(NEW_PIN);
  expect(JSON.stringify(window.history.state)).not.toContain(FIXTURE_PHRASE);
});

test('a key vault is added under the existing PIN and only confirmed source records are removed', async () => {
  const record = await buildLegacyVaultFixture({ kind: 'key' });
  const db = new OldDatabase(record);
  const vaultId = (record.value as { vaultId: string }).vaultId;
  db.rows.push(
    { namespace: 'old-session', kind: 'session', vaultId },
    { namespace: 'old-throttle', kind: 'auth-throttle', record: { vaultId } },
    { namespace: 'other-session', kind: 'session', vaultId: 'other' }
  );
  vi.stubGlobal('indexedDB', db.factory);
  await mount(null);
  await act(async () => {
    await wallet().addKeyAccount(FIXTURE_SECOND_KEY, NEW_PIN, 'Existing');
  });
  const original = wallet().accounts[0]!;
  await act(async () => root?.unmount());
  await mount();
  await open();
  await until(() => container.textContent?.includes(W.currentPin) ?? false);
  await input(W.currentPin, FIXTURE_PIN);
  await click(W.save);
  await until(() => container.textContent?.includes(W.devicePinFailed) ?? false);
  expect(wallet().accounts.map((account) => account.address)).toEqual([original.address]);
  expect(db.rows).toHaveLength(4);
  await save(NEW_PIN, true);
  expect(wallet().accounts.find((account) => account.id === original.id)?.address).toBe(
    original.address
  );
  const imported = wallet().accounts.find((account) => account.address === FIXTURE_ADDRESS)!;
  expect(imported.kind).toBe('single-key');
  expect(await wallet().showSecret(imported.secretId!, { kind: 'pin', pin: NEW_PIN })).toEqual({
    kind: 'single-key',
    value: FIXTURE_KEY,
  });
  expect(db.rows).toHaveLength(4);
  await click(W.remove);
  await until(() => done.mock.calls.length === 1);
  expect(db.rows).toEqual([{ namespace: 'other-session', kind: 'session', vaultId: 'other' }]);
  expect(wallet().accounts.find((account) => account.id === original.id)).toBeDefined();
});

test('a wrong old PIN and cancellation do not write a device wallet or delete old records', async () => {
  const record = await buildLegacyVaultFixture();
  const db = new OldDatabase(record);
  vi.stubGlobal('indexedDB', db.factory);
  await mount();
  await open('999999');
  await until(() => container.textContent?.includes(W.wrongPin) ?? false);
  expect(wallet().hasLocalWallet).toBe(false);
  expect(field(W.oldPin).value).toBe('');
  expect(db.rows).toEqual([record.value]);
  await click(W.cancel);
  expect(cancelled).toHaveBeenCalledOnce();
  expect(setupHeld()).toBeNull();
  expect(db.modes).not.toContain('readwrite');
});

test('cancelling after opening an older record keeps it and never creates a wallet', async () => {
  const record = await buildCryptoJsFixture();
  storeOlder(record);
  await mount();
  await open();
  await until(() => container.textContent?.includes(W.newPin) ?? false);
  await input(W.newPin, NEW_PIN);
  await click(W.cancel);
  expect(cancelled).toHaveBeenCalledOnce();
  expect(wallet().hasLocalWallet).toBe(false);
  expect(localStorage.getItem('paxeer_wallet_state')).toBe(record.wallet);
  expect(localStorage.getItem('paxeer_pin_hash')).toBe(record.pin);
  expect(container.querySelector('input')).toBeNull();
});

test('older local-storage records import their phrase and keys and are removed only on request', async () => {
  const record = await buildCryptoJsFixture({ kind: 'mixed' });
  storeOlder(record);
  await mount();
  await open();
  await save();
  expect(
    wallet()
      .accounts.filter((account) => !account.hidden)
      .map((account) => account.name)
      .sort()
  ).toEqual(['Account 1', 'Daily', 'Savings', 'Spare']);
  expect(wallet().accounts.find((account) => account.name === 'Daily')?.path).toBe(
    "m/44'/60'/0'/0/3"
  );
  const phrase = wallet().accounts.find((account) => account.kind === 'phrase')!;
  expect(localStorage.getItem('paxeer_wallet_state')).toBe(record.wallet);
  await click(W.remove);
  await until(() => done.mock.calls.length === 1);
  for (const key of LEGACY_LOCAL_STORAGE_KEYS) expect(localStorage.getItem(key)).toBeNull();
  expect(localStorage.getItem('unrelated')).toBe('keep');
  await act(async () => root?.unmount());
  await mount(null);
  await act(async () => wallet().unlockLocalPin(NEW_PIN));
  expect(await wallet().showSecret(phrase.secretId!, { kind: 'pin', pin: NEW_PIN })).toEqual({
    kind: 'phrase',
    value: FIXTURE_PHRASE,
  });
  await act(async () => {
    const next = await wallet().addDerivedAccount(phrase.secretId!);
    expect(next.path).toBe("m/44'/60'/0'/0/7");
  });
});

test('a changed old record cannot be removed after import', async () => {
  const record = await buildLegacyVaultFixture();
  const db = new OldDatabase(record);
  vi.stubGlobal('indexedDB', db.factory);
  await mount();
  await open();
  await save();
  db.rows[0] = { ...db.rows[0], revision: 2 };
  await click(W.remove);
  await until(() => container.textContent?.includes(W.removalFailed) ?? false);
  expect(db.rows[0].revision).toBe(2);
  expect(done).not.toHaveBeenCalled();
  expect(wallet().accounts.some((account) => account.address === FIXTURE_DERIVED_ADDRESS)).toBe(
    true
  );
  await click(W.keep);
  expect(done).toHaveBeenCalledOnce();
});

test('removed derivation slots stay hidden and the imported phrase account is selected', async () => {
  const record = await buildLegacyVaultFixture({
    payload: { ...fixturePayload(), nextAccountIndex: 4 },
  });
  const db = new OldDatabase(record);
  vi.stubGlobal('indexedDB', db.factory);
  await mount();
  await open();
  await save();
  expect(wallet().accounts.filter((account) => !account.hidden)).toHaveLength(1);
  expect(wallet().activeAccount?.address).toBe(FIXTURE_DERIVED_ADDRESS);
  expect(wallet().activeAccount?.hidden).toBe(false);
  expect(db.rows).toEqual([record.value]);
  await click(W.keep);
});

test.each(['phrase', 'key'] as const)(
  'bringing over an existing hidden %s account makes it visible without replacing it',
  async (kind) => {
    const record = await buildLegacyVaultFixture({ kind });
    const db = new OldDatabase(record);
    vi.stubGlobal('indexedDB', db.factory);
    await mount(null);
    await act(async () => {
      const account =
        kind === 'phrase'
          ? await wallet().addPhraseAccount({ phrase: FIXTURE_PHRASE }, NEW_PIN, 'Saved')
          : await wallet().addKeyAccount(FIXTURE_KEY, NEW_PIN, 'Saved');
      await wallet().setAccountHidden(account.id, true);
    });
    const original = wallet().accounts[0]!;
    expect(original.hidden).toBe(true);
    await act(async () => root?.unmount());
    await mount();
    await open();
    await save(NEW_PIN, true);
    expect(wallet().accounts).toHaveLength(kind === 'phrase' ? 1 : 2);
    expect(wallet().accounts.filter((account) => !account.hidden)).toHaveLength(1);
    expect(wallet().activeAccount).toMatchObject({
      id: original.id,
      address: original.address,
      name: 'Saved',
      hidden: false,
    });
    expect(db.rows).toEqual([record.value]);
    await click(W.keep);
    expect(done).toHaveBeenCalledOnce();
    expect(db.rows).toEqual([record.value]);
  }
);

test('an imported key matching a new phrase slot is recovered in one attempt', async () => {
  const seed = mnemonicToSeedSync(FIXTURE_PHRASE);
  const key = HDKey.fromMasterSeed(seed);
  seed.fill(0);
  const derived = key.derive("m/44'/60'/0'/0/0");
  const privateKey = hexlify(derived.privateKey!);
  derived.wipePrivateData();
  key.wipePrivateData();
  const payload = fixturePayload('key');
  const record = await buildLegacyVaultFixture({
    payload: {
      ...payload,
      accounts: [
        {
          ...payload.accounts[0]!,
          kind: 'imported',
          address: FIXTURE_DERIVED_ADDRESS,
          privateKey,
        },
      ],
    },
  });
  const db = new OldDatabase(record);
  vi.stubGlobal('indexedDB', db.factory);
  await mount();
  await open();
  await save();
  expect(wallet().accounts).toHaveLength(1);
  expect(wallet().activeAccount).toMatchObject({
    address: FIXTURE_DERIVED_ADDRESS,
    hidden: false,
  });
  expect(
    await wallet().showSecret(wallet().activeAccount!.secretId!, { kind: 'pin', pin: NEW_PIN })
  ).toEqual({ kind: 'phrase', value: FIXTURE_PHRASE });
  expect(db.rows).toEqual([record.value]);
  await click(W.remove);
  await until(() => done.mock.calls.length === 1);
  expect(db.rows).toEqual([]);
});

test('the removal boundary refuses unconfirmed deletion and preserves changed older storage', async () => {
  const record = await buildCryptoJsFixture({ kind: 'key' });
  storeOlder(record);
  await removeLegacyRecord(record, false);
  expect(localStorage.getItem('paxeer_wallet_state')).toBe(record.wallet);
  localStorage.setItem('paxeer_pin_hash', 'changed');
  await expect(removeLegacyRecord(record, true)).rejects.toThrow();
  expect(localStorage.getItem('paxeer_wallet_state')).toBe(record.wallet);
  expect(localStorage.getItem('paxeer_session')).toBe('earlier session');
});

test('a partial import can resume without replacing accounts or losing the old records', async () => {
  const record = await buildLegacyVaultFixture({ kind: 'mixed' });
  const db = new OldDatabase(record);
  vi.stubGlobal('indexedDB', db.factory);
  await mount(null);
  const secret = await openLegacyWallet(record, FIXTURE_PIN);
  const completed = new Map();
  const failed = vi.fn().mockRejectedValueOnce(new Error('Storage unavailable'));
  try {
    await act(async () => {
      await expect(
        importLegacyAccounts(secret, { ...wallet(), addKeyAccount: failed }, NEW_PIN, completed)
      ).rejects.toThrow('Storage unavailable');
    });
    expect(wallet().accounts.filter((account) => account.kind === 'phrase')).toHaveLength(7);
    expect(db.rows).toEqual([record.value]);
    await act(async () => importLegacyAccounts(secret, wallet(), NEW_PIN, completed));
    expect(wallet().accounts).toHaveLength(9);
    expect(wallet().accounts.filter((account) => account.kind === 'single-key')).toHaveLength(2);
    expect(db.rows).toEqual([record.value]);
  } finally {
    disposeLegacySecret(secret);
  }
  expect(secret.entropy?.every((byte) => byte === 0)).toBe(true);
  expect(
    secret.accounts
      .filter((account) => account.kind === 'imported')
      .every((account) => account.bytes.every((byte) => byte === 0))
  ).toBe(true);
});

test('offers are absent without a record and own-key options route a found record to legacy setup', async () => {
  const choose = vi.fn();
  const options = (
    <SelfCustodyOptions
      injected={[]}
      busy={false}
      error={null}
      onBack={() => undefined}
      onConnectInjected={() => undefined}
      localAvailable
      onSetup={choose}
    />
  );
  await mount(
    <>
      <Welcome
        embeddedAvailable
        configError={null}
        selfCustodyAvailable
        busy={false}
        error={null}
        onEmbedded={() => undefined}
        onSelfCustody={() => undefined}
        onLegacy={choose}
      />
      {options}
    </>
  );
  expect(container.textContent).not.toContain(W.offer);
  await act(async () => root?.unmount());
  storeOlder(await buildCryptoJsFixture());
  await mount(options);
  await until(() => container.textContent?.includes(W.offer) ?? false);
  await click(W.offer);
  expect(choose).toHaveBeenCalledWith('legacy');
});

test('all ten locales word the offer, PIN fields and retention choice', async () => {
  const record = await buildLegacyVaultFixture();
  vi.stubGlobal('indexedDB', new OldDatabase(record).factory);
  await mount();
  await until(() => Boolean(container.querySelector('input')));
  for (const locale of SUPPORTED_LOCALES) {
    const messages = LEGACY_IMPORT_MESSAGES[locale];
    expect(Object.keys(messages).sort()).toEqual(Object.keys(W).sort());
    for (const value of Object.values(messages)) expect(value.trim().length).toBeGreaterThan(0);
    await act(async () => setLocale(locale));
    expect(container.textContent).toContain(messages.offer);
    expect(field(messages.oldPin)).toBeDefined();
    if (locale !== 'en') expect(messages.removeBody).not.toBe(W.removeBody);
  }
  await act(async () => setLocale('en'));
  await open();
  await until(() => container.textContent?.includes(W.newPin) ?? false);
  for (const locale of SUPPORTED_LOCALES) {
    await act(async () => setLocale(locale));
    expect(field(LEGACY_IMPORT_MESSAGES[locale].newPin)).toBeDefined();
    expect(field(LEGACY_IMPORT_MESSAGES[locale].confirmPin)).toBeDefined();
  }
  await act(async () => setLocale('en'));
  await save();
  for (const locale of SUPPORTED_LOCALES) {
    await act(async () => setLocale(locale));
    const messages = LEGACY_IMPORT_MESSAGES[locale];
    expect(container.textContent).toContain(messages.removeBody);
    expect(button(messages.keep)).toBeDefined();
    expect(button(messages.remove)).toBeDefined();
  }
});

test('legacy setup has a removal choice only after the wallet is written', () => {
  expect(ONBOARDING_STEPS).toContain('legacy-import');
  let state = startMachine('legacy', { passkey: true, add: true });
  expect(state.steps).toEqual(['entry', 'pin', 'remove-legacy', 'done']);
  expect(withPasskey(state, true)).toBe(state);
  state = reduce(state, { type: 'forward' });
  expect(currentStep(state)).toBe('pin');
  expect(reduce(state, { type: 'forward' })).toBe(state);
  state = reduce(state, { type: 'written' });
  expect(currentStep(state)).toBe('remove-legacy');
  expect(reduce(state, { type: 'back', dirty: false })).toBe(state);
});

test('discovery reads older records without changing them', async () => {
  const record = await buildCryptoJsFixture({ kind: 'key' });
  storeOlder(record);
  const result = await findLegacyWallet(legacyEnvironment());
  expect(result.records).toEqual([record]);
  expect(localStorage.getItem('paxeer_wallet_state')).toBe(record.wallet);
});
