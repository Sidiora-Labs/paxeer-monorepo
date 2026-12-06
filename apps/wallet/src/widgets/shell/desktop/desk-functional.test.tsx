// @vitest-environment jsdom
import { webcrypto } from 'node:crypto';
import { act, useLayoutEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { ShellRouteName } from '@/domains/shell';
import { PAXEER_CONFIG } from '@/lib/constants';
import { virtualNetwork, VIRTUAL_CHAIN_ID_BASE } from '@/lib/networks';
import { createMemoryStore, type WalletStore } from '@/lib/wallet/v2/store';
import { preferencesRepository } from '@/platform/storage/repositories';
import { LocaleProvider } from '@/providers/LocaleProvider';
import { WalletProvider, useWallet, type WalletContextValue } from '@/wallet/WalletProvider';
import { ProofHost, resetProofForTests } from '@/widgets/lock/proof';
import '@/widgets/receive/shell-route';
import '@/widgets/settings/shell-route';
import type { ShellCore } from '../context';
import { desktopPresentation } from '../registerShellRoute';
import { ShellProvider } from '../ShellProvider';
import { useShellCore } from '../useShell';
import { desktopAnchor, registerDesktopAnchor } from './anchors';
import { DesktopOverlayHost } from './DesktopOverlayHost';
import { focusDesktopFrame } from './DesktopFrame';
import { initialLocation } from '../navigator';
import { presentLocation } from './presentation';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null;
let container: HTMLDivElement;
let shell: ShellCore;
let preferences: ReturnType<typeof preferencesRepository.read>;
let removers: (() => void)[];
let wallet: WalletContextValue;
let store: WalletStore;
const PIN = '5938274';
const PHRASE = `${'test '.repeat(11)}junk`;

function Probe() {
  const core = useShellCore();
  const currentWallet = useWallet();
  useLayoutEffect(() => {
    shell = core;
    wallet = currentWallet;
  });
  return null;
}

async function run(action: () => void) {
  await act(async () => {
    action();
  });
}

async function mount(url = '/wallet/') {
  window.history.replaceState(null, '', url);
  await act(async () => {
    root = createRoot(container);
    root.render(
      <LocaleProvider>
        <WalletProvider config={null} identity={null} local={{ store }}>
          <ShellProvider interface="desktop">
            <Probe />
            <DesktopOverlayHost />
            <ProofHost />
          </ShellProvider>
        </WalletProvider>
      </LocaleProvider>
    );
  });
}

function dialog(): HTMLElement {
  const element = document.querySelector<HTMLElement>('[role="dialog"]:has([data-shell-dialog])');
  expect(element).not.toBeNull();
  return element!;
}

function control(selector: string): HTMLElement {
  const element = document.querySelector<HTMLElement>(selector);
  expect(element).not.toBeNull();
  return element!;
}

async function back() {
  await act(async () => {
    const event = new Promise<void>((resolve) =>
      window.addEventListener('popstate', () => resolve(), { once: true })
    );
    shell.pop();
    await event;
  });
}

beforeEach(() => {
  const bytes = structuredClone(new Uint8Array());
  vi.stubGlobal('Uint8Array', bytes.constructor);
  vi.stubGlobal('ArrayBuffer', bytes.buffer.constructor);
  vi.stubGlobal('crypto', webcrypto);
  localStorage.clear();
  sessionStorage.clear();
  store = createMemoryStore();
  document.documentElement.setAttribute('data-interface', 'desktop');
  document.documentElement.setAttribute('data-motion', 'reduced');
  document.documentElement.setAttribute('data-input', 'keyboard');
  container = document.createElement('div');
  document.body.appendChild(container);
  removers = [];
  root = null;
  preferences = preferencesRepository.read();
  preferencesRepository.write({
    ...preferences,
    language: 'en',
    networks: [
      {
        ...virtualNetwork(VIRTUAL_CHAIN_ID_BASE + 1, 'Virtual network'),
        rpcUrl: PAXEER_CONFIG.explorerBase,
      },
    ],
  });
});

afterEach(async () => {
  await act(async () => {
    root?.unmount();
  });
  removers.forEach((remove) => remove());
  resetProofForTests();
  container.remove();
  preferencesRepository.write(preferences);
  document.documentElement.removeAttribute('data-motion');
  document.documentElement.removeAttribute('data-input');
  vi.unstubAllGlobals();
});

function nullAnchorPresentsCurrencyAsADialog() {
  const ref = { current: null };
  removers.push(registerDesktopAnchor('settings', ref));
  const location = initialLocation('portfolio');
  const frame = {
    id: 'currency',
    route: { name: 'settings', page: 'preferences/currency' } as const,
  };
  const scene = presentLocation({ ...location, sheets: [[frame]] }, desktopPresentation, {
    anchors: new Set<ShellRouteName>(['settings']),
    anchorOf: () => ref,
  });
  expect(desktopAnchor('settings')).toBeNull();
  expect(scene.popover).toBeNull();
  expect(scene.modal).toMatchObject({ frame, width: 420, form: 'dialog', fromPopover: true });
}
test(nullAnchorPresentsCurrencyAsADialog.name, nullAnchorPresentsCurrencyAsADialog);

async function coldPreferenceAddressesShowTheirListsInDialogs() {
  removers.push(registerDesktopAnchor('settings', { current: null }));
  for (const [page, title] of [
    ['preferences/currency', 'Currency'],
    ['preferences/language', 'Language'],
  ]) {
    await mount(`/wallet/?screen=settings&page=${page}`);
    const panel = dialog();
    expect(panel.querySelector('h2')?.textContent).toBe(title);
    expect(panel.querySelector('[role="listbox"]')?.getAttribute('aria-label')).toBe(title);
    expect(panel.querySelectorAll('[role="option"]').length).toBeGreaterThan(1);
    expect(panel.contains(document.activeElement)).toBe(true);
    expect(panel.querySelector('h2')).toBe(document.activeElement);
    expect(document.querySelector('[data-overlay="popover"]')).toBeNull();
    await act(async () => root?.unmount());
    root = null;
  }
}
test(
  coldPreferenceAddressesShowTheirListsInDialogs.name,
  coldPreferenceAddressesShowTheirListsInDialogs
);

async function anAnchorAssignedAfterRegistrationOpensAPopover() {
  const anchor = document.createElement('button');
  document.body.appendChild(anchor);
  removers.push(() => anchor.remove());
  const ref = { current: null as HTMLElement | null };
  removers.push(registerDesktopAnchor('settings', ref));
  await mount();
  await run(() => {
    ref.current = anchor;
    shell.openSheet({ name: 'settings', page: 'preferences/currency' });
  });
  expect(desktopAnchor('settings')).toBe(ref);
  expect(document.querySelector('[data-shell-popover="settings"] [role="listbox"]')).not.toBeNull();
  expect(document.querySelector('[data-shell-dialog]')).toBeNull();
}
test(
  anAnchorAssignedAfterRegistrationOpensAPopover.name,
  anAnchorAssignedAfterRegistrationOpensAPopover
);

async function heldRouteDialogsIgnoreEscapeCloseAndScrim() {
  await mount();
  await run(() => shell.openSheet({ name: 'receive' }));
  let release = () => {};
  await run(() => {
    release = shell.hold('receive');
  });
  const panel = dialog();
  const close = panel.querySelector<HTMLButtonElement>('[data-overlay-close]')!;
  expect(close.disabled).toBe(true);
  const scrim = panel.parentElement!.querySelector<HTMLElement>('[data-overlay-scrim]')!;
  await run(() => {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    close.click();
    scrim.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    scrim.click();
  });
  expect(dialog()).toBe(panel);
  expect(shell.location.sheets).toHaveLength(1);
  await run(release);
  expect(close.disabled).toBe(false);
  await back();
  expect(document.querySelector('[data-shell-dialog]')).toBeNull();
}
test(heldRouteDialogsIgnoreEscapeCloseAndScrim.name, heldRouteDialogsIgnoreEscapeCloseAndScrim);

async function changePinDialogStaysOpenOnEscapeDuringAHold() {
  await mount();
  await act(async () => wallet.createLocalWallet(PHRASE, PIN));
  expect(wallet.status).toBe('ready');
  await run(() => shell.openSheet({ name: 'settings', page: 'security/change-pin' }));
  const pin = control('[data-view="proof"] [data-part="pin-field"]');
  for (const key of PIN) {
    await run(() => pin.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true })));
  }
  await run(() => control('[data-part="proof-approve"]').click());
  expect(document.querySelector('[data-view="proof"]')).toBeNull();
  const panel = dialog();
  expect(panel.querySelector('h2')?.textContent).toBe('Change PIN');
  expect(panel.querySelector('[data-security-page="security/change-pin"]')).not.toBeNull();
  let release = () => {};
  await run(() => {
    release = shell.hold('security-change-pin');
  });
  await run(() =>
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  );
  expect(dialog()).toBe(panel);
  expect(panel.querySelector<HTMLButtonElement>('[data-overlay-close]')?.disabled).toBe(true);
  await run(release);
}
test(changePinDialogStaysOpenOnEscapeDuringAHold.name, changePinDialogStaysOpenOnEscapeDuringAHold);

async function receivePageChangesFocusTheDialogAndBackRestoresTheNetwork() {
  await mount();
  await act(async () => wallet.createLocalWallet(PHRASE, PIN));
  expect(wallet.status).toBe('ready');
  await run(() => shell.openSheet({ name: 'receive' }));
  const panel = dialog();
  const network = Array.from(panel.querySelectorAll<HTMLButtonElement>('button')).find((button) =>
    button.textContent?.includes('Virtual network')
  )!;
  expect(network).toBeDefined();
  await run(() => {
    network.focus();
    network.click();
  });
  expect(dialog()).toBe(panel);
  expect(panel.querySelector('[data-receive-page="address"]:not([hidden])')).not.toBeNull();
  expect(panel.querySelector('h2')).toBe(document.activeElement);
  expect(document.activeElement?.closest('[hidden], [inert]')).toBeNull();
  await back();
  expect(document.activeElement).toBe(network);
  expect(network.closest('[hidden], [inert]')).toBeNull();
}
test(
  receivePageChangesFocusTheDialogAndBackRestoresTheNetwork.name,
  receivePageChangesFocusTheDialogAndBackRestoresTheNetwork
);

function aDialogFrameFocusesItsFirstEnabledField() {
  const frame = document.createElement('div');
  frame.innerHTML =
    '<input disabled><input aria-label="Name"><textarea aria-label="Notes"></textarea>';
  const title = document.createElement('h2');
  title.tabIndex = -1;
  container.append(title, frame);
  focusDesktopFrame(frame, title);
  expect(document.activeElement).toBe(frame.querySelector('input:not([disabled])'));
  const notes = frame.querySelector('textarea')!;
  focusDesktopFrame(frame, title, notes);
  expect(document.activeElement).toBe(notes);
}
test(aDialogFrameFocusesItsFirstEnabledField.name, aDialogFrameFocusesItsFirstEnabledField);
