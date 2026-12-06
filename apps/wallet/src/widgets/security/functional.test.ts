// @vitest-environment jsdom
import { webcrypto } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { ethers } from 'ethers';
import { createIdentityStorage } from '@/wallet/identity-store';
import { createLocalWalletEngine } from '@/lib/wallet/local';
import { createMemoryStore } from '@/lib/wallet/v2/store';
import { custodyChoiceRepository } from '@/platform/storage/repositories';
import { synchronizeAccountStorage } from '@/platform/storage/account-lifecycle';
import { selectStorageAccount } from '@/platform/storage/registry';
import { SETTINGS_INDEX } from '@/widgets/settings/settingsIndex';
import { SUPPORTED_LOCALES } from '@/lib/locale';
import type { CustodyMode } from '@/domains/shell';
import { failureOf } from './errors';
import { securityWording } from './wording';
import { SecurityCaseTree, type SecurityCaseApi } from './security.case';

const support = vi.hoisted(() => ({ value: false }));
vi.mock('./provider-gaps', async (original) => ({
  ...(await original<typeof import('./provider-gaps')>()),
  devicePasskeySupport: async () => support.value,
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const PIN = '593827';
const NEXT_PIN = '684729';
const WRONG_PIN = '593828';
const originalCredentials = Object.getOwnPropertyDescriptor(navigator, 'credentials');
let root: Root | undefined;
let container: HTMLDivElement;
let api: SecurityCaseApi;

beforeEach(() => {
  const bytes = structuredClone(new Uint8Array());
  vi.stubGlobal('Uint8Array', bytes.constructor);
  vi.stubGlobal('ArrayBuffer', bytes.buffer.constructor);
  vi.stubGlobal('crypto', webcrypto);
  window.history.replaceState(null, '', '/wallet/');
  localStorage.clear();
  selectStorageAccount(null);
  support.value = false;
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  document.body.innerHTML = '';
  vi.useRealTimers();
  vi.unstubAllGlobals();
  if (originalCredentials) Object.defineProperty(navigator, 'credentials', originalCredentials);
  else Reflect.deleteProperty(navigator, 'credentials');
  localStorage.clear();
});

async function until(check: () => boolean, label: string) {
  const deadline = performance.now() + 15_000;
  while (!check()) {
    if (performance.now() >= deadline)
      throw new Error(`${label} not reached: ${document.body.textContent}`);
    await act(async () => {
      await delay(10);
    });
  }
}

function element<T extends HTMLElement = HTMLElement>(selector: string): T {
  const found = document.querySelector<T>(selector);
  if (!found) throw new Error(`No element matches ${selector}`);
  return found;
}

async function click(target: HTMLElement) {
  await act(async () => target.click());
}

async function key(target: HTMLElement, value: string) {
  await act(async () => {
    target.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: value,
        bubbles: true,
        cancelable: true,
      })
    );
  });
}

function installCredentials() {
  const credentialId = new Uint8Array([3, 17, 29, 41]).buffer;
  const credential = () => ({
    id: 'AxEdKQ',
    type: 'public-key',
    rawId: credentialId.slice(0),
    getClientExtensionResults: () => ({
      prf: { enabled: true, results: { first: new Uint8Array(32).fill(23).buffer } },
    }),
  });
  const credentials = {
    create: vi.fn(async () => credential()),
    get: vi.fn(async () => credential()),
  };
  vi.stubGlobal('PublicKeyCredential', {
    isUserVerifyingPlatformAuthenticatorAvailable: async () => true,
    getClientCapabilities: async () => ({ 'extension:prf': true }),
  });
  Object.defineProperty(navigator, 'credentials', { configurable: true, value: credentials });
  return credentials;
}

async function openCase(
  options: {
    desktop?: boolean;
    mode?: CustodyMode | 'none';
    passkey?: boolean;
    wallet?: boolean;
  } = {}
) {
  if (options.mode && options.mode !== 'none') custodyChoiceRepository.write(options.mode);
  support.value = options.passkey === true;
  const credentials = options.passkey ? installCredentials() : undefined;
  document.documentElement.dataset.interface = options.desktop ? 'desktop' : 'phone';
  document.documentElement.dataset.platform = 'ios';
  container = document.createElement('div');
  document.body.append(container);
  await act(async () => {
    root = createRoot(container);
    root.render(
      createElement(SecurityCaseTree, {
        desktop: options.desktop,
        local: { store: createMemoryStore() },
        probe: (value) => {
          api = value;
          // The case tree omits the shell lifecycle that maintains account-scoped storage.
          if (value.wallet.status !== 'loading' && value.wallet.status !== 'connecting')
            synchronizeAccountStorage(
              value.wallet.accounts.map((account) => ({
                address: account.address,
                kind: account.mode,
              })),
              value.wallet.activeAccount?.address ?? null
            );
        },
      })
    );
  });
  await until(() => api.wallet.status === 'signed-out', 'signed out');
  if (options.wallet !== false) {
    await act(async () => {
      const phrase = await api.wallet.generateLocalPhrase();
      await api.wallet.createLocalWallet(phrase, PIN);
    });
    await until(() => api.wallet.status === 'ready', 'wallet ready');
  }
  return credentials;
}

async function show(name: string) {
  await act(async () => api.shell.openSheet({ name: 'settings' }, { page: name }));
}

async function enterPin(pin: string, proof = false) {
  const selector = proof
    ? '[data-view="proof"] [data-part="pin-field"]'
    : '[data-view="set-pin"] [data-part="pin-field"]';
  await until(() => Boolean(document.querySelector(selector)), 'PIN field');
  const field = element(selector);
  for (const digit of pin) await key(field, digit);
  if (proof && field.isConnected) await key(field, 'Enter');
}

async function supports_passkeys_and_enrolls_and_removes_through_the_real_provider() {
  const credentials = await openCase({ passkey: true });
  await show('security');
  const toggle = element<HTMLButtonElement>('[data-settings-row="passkey"] [role="switch"]');
  await until(() => !toggle.disabled, 'passkey enabled');
  expect(toggle.disabled).toBe(false);
  await click(toggle);
  await enterPin(PIN, true);
  await until(() => api.wallet.localState.hasPasskey, 'passkey added');
  expect(toggle.getAttribute('aria-checked')).toBe('true');
  expect(credentials!.create).toHaveBeenCalledTimes(1);
  await click(toggle);
  await until(
    () => Boolean(document.querySelector('[data-part="proof-approve"]')),
    'passkey proof'
  );
  await click(element('[data-part="proof-approve"]'));
  await until(() => !api.wallet.localState.hasPasskey, 'passkey removed');
  expect(toggle.getAttribute('aria-checked')).toBe('false');
  expect(credentials!.get).toHaveBeenCalledTimes(1);
}
test(
  supports_passkeys_and_enrolls_and_removes_through_the_real_provider.name,
  supports_passkeys_and_enrolls_and_removes_through_the_real_provider,
  20_000
);

async function unsupported_passkeys_show_the_device_message_and_disable_enrollment() {
  await openCase();
  await show('security');
  expect(document.body.textContent).toContain('Not available on this device yet');
  expect(element<HTMLButtonElement>('[data-settings-row="passkey"] [role="switch"]').disabled).toBe(
    true
  );
}
test(
  unsupported_passkeys_show_the_device_message_and_disable_enrollment.name,
  unsupported_passkeys_show_the_device_message_and_disable_enrollment,
  20_000
);

async function refused_current_pin_reopens_proof_and_keeps_the_new_pin() {
  await openCase();
  await show('security/change-pin');
  await enterPin(WRONG_PIN, true);
  await enterPin(NEXT_PIN);
  expect(element('[data-view="set-pin"]').dataset.step).toBe('confirm');
  await enterPin(NEXT_PIN);
  await until(
    () =>
      document.querySelector('[data-view="proof"] [data-part="pin-line"]')?.textContent ===
      'Wrong PIN. Try again.',
    'refused proof'
  );
  expect(document.querySelectorAll('[data-view="proof"]')).toHaveLength(1);
  expect(element('[data-view="set-pin"]').dataset.step).toBe('saving');
  await enterPin(PIN, true);
  await until(
    () =>
      !document.querySelector('[data-view="set-pin"]') &&
      document.body.textContent?.includes('PIN changed') === true,
    'PIN changed'
  );
  expect(api.shell.location.sheets.at(-1)?.at(-1)?.route).toEqual({
    name: 'settings',
    page: 'security',
  });
  expect(api.shell.holds).toEqual([]);
  await act(async () => api.wallet.unlockLocalPin(NEXT_PIN));
  expect(api.wallet.status).toBe('ready');
}
test(
  refused_current_pin_reopens_proof_and_keeps_the_new_pin.name,
  refused_current_pin_reopens_proof_and_keeps_the_new_pin,
  20_000
);

async function waiting_pin_reopens_a_disabled_proof_with_a_countdown_and_then_changes() {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  await openCase();
  await show('security/change-pin');
  await enterPin(PIN, true);
  await enterPin(NEXT_PIN);
  await act(async () => {
    for (let count = 0; count < 5; count += 1)
      await expect(api.wallet.unlockLocalPin(WRONG_PIN)).rejects.toMatchObject({
        code: 'PIN_REFUSED',
      });
  });
  await enterPin(NEXT_PIN);
  await until(
    () =>
      document
        .querySelector('[data-view="proof"] [data-part="pin-field"]')
        ?.getAttribute('aria-disabled') === 'true',
    'waiting proof'
  );
  const field = element('[data-view="proof"] [data-part="pin-field"]');
  const line = element('[data-view="proof"] [data-part="pin-line"]');
  expect(line.textContent).toMatch(/Try again in/);
  const initial = line.textContent;
  await key(field, '5');
  expect(field.getAttribute('aria-label')).toContain('0');
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1000);
  });
  expect(line.textContent).not.toBe(initial);
  for (
    let seconds = 0;
    seconds < 40 && field.getAttribute('aria-disabled') === 'true';
    seconds += 1
  )
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
  expect(field.getAttribute('aria-disabled')).not.toBe('true');
  await enterPin(PIN, true);
  await until(
    () =>
      !document.querySelector('[data-view="set-pin"]') &&
      document.body.textContent?.includes('PIN changed') === true,
    'PIN changed'
  );
  expect(api.shell.location.sheets.at(-1)?.at(-1)?.route).toEqual({
    name: 'settings',
    page: 'security',
  });
  expect(api.shell.holds).toEqual([]);
  await act(async () => api.wallet.unlockLocalPin(NEXT_PIN));
  expect(api.wallet.status).toBe('ready');
}
test(
  waiting_pin_reopens_a_disabled_proof_with_a_countdown_and_then_changes.name,
  waiting_pin_reopens_a_disabled_proof_with_a_countdown_and_then_changes,
  20_000
);

async function desktop_removal_requires_backup_and_clears_wallet_records_before_navigation() {
  await openCase({ desktop: true });
  const removedAddress = api.wallet.address!;
  api.recipients.write([
    { address: api.wallet.address!, label: 'Recipient', timestamp: Date.now() },
  ]);
  await show('security');
  await click(element('[data-settings-row="remove-wallet"] button'));
  const action = element<HTMLButtonElement>('[data-overlay-action]');
  expect(action.disabled).toBe(true);
  await click(action);
  expect(document.querySelector('[data-view="proof"]')).toBeNull();
  expect(api.wallet.hasLocalWallet).toBe(true);
  await click(element('[data-remove-wallet] input'));
  expect(action.disabled).toBe(false);
  const navigation: unknown[] = [];
  const stop = new MutationObserver(() => {
    if (!api.shell.location.sheets.length) navigation.push(api.recipients.read(removedAddress));
  });
  stop.observe(container, { childList: true, subtree: true });
  try {
    await click(action);
    expect(api.wallet.hasLocalWallet).toBe(true);
    expect(api.recipients.read()).toHaveLength(1);
    await enterPin(PIN, true);
    await until(
      () => !api.wallet.hasLocalWallet && !api.shell.location.sheets.length,
      'wallet removed'
    );
    expect(api.wallet.status).toBe('signed-out');
    expect(api.wallet.address).toBeNull();
    expect(api.wallet.localState.accounts).toEqual([]);
    expect(document.querySelector('[data-view="proof"]')).toBeNull();
    expect(document.querySelector('[data-remove-wallet]')).toBeNull();
    expect(document.body.textContent).toContain('Wallet removed');
    expect(api.recipients.read()).toEqual([]);
    expect(api.recipients.read(removedAddress)).toEqual([]);
    expect(
      localStorage.getItem(`${api.recipients.registration.key}:${removedAddress.toLowerCase()}`)
    ).toBeNull();
    expect(api.shell.holds).toEqual([]);
    expect(navigation).toContainEqual([]);
    expect(
      navigation.every((recipients) => Array.isArray(recipients) && recipients.length === 0)
    ).toBe(true);
  } finally {
    stop.disconnect();
  }
}
test(
  desktop_removal_requires_backup_and_clears_wallet_records_before_navigation.name,
  desktop_removal_requires_backup_and_clears_wallet_records_before_navigation,
  20_000
);

async function on_device_lock_page_offers_local_choices() {
  await openCase();
  await show('security/device-lock');
  const buttons = [...document.querySelectorAll('button')];
  expect(buttons.filter((b) => b.textContent?.trim() === 'Change PIN')).toHaveLength(1);
  expect(buttons.filter((b) => b.textContent?.includes('Auto-lock'))).toHaveLength(1);
  expect(document.body.textContent).not.toContain('Your browser wallet manages locking and keys.');
}
test(
  on_device_lock_page_offers_local_choices.name,
  on_device_lock_page_offers_local_choices,
  20_000
);

for (const mode of ['embedded', 'injected', 'local', 'none'] as const) {
  test(`change_pin_without_a_local_pin_returns_for_${mode}`, async function change_pin_without_a_local_pin_returns() {
    await openCase({ mode, wallet: false });
    await show('security/change-pin');
    expect(document.body.textContent).toContain('This account has no PIN on this device');
    expect(document.querySelector('[data-view="proof"]')).toBeNull();
    await until(() => api.shell.location.sheets.length === 0, 'returned from Change PIN');
    expect(api.shell.location.sheets).toHaveLength(0);
  }, 20_000);
}

async function security_title_and_content_follow_language_changes() {
  await openCase();
  await show('security');
  expect(element('[data-case-title]').textContent).toBe('Security');
  await act(async () => api.locale.setLocale('es'));
  expect(element('[data-case-title]').textContent).toBe('Seguridad');
  expect(
    [...document.querySelectorAll('button')].filter((b) => b.textContent?.trim() === 'Cambiar PIN')
  ).toHaveLength(1);
  for (const locale of SUPPORTED_LOCALES) {
    const wording = securityWording(locale);
    for (const value of Object.values(wording))
      expect(typeof value === 'function' ? value(5) : value).not.toBe('');
    expect(wording.minutes(1)).not.toBe(wording.minutes(5));
    expect(wording.word(1)).not.toBe(wording.word(5));
  }
}
test(
  security_title_and_content_follow_language_changes.name,
  security_title_and_content_follow_language_changes,
  20_000
);

async function every_search_row_of_security_exists_on_its_page() {
  await openCase();
  await show('security');
  const targets = SETTINGS_INDEX.filter((entry) => entry.slug === 'security' && entry.row);
  expect(targets.map((entry) => entry.row)).toEqual(['passkey', 'remove-wallet']);
  for (const entry of targets)
    expect(document.querySelectorAll(`[data-settings-row="${entry.row}"]`)).toHaveLength(1);
}
test(
  every_search_row_of_security_exists_on_its_page.name,
  every_search_row_of_security_exists_on_its_page,
  20_000
);

async function an_existing_device_lock_is_a_recognized_success_outcome() {
  const store = createMemoryStore();
  const readProvider = new ethers.JsonRpcProvider();
  const engine = createLocalWalletEngine(
    { store },
    {
      chainId: 125,
      read: (args) => readProvider.send(args.method, args.params ?? []),
      fee: () => ({ maxFeePerGas: 1n, maxPriorityFeePerGas: 1n }),
      confirm: () => true,
    }
  );
  const vault = await engine.vault();
  const clear = new Map<string, string>([['session', 'signed in']]);
  const storage = createIdentityStorage(
    {
      getItem: (key) => clear.get(key) ?? null,
      setItem: (key, value) => {
        clear.set(key, value);
      },
      removeItem: (key) => {
        clear.delete(key);
      },
    },
    { store, vault }
  );
  try {
    await vault.create(await vault.create(), PIN);
    const address = (await vault.state()).address!;
    await storage.enableLock(PIN, 'session', address);
    let outcome: unknown;
    try {
      await storage.enableLock(PIN, 'session', address);
    } catch (error) {
      outcome = error;
    }
    expect(outcome).toBeInstanceOf(Error);
    expect(failureOf(outcome)).toEqual({ kind: 'lock-exists' });
    expect(await storage.state()).toMatchObject({ address });
  } finally {
    engine.session.dispose();
    readProvider.destroy();
  }
}

test(
  an_existing_device_lock_is_a_recognized_success_outcome.name,
  an_existing_device_lock_is_a_recognized_success_outcome,
  20_000
);
