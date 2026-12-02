// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ShellApi } from '../../context';

const shellState = vi.hoisted(() => ({
  iface: 'desktop' as 'desktop' | 'phone',
  navigate: null as unknown as ReturnType<typeof import('vitest').vi.fn>,
  openPage: null as unknown as ReturnType<typeof import('vitest').vi.fn>,
  theme: 'dark' as 'dark' | 'light',
  setSelection: null as unknown as ReturnType<typeof import('vitest').vi.fn>,
}));

vi.mock('@/widgets/shell/useShell', () => ({
  useShell: () =>
    ({
      interface: shellState.iface,
      navigate: shellState.navigate,
      openPage: shellState.openPage,
    }) as unknown as ShellApi,
}));
vi.mock('@/theme/ThemeProvider', () => ({
  useTheme: () => ({
    resolved: { id: shellState.theme },
    setSelection: shellState.setSelection,
  }),
}));
vi.mock('@/widgets/shell/kit', () => ({
  SvgIcon: ({ name }: { name: string }) => <span data-glyph={name} />,
}));

import CommandPalette from './CommandPalette';
import {
  getPaletteState,
  getRecentKeys,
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

function mount() {
  act(() => {
    root = createRoot(container);
    root.render(<CommandPalette />);
  });
}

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
  shellState.theme = 'dark';
  shellState.navigate = vi.fn();
  shellState.openPage = vi.fn();
  shellState.setSelection = vi.fn();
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
  it('opens on a call made before the palette mounted, with the field focused', () => {
    openPalette();
    mount();
    expect(document.activeElement).toBe(field());
    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog?.getAttribute('aria-modal')).toBe('true');
    // The overlay kit's lock: no style on the page, the lock mark set, a wheel over the page cancelled.
    expect(document.documentElement.style.overflow).toBe('');
    expect(document.documentElement.hasAttribute('data-scroll-locked')).toBe(true);
    expect(wheelOverPage()).toBe(true);
  });

  it('makes the page behind inert and hidden while open, and gives it back before focus returns', () => {
    openPalette();
    mount();
    expect(opener.getAttribute('aria-hidden')).toBe('true');
    expect(container.getAttribute('aria-hidden')).toBe('true');
    expect(document.querySelector('[data-command-palette]')?.hasAttribute('aria-hidden')).toBe(false);
    let hiddenAtFocus: string | null = 'unset';
    opener.addEventListener('focus', () => {
      hiddenAtFocus = opener.getAttribute('aria-hidden');
    });
    press('Escape');
    expect(hiddenAtFocus).toBeNull();
    expect(document.activeElement).toBe(opener);
    expect(container.hasAttribute('aria-hidden')).toBe(false);
  });

  it('opens and closes with Ctrl K and opens with "/" outside a field', () => {
    mount();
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
      opener.dispatchEvent(new KeyboardEvent('keydown', { key: '/', bubbles: true, cancelable: true }));
    });
    expect(getPaletteState().open).toBe(true);
  });

  it('draws nothing on the phone interface and closes a pending opening', () => {
    shellState.iface = 'phone';
    openPalette();
    mount();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(getPaletteState().open).toBe(false);
  });

  it('runs a "g" sequence through the shell', () => {
    mount();
    act(() => {
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'g', bubbles: true }));
      document.body.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'a', bubbles: true, cancelable: true })
      );
    });
    expect(shellState.navigate).toHaveBeenCalledWith({ screen: 'transactions' });
  });
});

describe('the list', () => {
  it('shows the pages for an empty query, with the shortcut hints', () => {
    openPalette();
    mount();
    expect(groupLabels()).toEqual([paletteText('group.pages')]);
    const titles = options().map((o) => o.textContent);
    expect(titles[0]).toContain('Wallet');
    expect(titles[0]).toContain('G');
    expect(titles[0]).toContain('W');
    type('names');
    expect(activeOption()?.textContent).toContain('Names');
  });

  it('finds an item of every group, built in or registered by a view', () => {
    registerPaletteItems('accounts', () => [fake('a1', 'accounts', 'Main account')]);
    registerPaletteItems('portfolio', () => [
      { ...fake('pax', 'tokens', 'Paxeer'), keywords: ['PAX'], hint: 'PAX' },
    ]);
    registerPaletteItems('contacts', () => [fake('ana', 'contacts', 'Ana Lima')]);
    openPalette();
    mount();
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

  it('reads a function source again at each opening', () => {
    let name = 'Qfirst';
    registerPaletteItems('accounts', () => [fake('a', 'accounts', name)]);
    openPalette();
    mount();
    type('qfirst');
    expect(options()).toHaveLength(1);
    press('Escape');
    name = 'Qsecond';
    act(() => openPalette());
    type('qsecond');
    expect(options()[0]?.textContent).toContain('Qsecond');
  });

  it('says so when nothing matches', () => {
    openPalette();
    mount();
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
  it('lists the tab pages in tab order, then Settings, then every other page by title; Wallet is selected', () => {
    // Registered before the palette's own items, so registration order alone would put them first.
    registerPaletteItems('discover', [
      fake('rankings', 'pages', 'Token rankings'),
      fake('explorer', 'pages', 'Open explorer'),
    ]);
    openPalette();
    mount();
    const titles = options().map((o) => o.querySelector('[data-palette-icon] + span')?.textContent ?? '');
    expect(titles.slice(0, 5)).toEqual(['Wallet', 'Swap', 'Activity', 'Discover', 'Settings']);
    const rest = titles.slice(5);
    expect(rest.length).toBeGreaterThan(1);
    expect(rest).toEqual([...rest].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' })));
    expect(activeOption()?.textContent).toContain('Wallet');
  });

  it('selects the first recent item when recents exist', () => {
    registerPaletteItems('discover', [fake('rankings', 'pages', 'Token rankings')]);
    recordRecent('discover:rankings');
    openPalette();
    mount();
    expect(activeOption()?.textContent).toContain('Token rankings');
    expect(options()[1]?.textContent).toContain('Wallet');
  });

  it('reserves the icon slot on every row and draws the group glyph for an item without one', () => {
    registerPaletteItems('pns', [fake('register', 'pages', 'Register a name')]);
    registerPaletteItems('discover', [fake('rankings', 'actions', 'Token rankings')]);
    openPalette();
    mount();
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
  it('moves with the arrows, wraps, and jumps with Home and End', () => {
    openPalette();
    mount();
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

  it('runs the active item with Enter through the shell, closes and returns focus', () => {
    openPalette();
    mount();
    type('swap');
    expect(activeOption()?.textContent).toContain('Swap');
    press('Enter');
    expect(shellState.navigate).toHaveBeenCalledWith({ screen: 'swap' });
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(opener);
    expect(document.documentElement.hasAttribute('data-scroll-locked')).toBe(false);
    expect(wheelOverPage()).toBe(false);
  });

  it('opens a page outside the shell through openPage', () => {
    openPalette();
    mount();
    type('bridge');
    press('Enter');
    expect(shellState.openPage).toHaveBeenCalledWith('/surfaces/bridge/');
    expect(shellState.navigate).not.toHaveBeenCalled();
  });

  it('opens a settings pane by its page', () => {
    openPalette();
    mount();
    type('change pin');
    press('Enter');
    expect(shellState.navigate).toHaveBeenCalledWith({ screen: 'settings', page: 'security/pin' });
  });

  it('closes with Escape without running anything and keeps focus in the field on Tab', () => {
    const run = vi.fn();
    registerPaletteItems('tokens', [fake('t', 'tokens', 'Token')]);
    openPalette();
    mount();
    press('Tab');
    expect(document.activeElement).toBe(field());
    press('Escape');
    expect(run).not.toHaveBeenCalled();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it('runs an item on click and lists it under recent at the next opening', () => {
    const run = vi.fn();
    registerPaletteItems('contacts', [fake('ana', 'contacts', 'Ana Lima', run)]);
    openPalette();
    mount();
    type('ana lima');
    act(() => options()[0]!.click());
    expect(run).toHaveBeenCalledTimes(1);
    expect(getRecentKeys()).toEqual(['contacts:ana']);
    act(() => openPalette());
    expect(groupLabels()).toEqual([paletteText('group.recent'), paletteText('group.pages')]);
    expect(options()[0]?.textContent).toContain('Ana Lima');
  });

  it('switches the theme to the other one', () => {
    openPalette();
    mount();
    type('dark');
    expect(activeOption()?.textContent).toContain(paletteText('action.themeLight'));
    shellState.theme = 'dark';
    press('Enter');
    expect(shellState.setSelection).toHaveBeenCalledWith({ theme: 'light' });
  });

  it('closes on a press of the scrim', () => {
    openPalette();
    mount();
    const scrim = document.querySelector('[data-command-palette] > [aria-hidden="true"]');
    act(() => {
      scrim?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    });
    expect(getPaletteState().open).toBe(false);
  });
});

describe('a late registration', () => {
  it('lists a source registered while the palette is open, and drops it when it is removed', () => {
    openPalette();
    mount();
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

  it('lists a source registered after the palette mounted and closed, at the next opening, and runs it', () => {
    mount();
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
  it('keeps an inert panel without roles for the exit, then removes it', () => {
    vi.useFakeTimers();
    try {
      openPalette();
      mount();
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
