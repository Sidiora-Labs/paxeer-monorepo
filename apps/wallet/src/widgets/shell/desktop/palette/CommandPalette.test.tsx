// @vitest-environment jsdom
import { randomBytes, webcrypto } from 'node:crypto';
import { act, useLayoutEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, test, vi } from 'vitest';
import type { ShellApi } from '../../context';

import { WalletProvider, useWallet, type WalletContextValue } from '@/wallet/WalletProvider';
import { createMemoryStore } from '@/lib/wallet/v2/store';
import { custodyChoiceRepository } from '@/platform/storage/repositories';
import { ShellProvider } from '@/widgets/shell/ShellProvider';
import { useShell } from '@/widgets/shell/useShell';
import { ThemeProvider, useTheme, type ThemeContextValue } from '@/theme/ThemeProvider';
import { ThemeEnvironmentStore } from '@/theme/environment';
import { DEFAULT_ENVIRONMENT } from '@/theme/schema';
import { LockGate } from '@/widgets/lock/LockGate';
import {
  desktopPresentation,
  getShellRoute,
  shellPageComponent,
} from '@/widgets/shell/registerShellRoute';
import '@/widgets/shell/routeRegistry';
import { builtinItems, SURFACE_PAGES, type PaletteWallet } from './builtins';

const shellState = { iface: 'desktop' as 'desktop' | 'phone' };
const phraseStore = createMemoryStore();
const keyStore = createMemoryStore();
const emptyStore = createMemoryStore();
const environment = new ThemeEnvironmentStore({ ...DEFAULT_ENVIRONMENT, colorScheme: 'dark' });
let currentShell: ShellApi;
let currentWallet: WalletContextValue;
let currentTheme: ThemeContextValue;

function Observe() {
  const shell = useShell();
  const wallet = useWallet();
  const theme = useTheme();
  useLayoutEffect(() => {
    currentShell = shell;
    currentWallet = wallet;
    currentTheme = theme;
  });
  return null;
}

function ObserveWallet() {
  const wallet = useWallet();
  useLayoutEffect(() => {
    currentWallet = wallet;
  });
  return null;
}

import CommandPalette, { paletteSections } from './CommandPalette';
import {
  getPaletteState,
  getRecentKeys,
  collectPaletteItems,
  openPalette,
  recordRecent,
  registerPaletteItems,
  resetPaletteForTests,
  type PaletteItem,
} from './registry';
import { paletteText } from './wording';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let container: HTMLDivElement;
let opener: HTMLButtonElement;

async function mount(store = phraseStore, lockGate = false) {
  await act(async () => {
    root = createRoot(container);
    root.render(
      <WalletProvider config={null} identity={null} local={{ store }}>
        <ThemeProvider environment={environment} storage={null}>
          <ShellProvider
            interface={shellState.iface}
            routerPush={(path) => history.pushState(null, '', path)}
          >
            <Observe />
            {lockGate ? (
              <LockGate>
                <CommandPalette />
              </LockGate>
            ) : (
              <CommandPalette />
            )}
          </ShellProvider>
        </ThemeProvider>
      </WalletProvider>
    );
  });
}

const nativeGlobals = ['crypto', 'Uint8Array', 'ArrayBuffer'].map(
  (name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)!] as const
);

beforeAll(async () => {
  const bytes = structuredClone(new Uint8Array());
  Object.defineProperty(globalThis, 'crypto', { configurable: true, value: webcrypto });
  Object.defineProperty(globalThis, 'Uint8Array', { configurable: true, value: bytes.constructor });
  Object.defineProperty(globalThis, 'ArrayBuffer', {
    configurable: true,
    value: bytes.buffer.constructor,
  });
  const seed = document.createElement('div');
  for (const store of [phraseStore, keyStore]) {
    const seedRoot = createRoot(seed);
    await act(async () => {
      seedRoot.render(
        <WalletProvider config={null} identity={null} local={{ store }}>
          <ObserveWallet />
        </WalletProvider>
      );
    });
    await act(async () => {
      if (store === phraseStore) {
        const phrase = await currentWallet.generateLocalPhrase();
        await currentWallet.createLocalWallet(phrase, '593827');
      } else {
        await currentWallet.importLocalKey(`0x${randomBytes(32).toString('hex')}`, '593827');
      }
    });
    await act(async () => seedRoot.unmount());
  }
});

afterAll(() => {
  for (const [name, descriptor] of nativeGlobals)
    Object.defineProperty(globalThis, name, descriptor);
});

function field(): HTMLInputElement {
  const el = document.querySelector<HTMLInputElement>('[role="combobox"]');
  if (!el) throw new Error('The palette is not open');
  return el;
}

function press(key: string, init: KeyboardEventInit = {}) {
  act(() => {
    field().dispatchEvent(
      new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init })
    );
  });
}

function type(text: string) {
  const input = field();
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  act(() => {
    setter.call(input, text);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

function options(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>('[role="option"]')];
}

function activeOption(): HTMLElement | null {
  const id = field().getAttribute('aria-activedescendant');
  return id ? document.getElementById(id) : null;
}

function groupLabels(): string[] {
  return [...document.querySelectorAll('[role="group"]')].map((g) => {
    const id = g.getAttribute('aria-labelledby');
    return (id && document.getElementById(id)?.textContent) || '';
  });
}

function fake(id: string, group: PaletteItem['group'], title: string, run = vi.fn()): PaletteItem {
  return { id, group, title, run };
}

beforeEach(() => {
  resetPaletteForTests();
  shellState.iface = 'desktop';
  localStorage.clear();
  sessionStorage.clear();
  custodyChoiceRepository.write('local');
  history.replaceState(null, '', '/wallet/?screen=portfolio');
  document.documentElement.setAttribute('data-interface', 'desktop');
  Element.prototype.scrollIntoView = vi.fn();
  container = document.createElement('div');
  document.body.append(container);
  opener = document.createElement('button');
  document.body.append(opener);
  opener.focus();
});

/** Whether a wheel over the page (outside the palette) was cancelled. */
function wheelOverPage(): boolean {
  const event = new WheelEvent('wheel', { deltaY: 40, bubbles: true, cancelable: true });
  document.body.dispatchEvent(event);
  return event.defaultPrevented;
}

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
  document.documentElement.removeAttribute('data-interface');
  document.documentElement.removeAttribute('style');
  document.documentElement.removeAttribute('data-scroll-locked');
  resetPaletteForTests();
});

describe('opening', () => {
  it('opens on a call made before the palette mounted, with the field focused', async () => {
    openPalette();
    await mount();
    expect(document.activeElement).toBe(field());
    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog?.getAttribute('aria-modal')).toBe('true');
    // The overlay kit's lock: no style on the page, the lock mark set, a wheel over the page cancelled.
    expect(document.documentElement.style.overflow).toBe('');
    expect(document.documentElement.hasAttribute('data-scroll-locked')).toBe(true);
    expect(wheelOverPage()).toBe(true);
  });

  it('makes the page behind inert and hidden while open, and gives it back before focus returns', async () => {
    openPalette();
    await mount();
    expect(opener.getAttribute('aria-hidden')).toBe('true');
    expect(container.getAttribute('aria-hidden')).toBe('true');
    expect(document.querySelector('[data-command-palette]')?.hasAttribute('aria-hidden')).toBe(
      false
    );
    let hiddenAtFocus: string | null = 'unset';
    opener.addEventListener('focus', () => {
      hiddenAtFocus = opener.getAttribute('aria-hidden');
    });
    press('Escape');
    expect(hiddenAtFocus).toBeNull();
    expect(document.activeElement).toBe(opener);
    expect(container.hasAttribute('aria-hidden')).toBe(false);
  });

  it('opens and closes with Ctrl K and opens with "/" outside a field', async () => {
    await mount();
    expect(document.querySelector('[role="combobox"]')).toBeNull();
    act(() => {
      document.body.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true, cancelable: true })
      );
    });
    expect(document.activeElement).toBe(field());
    press('k', { ctrlKey: true });
    expect(document.querySelector('[role="combobox"]')).toBeNull();
    expect(document.activeElement).toBe(opener);
    act(() => {
      opener.dispatchEvent(
        new KeyboardEvent('keydown', { key: '/', bubbles: true, cancelable: true })
      );
    });
    expect(getPaletteState().open).toBe(true);
  });

  it('draws nothing on the phone interface and closes a pending opening', async () => {
    shellState.iface = 'phone';
    openPalette();
    await mount();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(getPaletteState().open).toBe(false);
  });

  it('runs a "g" sequence through the shell', async () => {
    await mount();
    act(() => {
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'g', bubbles: true }));
      document.body.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'a', bubbles: true, cancelable: true })
      );
    });
    expect(currentShell.location.tab).toBe('transactions');
  });
});

describe('the list', () => {
  it('shows the pages for an empty query, with the shortcut hints', async () => {
    openPalette();
    await mount();
    expect(groupLabels()).toEqual([paletteText('group.pages')]);
    const titles = options().map((o) => o.textContent);
    expect(titles[0]).toContain('Wallet');
    expect(titles[0]).toContain('G');
    expect(titles[0]).toContain('W');
    type('names');
    expect(activeOption()?.textContent).toContain('Names');
  });

  it('finds an item of every group, built in or registered by a view', async () => {
    registerPaletteItems('accounts', () => [fake('a1', 'accounts', 'Main account')]);
    registerPaletteItems('portfolio', () => [
      { ...fake('pax', 'tokens', 'Paxeer'), keywords: ['PAX'], hint: 'PAX' },
    ]);
    registerPaletteItems('contacts', () => [fake('ana', 'contacts', 'Ana Lima')]);
    openPalette();
    await mount();
    const cases: [string, string, string][] = [
      ['activity', 'group.pages', 'Activity'],
      ['receive', 'group.actions', 'Receive'],
      ['main acc', 'group.accounts', 'Main account'],
      ['pax', 'group.tokens', 'Paxeer'],
      ['auto', 'group.settings', 'Auto-lock'],
      ['ana lima', 'group.contacts', 'Ana Lima'],
    ];
    for (const [query, group, title] of cases) {
      type(query);
      expect(groupLabels()).toContain(paletteText(group as 'group.pages'));
      expect(activeOption()?.textContent).toContain(title);
    }
  });

  it('reads a function source again at each opening', async () => {
    let name = 'Qfirst';
    registerPaletteItems('accounts', () => [fake('a', 'accounts', name)]);
    openPalette();
    await mount();
    type('qfirst');
    expect(options()).toHaveLength(1);
    press('Escape');
    name = 'Qsecond';
    act(() => openPalette());
    type('qsecond');
    expect(options()[0]?.textContent).toContain('Qsecond');
  });

  it('says so when nothing matches', async () => {
    openPalette();
    await mount();
    type('qqqzzz');
    expect(options()).toHaveLength(0);
    expect(document.querySelector('[role="listbox"]')?.hasAttribute('hidden')).toBe(true);
    expect(document.body.textContent).toContain(
      paletteText('palette.noResultTitle', { query: 'qqqzzz' })
    );
    expect(field().getAttribute('aria-expanded')).toBe('false');
    expect(field().hasAttribute('aria-activedescendant')).toBe(false);
  });
});

describe('the empty query and the icon slot', () => {
  it('lists the tab pages in tab order, then Names and Settings, then every other page by title; Wallet is selected', async () => {
    // Registered before the palette's own items, so registration order alone would put them first.
    registerPaletteItems('discover', [
      fake('rankings', 'pages', 'Token rankings'),
      fake('explorer', 'pages', 'Open explorer'),
    ]);
    openPalette();
    await mount();
    const titles = options().map(
      (o) => o.querySelector('[data-palette-icon] + span')?.textContent ?? ''
    );
    expect(titles.slice(0, 6)).toEqual([
      'Wallet',
      'Swap',
      'Activity',
      'Discover',
      'Names',
      'Settings',
    ]);
    const rest = titles.slice(6);
    expect(rest.length).toBeGreaterThan(1);
    expect(rest).toEqual(
      [...rest].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }))
    );
    expect(activeOption()?.textContent).toContain('Wallet');
  });

  it('selects the first recent item when recents exist', async () => {
    registerPaletteItems('discover', [fake('rankings', 'pages', 'Token rankings')]);
    recordRecent('discover:rankings');
    openPalette();
    await mount();
    expect(activeOption()?.textContent).toContain('Token rankings');
    expect(options()[1]?.textContent).toContain('Wallet');
  });

  it('reserves the icon slot on every row and draws the group glyph for an item without one', async () => {
    registerPaletteItems('pns', [fake('register', 'pages', 'Register a name')]);
    registerPaletteItems('discover', [fake('rankings', 'actions', 'Token rankings')]);
    openPalette();
    await mount();
    type('a');
    const rows = options();
    expect(rows.length).toBeGreaterThan(2);
    for (const row of rows) {
      const slots = row.querySelectorAll('[data-palette-icon]');
      expect(slots).toHaveLength(1);
      expect(slots[0]?.firstElementChild).not.toBeNull();
      // The slot comes before the title on every row, so every title starts at the same place.
      expect(slots[0]?.nextElementSibling?.textContent).toBeTruthy();
    }
    const glyph = (title: string) =>
      rows
        .find((r) => r.textContent?.includes(title))
        ?.querySelector('[data-palette-icon] svg')
        ?.getAttribute('class');
    expect(glyph('Register a name')).toContain('layout-grid');
    expect(glyph('Token rankings')).toContain('command');
  });
});

describe('the keyboard in the palette', () => {
  it('moves with the arrows, wraps, and jumps with Home and End', async () => {
    openPalette();
    await mount();
    const all = options();
    expect(activeOption()).toBe(all[0]);
    expect(all[0]?.getAttribute('aria-selected')).toBe('true');
    press('ArrowDown');
    expect(activeOption()).toBe(all[1]);
    press('ArrowUp');
    press('ArrowUp');
    expect(activeOption()).toBe(all[all.length - 1]);
    press('Home');
    expect(activeOption()).toBe(all[0]);
    press('End');
    expect(activeOption()).toBe(all[all.length - 1]);
    press('ArrowDown');
    expect(activeOption()).toBe(all[0]);
  });

  it('runs the active item with Enter through the shell, closes and returns focus', async () => {
    openPalette();
    await mount();
    type('swap');
    expect(activeOption()?.textContent).toContain('Swap');
    press('Enter');
    expect(currentShell.location.tab).toBe('swap');
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(opener);
    expect(document.documentElement.hasAttribute('data-scroll-locked')).toBe(false);
    expect(wheelOverPage()).toBe(false);
  });

  it('opens a page outside the shell through openPage', async () => {
    openPalette();
    await mount();
    type('bridge');
    press('Enter');
    expect(window.location.pathname).toBe('/surfaces/bridge/');
    expect(currentShell.location.tab).toBe('portfolio');
  });

  it('opens a settings pane by its page', async () => {
    openPalette();
    await mount();
    type('change pin');
    press('Enter');
    expect(currentShell.location.sheets.at(-1)?.at(-1)?.route).toEqual({
      name: 'settings',
      page: 'security/change-pin',
    });
  });

  it('closes with Escape without running anything and keeps focus in the field on Tab', async () => {
    const run = vi.fn();
    registerPaletteItems('tokens', [fake('t', 'tokens', 'Token')]);
    openPalette();
    await mount();
    press('Tab');
    expect(document.activeElement).toBe(field());
    press('Escape');
    expect(run).not.toHaveBeenCalled();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it('runs an item on click and lists it under recent at the next opening', async () => {
    const run = vi.fn();
    registerPaletteItems('contacts', [fake('ana', 'contacts', 'Ana Lima', run)]);
    openPalette();
    await mount();
    type('ana lima');
    act(() => options()[0]!.click());
    expect(run).toHaveBeenCalledTimes(1);
    expect(getRecentKeys()).toEqual(['contacts:ana']);
    act(() => openPalette());
    expect(groupLabels()).toEqual([paletteText('group.recent'), paletteText('group.pages')]);
    expect(options()[0]?.textContent).toContain('Ana Lima');
  });

  it('switches the theme to the other one', async () => {
    openPalette();
    await mount();
    type('dark');
    expect(activeOption()?.textContent).toContain(paletteText('action.themeLight'));
    press('Enter');
    expect(currentTheme.resolved.id).toBe('light');
  });

  it('closes on a press of the scrim', async () => {
    openPalette();
    await mount();
    const scrim = document.querySelector('[data-command-palette] > [aria-hidden="true"]');
    act(() => {
      scrim?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    });
    expect(getPaletteState().open).toBe(false);
  });
});

describe('a late registration', () => {
  it('lists a source registered while the palette is open, and drops it when it is removed', async () => {
    openPalette();
    await mount();
    type('lock');
    expect(options().some((o) => o.textContent?.includes('Lock wallet'))).toBe(false);
    let off = () => {};
    act(() => {
      off = registerPaletteItems('lock', [fake('lock.lock-wallet', 'actions', 'Lock wallet')]);
    });
    expect(options()[0]?.textContent).toContain('Lock wallet');
    act(() => off());
    expect(options().some((o) => o.textContent?.includes('Lock wallet'))).toBe(false);
  });

  it('lists a source registered after the palette mounted and closed, at the next opening, and runs it', async () => {
    await mount();
    act(() => openPalette());
    press('Escape');
    const run = vi.fn();
    act(() => {
      registerPaletteItems('lock', [fake('lock.lock-wallet', 'actions', 'Lock wallet', run)]);
    });
    act(() => openPalette());
    type('lock');
    expect(activeOption()?.textContent).toContain('Lock wallet');
    press('Enter');
    expect(run).toHaveBeenCalledTimes(1);
  });
});

describe('closing', () => {
  it('keeps an inert panel without roles for the exit, then removes it', async () => {
    vi.useFakeTimers();
    try {
      openPalette();
      await mount();
      press('Escape');
      const layer = document.querySelector('[data-command-palette]');
      expect(layer).not.toBeNull();
      expect(layer?.hasAttribute('inert')).toBe(true);
      expect(document.querySelector('[role="dialog"], [role="combobox"]')).toBeNull();
      expect(document.documentElement.style.overflow).toBe('');
      expect(document.documentElement.hasAttribute('data-scroll-locked')).toBe(false);
      expect(wheelOverPage()).toBe(false);
      act(() => {
        vi.advanceTimersByTime(200);
      });
      expect(document.querySelector('[data-command-palette]')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});

async function everySettingsItemOpensItsRegisteredPage() {
  await mount();
  const wallet = currentWallet;
  const items = [
    ...builtinItems(null, wallet, false),
    ...builtinItems(null, { ...wallet, mode: 'embedded' }, false),
  ].filter((item) => item.group === 'settings');
  const expected = [
    'account',
    'preferences',
    'appearance',
    'network',
    'notifications',
    'contacts',
    'security',
    'security/change-pin',
    'security/auto-lock',
    'security/device-lock',
    'security/recovery-phrase',
    'security/private-key',
    'advanced',
    'about',
  ];
  const opened = new Set<string>();
  for (const item of items) {
    act(() => item.run(currentShell));
    const route = currentShell.location.sheets.at(-1)?.at(-1)?.route;
    expect(route?.name).toBe('settings');
    if (!route || route.name !== 'settings' || !route.page)
      throw new Error('A Settings page is required');
    expect(shellPageComponent('settings', route.page), item.title).toBeDefined();
    expect(getShellRoute('settings')?.pages).toHaveProperty(route.page);
    opened.add(route.page);
  }
  expect([...opened].sort()).toEqual([...expected].sort());
  expect(desktopPresentation({ name: 'settings', page: 'security/change-pin' })).toMatchObject({
    form: 'dialog',
    width: 420,
  });
  for (const page of ['security/recovery-phrase', 'security/private-key']) {
    expect(desktopPresentation({ name: 'settings', page })).toMatchObject({ form: 'pane' });
  }
}

test('everySettingsItemOpensItsRegisteredPage', everySettingsItemOpensItsRegisteredPage);

async function securityItemsFollowTheAccountModeAndLocalPin() {
  await mount();
  const local = currentWallet;
  const securityTitles = (wallet: PaletteWallet) =>
    builtinItems(null, wallet, false)
      .filter((item) => item.group === 'settings')
      .map((item) => item.title);
  const localTitles = securityTitles(local);
  for (const key of [
    'settings.pin',
    'settings.phrase',
    'settings.key',
    'settings.autoLock',
  ] as const) {
    expect(localTitles).toContain(paletteText(key));
  }
  expect(localTitles).not.toContain(paletteText('settings.deviceLock'));
  for (const mode of ['embedded', 'injected', null] as const) {
    const titles = securityTitles({ ...local, mode });
    for (const key of [
      'settings.pin',
      'settings.phrase',
      'settings.key',
      'settings.autoLock',
    ] as const) {
      expect(titles).not.toContain(paletteText(key));
    }
    expect(titles.includes(paletteText('settings.deviceLock'))).toBe(mode === 'embedded');
    const ranked = builtinItems(null, { ...local, mode }, false).map((item, order) => ({
      ...item,
      order,
      key: `palette:${item.id}`,
      source: 'palette',
    }));
    expect(
      paletteSections(ranked, 'pin', [])
        .flatMap((section) => section.rows)
        .some((item) => item.title === paletteText('settings.pin'))
    ).toBe(false);
  }
  for (const wallet of [
    { ...local, hasLocalWallet: false },
    { ...local, localState: { ...local.localState, hasWallet: false } },
  ]) {
    expect(securityTitles(wallet)).not.toContain(paletteText('settings.pin'));
    expect(securityTitles(wallet)).not.toContain(paletteText('settings.phrase'));
    expect(securityTitles(wallet)).not.toContain(paletteText('settings.key'));
  }
  act(() => openPalette());
  type('pin');
  expect(options().some((row) => row.textContent?.includes(paletteText('settings.pin')))).toBe(
    true
  );
}

test('securityItemsFollowTheAccountModeAndLocalPin', securityItemsFollowTheAccountModeAndLocalPin);

async function aKeyOnlyWalletOffersItsPrivateKeyWithoutARecoveryPhrase() {
  await mount(keyStore);
  expect(currentWallet.localState.kind).toBe('single-key');
  act(() => openPalette());
  type('recovery phrase');
  expect(options().some((row) => row.textContent?.includes(paletteText('settings.phrase')))).toBe(
    false
  );
  type('private key');
  expect(activeOption()?.textContent).toContain(paletteText('settings.key'));
  press('Enter');
  expect(currentShell.location.sheets.at(-1)?.at(-1)?.route).toEqual({
    name: 'settings',
    page: 'security/private-key',
  });
}

test(
  'aKeyOnlyWalletOffersItsPrivateKeyWithoutARecoveryPhrase',
  aKeyOnlyWalletOffersItsPrivateKeyWithoutARecoveryPhrase
);

async function anAccountWithoutALocalWalletOffersNoLocalSecuritySteps() {
  await mount(emptyStore);
  expect(currentWallet.hasLocalWallet).toBe(false);
  act(() => openPalette());
  for (const query of [
    'change pin',
    'recovery phrase',
    'private key',
    'auto-lock',
    'device lock',
  ]) {
    type(query);
    expect(
      options().filter((row) =>
        ['Change PIN', 'Show recovery phrase', 'Show private key', 'Auto-lock', 'Device lock'].some(
          (title) => row.textContent?.startsWith(title)
        )
      )
    ).toHaveLength(0);
  }
}

test(
  'anAccountWithoutALocalWalletOffersNoLocalSecuritySteps',
  anAccountWithoutALocalWalletOffersNoLocalSecuritySteps
);

async function heldSurfaceRowsStayOpenOnEnterAndClick() {
  await mount();
  let release = () => {};
  act(() => {
    release = currentShell.hold('send-progress');
    openPalette();
  });
  const originalUrl = window.location.href;
  for (const surface of SURFACE_PAGES) {
    type(paletteText(surface.title));
    const row = options().find(
      (option) =>
        option.querySelector('[data-palette-icon] + span')?.textContent ===
        paletteText(surface.title)
    );
    expect(row, surface.id).toBeDefined();
    expect(row?.getAttribute('aria-disabled')).toBe('true');
    expect(row?.textContent).toContain(paletteText('page.heldHint'));
    act(() => row!.click());
    press('Enter');
    expect(getPaletteState().open).toBe(true);
    expect(document.activeElement).toBe(field());
    expect(window.location.href).toBe(originalUrl);
    expect(getRecentKeys()).toEqual([]);
  }
  type('bridge');
  act(() => release());
  expect(activeOption()?.hasAttribute('aria-disabled')).toBe(false);
  expect(activeOption()?.textContent).not.toContain(paletteText('page.heldHint'));
  press('Enter');
  expect(getPaletteState().open).toBe(false);
  expect(window.location.pathname).toBe('/surfaces/bridge/');
  expect(getRecentKeys()).toEqual(['palette:page-surface-bridge']);
}

test('heldSurfaceRowsStayOpenOnEnterAndClick', heldSurfaceRowsStayOpenOnEnterAndClick);

async function surfaceRowsReflectAHoldStartedWhileThePaletteIsOpen() {
  await mount();
  act(() => openPalette());
  type('bridge');
  expect(activeOption()?.hasAttribute('aria-disabled')).toBe(false);
  const unheldItem = builtinItems(null, currentWallet, false).find(
    (item) => item.id === 'page-surface-bridge'
  )!;
  act(() => {
    currentShell.hold('swap-progress');
  });
  expect(activeOption()?.getAttribute('aria-disabled')).toBe('true');
  const originalUrl = window.location.href;
  act(() => unheldItem.run(currentShell));
  press('Enter');
  expect(window.location.href).toBe(originalUrl);
  expect(getPaletteState().open).toBe(true);
  expect(getRecentKeys()).toEqual([]);
}

test(
  'surfaceRowsReflectAHoldStartedWhileThePaletteIsOpen',
  surfaceRowsReflectAHoldStartedWhileThePaletteIsOpen
);

async function emptyQueryListsNamesAndEverySurfaceAfterTheTabs() {
  await mount();
  const sections = paletteSections(collectPaletteItems(), '');
  const pages = sections.find((section) => section.id === 'pages')!.rows;
  expect(pages.slice(0, 6).map((item) => item.title)).toEqual([
    'Wallet',
    'Swap',
    'Activity',
    'Discover',
    'Names',
    'Settings',
  ]);
  expect(pages).toHaveLength(6 + SURFACE_PAGES.length);
  for (const surface of SURFACE_PAGES) {
    expect(pages.map((item) => item.id)).toContain(`page-surface-${surface.id}`);
  }
  act(() => openPalette());
  expect(options()).toHaveLength(pages.length);
  expect(options()[4]?.textContent).toContain('Names');
}

test(
  emptyQueryListsNamesAndEverySurfaceAfterTheTabs.name,
  emptyQueryListsNamesAndEverySurfaceAfterTheTabs
);

async function emptyQueryCountsRecentItemsWithinFortyRows() {
  await mount();
  const page = builtinItems(null, currentWallet, false)[0]!;
  act(() => {
    registerPaletteItems(
      'extra',
      Array.from({ length: 45 }, (_, index) => ({
        ...page,
        id: `page-${index}`,
        title: `Page ${index}`,
      }))
    );
  });
  const items = collectPaletteItems();
  const recent = ['palette:page-names', 'palette:action-send'];
  const sections = paletteSections(items, '', recent);
  expect(sections.map((section) => section.id)).toEqual(['recent', 'pages']);
  expect(sections[0]!.rows.map((item) => item.key)).toEqual(recent);
  expect(sections[1]!.rows).toHaveLength(38);
  const rows = sections.flatMap((section) => section.rows);
  expect(rows).toHaveLength(40);
  expect(new Set(rows.map((item) => item.key)).size).toBe(40);
  expect(sections[1]!.rows.slice(0, 5).map((item) => item.title)).toEqual([
    'Wallet',
    'Swap',
    'Activity',
    'Discover',
    'Settings',
  ]);
}

test(emptyQueryCountsRecentItemsWithinFortyRows.name, emptyQueryCountsRecentItemsWithinFortyRows);

function pageKey(key: string, init: KeyboardEventInit = {}, target: HTMLElement = document.body) {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
  act(() => target.dispatchEvent(event));
  return event;
}

async function closeActionSheet() {
  await act(async () => {
    const popped = new Promise<void>((resolve) => {
      window.addEventListener('popstate', () => resolve(), { once: true });
    });
    currentShell.closeSheet();
    await popped;
  });
}

async function actionShortcutsOpenSendAndReceiveWithoutTakingTypedKeys() {
  await mount();
  expect(pageKey('s').defaultPrevented).toBe(false);
  expect(currentShell.location.sheets).toHaveLength(0);
  expect(pageKey('s', { altKey: true }).defaultPrevented).toBe(true);
  expect(currentShell.location.sheets.at(-1)?.at(-1)?.route.name).toBe('send');
  await closeActionSheet();
  expect(pageKey('r', { altKey: true }).defaultPrevented).toBe(true);
  expect(currentShell.location.sheets.at(-1)?.at(-1)?.route.name).toBe('receive');
  await closeActionSheet();
  act(() => openPalette());
  type('s');
  expect(pageKey('s', {}, field()).defaultPrevented).toBe(false);
  expect(field().value).toBe('s');
  expect(pageKey('r', { altKey: true }, field()).defaultPrevented).toBe(false);
  expect(currentShell.location.sheets).toHaveLength(0);
  type('send');
  const sendShortcut = activeOption()?.querySelector('[data-palette-shortcut]');
  expect(sendShortcut).not.toBeNull();
  expect(sendShortcut?.getAttribute('aria-label')).toBe('Alt + S');
  expect(sendShortcut?.textContent).toBe('AltS');
  type('receive');
  const receiveShortcut = activeOption()?.querySelector('[data-palette-shortcut]');
  expect(receiveShortcut).not.toBeNull();
  expect(receiveShortcut?.getAttribute('aria-label')).toBe('Alt + R');
  expect(receiveShortcut?.textContent).toBe('AltR');
}

test(
  actionShortcutsOpenSendAndReceiveWithoutTakingTypedKeys.name,
  actionShortcutsOpenSendAndReceiveWithoutTakingTypedKeys
);

async function actionShortcutsRespectFieldsDialogsHoldsAndThePhoneInterface() {
  await mount();
  const input = document.createElement('input');
  input.type = 'search';
  document.body.append(input);
  input.focus();
  expect(pageKey('s', { altKey: true }, input).defaultPrevented).toBe(false);
  const modal = document.createElement('div');
  modal.setAttribute('role', 'dialog');
  modal.setAttribute('aria-modal', 'true');
  document.body.append(modal);
  expect(pageKey('s', { altKey: true }).defaultPrevented).toBe(false);
  modal.remove();
  let release = () => {};
  act(() => {
    release = currentShell.hold('send-progress');
  });
  expect(pageKey('s', { altKey: true }).defaultPrevented).toBe(false);
  act(() => release());
  document.documentElement.setAttribute('data-interface', 'phone');
  expect(pageKey('s', { altKey: true }).defaultPrevented).toBe(false);
  document.documentElement.setAttribute('data-interface', 'desktop');
  expect(pageKey('s', { altKey: true, repeat: true }).defaultPrevented).toBe(false);
  expect(pageKey('s', { altKey: true, isComposing: true }).defaultPrevented).toBe(false);
  expect(pageKey('s', { altKey: true, ctrlKey: true }).defaultPrevented).toBe(false);
  expect(currentShell.location.sheets).toHaveLength(0);
  expect(getRecentKeys()).toEqual([]);
}

test(
  actionShortcutsRespectFieldsDialogsHoldsAndThePhoneInterface.name,
  actionShortcutsRespectFieldsDialogsHoldsAndThePhoneInterface
);

async function lockShortcutRunsTheRegisteredWalletLock() {
  await mount(phraseStore, true);
  await act(async () => currentWallet.unlockLocalPin('593827'));
  expect(currentWallet.status).toBe('ready');
  act(() => openPalette());
  type('lock wallet');
  const lockShortcut = activeOption()?.querySelector('[data-palette-shortcut]');
  expect(lockShortcut).not.toBeNull();
  expect(lockShortcut?.getAttribute('aria-label')).toBe('Alt + Shift + L');
  expect(lockShortcut?.textContent).toBe('AltShiftL');
  press('Escape');
  expect(pageKey('L', { shiftKey: true }).defaultPrevented).toBe(false);
  expect(currentWallet.status).toBe('ready');
  expect(pageKey('L', { altKey: true, shiftKey: true }).defaultPrevented).toBe(true);
  expect(currentWallet.status).toBe('locked');
  expect(collectPaletteItems().some((item) => item.key === 'lock:lock.lock-wallet')).toBe(false);
  expect(pageKey('L', { altKey: true, shiftKey: true }).defaultPrevented).toBe(false);
}

test(lockShortcutRunsTheRegisteredWalletLock.name, lockShortcutRunsTheRegisteredWalletLock);

async function runningAnItemRestoresItFirstInRecentsAfterRemount() {
  await mount();
  act(() => openPalette());
  type('names');
  press('Enter');
  expect(currentShell.location.stack.at(-1)?.name).toBe('pns');
  act(() => root!.unmount());
  root = null;
  resetPaletteForTests();
  await mount();
  act(() => openPalette());
  expect(getRecentKeys()[0]).toBe('palette:page-names');
  expect(groupLabels()[0]).toBe(paletteText('group.recent'));
  expect(options()[0]?.textContent).toContain('Names');
}

test(
  runningAnItemRestoresItFirstInRecentsAfterRemount.name,
  runningAnItemRestoresItFirstInRecentsAfterRemount
);
