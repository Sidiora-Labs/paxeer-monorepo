// @vitest-environment jsdom
import React, { act } from 'react';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { WagmiProvider } from 'wagmi';
import { connect } from 'wagmi/actions';
import { PathnameContext } from 'next/dist/shared/lib/hooks-client-context.shared-runtime';
import {
  AppRouterContext,
  type AppRouterInstance,
} from 'next/dist/shared/lib/app-router-context.shared-runtime';
import { WalletRuntimeProvider } from '@/core/wallet-sdk/runtime';
import { applySurfaceTestStyle } from '@/core/app-foundation/surface-test-style';
import { assertControlEdges } from '@/core/app-foundation/control-edges.test-support';
import {
  clearNavigationSession,
  installNavigationSession,
  makeNavigationConfig,
} from './navigation-session.fixture';
import { closeAccountMenu } from './account-menu-store';
import { closeAuthModal, openAuthModal } from './auth-modal-store';

vi.mock('next/image', async (importOriginal) => {
  const mod = await importOriginal<{ default: unknown }>();
  const cjs = mod.default as { default?: unknown } | undefined;
  return {
    ...mod,
    default: cjs && typeof cjs === 'object' && 'default' in cjs ? cjs.default : mod.default,
  };
});
vi.mock('@/core/market/use-profile', () => ({
  useProfile: () => ({ data: { displayName: 'Mara Quill', avatarUrl: null } }),
}));
vi.mock('@/widgets/trade/home-chain', () => ({
  homeBalanceReader: () => ({ readBalance: async () => 36_357_687n }),
}));

// Every read goes to a closed local port; fetch refuses outright.
process.env.NEXT_PUBLIC_DATA_API_URL = 'http://127.0.0.1:1';
process.env.NEXT_PUBLIC_METADATA_API_URL = 'http://127.0.0.1:1';
process.env.NEXT_PUBLIC_GATEWAY_URL = 'http://127.0.0.1:1';
process.env.NEXT_PUBLIC_PNL_API_URL = 'http://127.0.0.1:1';

const { default: TopBar } = await import('./top-bar');
const { openSearchPalette, closeSearchPalette } = await import('./global-search');

const originalFetch = globalThis.fetch;
beforeAll(() => {
  applySurfaceTestStyle();
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.fetch = async () => {
    throw new TypeError('No network in this suite');
  };
  window.matchMedia = (query: string) =>
    ({
      matches: /min-width/.test(query),
      media: query,
      onchange: null,
      addEventListener() {},
      removeEventListener() {},
      addListener() {},
      removeListener() {},
      dispatchEvent: () => false,
    }) as MediaQueryList;
});
afterAll(() => {
  globalThis.fetch = originalFetch;
});

const router = {
  back() {},
  forward() {},
  refresh() {},
  push() {},
  replace() {},
  prefetch() {},
} as unknown as AppRouterInstance;

const mounted: Array<{ root: Root; queries: QueryClient }> = [];
afterEach(async () => {
  for (const { root, queries } of mounted.splice(0)) {
    await act(async () => root.unmount());
    queries.clear();
  }
  closeAccountMenu();
  closeAuthModal();
  clearNavigationSession();
  document.body.innerHTML = '';
});

async function frames(count = 3) {
  for (let i = 0; i < count; i += 1)
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
}

async function renderBar(signedIn: boolean) {
  const config = makeNavigationConfig();
  const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  mounted.push({ root, queries });
  await act(async () =>
    root.render(
      <WagmiProvider config={config}>
        <QueryClientProvider client={queries}>
          <AppRouterContext.Provider value={router}>
            <PathnameContext.Provider value="/">
              <WalletRuntimeProvider>
                <TopBar />
              </WalletRuntimeProvider>
            </PathnameContext.Provider>
          </AppRouterContext.Provider>
        </QueryClientProvider>
      </WagmiProvider>
    )
  );
  if (signedIn) {
    await act(async () => {
      await connect(config, { connector: config.connectors[0] });
    });
    await act(async () => installNavigationSession());
  }
  await frames();
  return container.querySelector('header')!;
}

const classes = (element: Element | null | undefined) =>
  (element?.getAttribute('class') ?? '').split(/\s+/).filter(Boolean);
const PASTE = 'button[aria-label="Open a coin from a pasted address"]';
const named = (element: Element) =>
  element.getAttribute('aria-label') ?? element.textContent?.trim() ?? '';
/** Accessible names of the controls in the bar's right-hand cluster, in document order. */
const clusterNames = (header: Element) =>
  [...header.querySelectorAll('[data-bar-actions] a, [data-bar-actions] button')]
    .filter((element) => !element.closest('dialog, [role="dialog"], [role="menu"]'))
    .map(named);

const CUT = /(?:^|:)(?:truncate|text-ellipsis|text-clip|line-clamp-\d+|overflow-ellipsis)$/;

/**
 * The words the bar's search field draws: the trigger's own words are hidden by the field, and
 * the field's word sits in their place, whole, at every width.
 */
function expectFieldWordsWhole(field: Element) {
  const trigger = field.querySelector(':scope > button[aria-haspopup="dialog"]')!;
  // The accessible name stays the full phrase with its shortcut.
  expect(trigger.getAttribute('aria-label')).toMatch(/^Search coins and users \(.+\)$/);
  // The trigger's long phrase is not drawn inside the bar; the field shows one word instead.
  expect(trigger.querySelector(':scope > span')?.textContent).toBe('Search coins and users');
  expect(classes(field)).toContain('[&>button>span]:hidden');
  const words = field.querySelectorAll('[data-search-word]');
  expect(words).toHaveLength(1);
  const word = words[0];
  expect(word.textContent).toBe('Search');
  // Decorative (the trigger's name carries the phrase), never in the way of the pointer.
  expect(word.getAttribute('aria-hidden')).toBe('true');
  expect(classes(word)).toEqual(
    expect.arrayContaining(['pointer-events-none', 'whitespace-nowrap', 'text-base', 'text-text-muted'])
  );
  expect(classes(word).filter((name) => /(?:^|:)hidden$/.test(name))).toEqual([]);
  expect(word.closest('[data-search-chips]')).toBeNull();
  expect(trigger.compareDocumentPosition(word) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  // No truncation on the words: not on the field's rules for its trigger, nor on the word itself.
  expect(classes(field).filter((name) => CUT.test(name))).toEqual([]);
  expect(classes(word).filter((name) => CUT.test(name))).toEqual([]);
}

async function barSearchFieldShowsItsWordsWhole() {
  // Signed out: the one field, filling the bar on a phone and 320 px wide from lg.
  const signedOut = await renderBar(false);
  expectFieldWordsWhole(signedOut.querySelector('[data-search-field]')!);
  expect(classes(signedOut.querySelector('[data-search-field]'))).not.toContain('hidden');
  // The palette's own field keeps its full placeholder.
  await act(async () => openSearchPalette());
  await frames();
  const input = document.querySelector<HTMLInputElement>('[data-slot="search-palette"] input')!;
  expect(input.getAttribute('placeholder')).toBe('Search coins and users');
  await act(async () => closeSearchPalette());
  for (const { root, queries } of mounted.splice(0)) {
    await act(async () => root.unmount());
    queries.clear();
  }
  clearNavigationSession();
  document.body.innerHTML = '';
  // Signed in: the desktop field reads the same.
  const signedIn = await renderBar(true);
  expectFieldWordsWhole(signedIn.querySelector('[data-search-field]')!);
}

it(barSearchFieldShowsItsWordsWhole.name, barSearchFieldShowsItsWordsWhole);

describe('top bar, signed out', () => {
  it('search field carries the paste chip and the shortcut chip inside its right end', async () => {
    const header = await renderBar(false);
    const field = header.querySelector('[data-search-field]')!;
    // One field at every width: it fills the bar on a phone and is 320 px wide from lg.
    expect(classes(field)).not.toContain('hidden');
    expect(classes(field)).toEqual(expect.arrayContaining(['flex-1', 'lg:w-80', 'lg:flex-none']));
    // 40 px high, 12 px radius, one step lighter than the bar, the word in the muted role.
    expect(classes(field)).toEqual(
      expect.arrayContaining([
        '[&>button]:h-10',
        '[&>button]:rounded-sm',
        '[&>button]:bg-surface-2',
        '[&>button]:text-text-muted',
      ])
    );
    const trigger = field.querySelector(':scope > button[aria-haspopup="dialog"]')!;
    expect(trigger.getAttribute('aria-label')).toMatch(/^Search coins and users/);
    // Paste lives in the field, after the trigger; no separate paste button anywhere in the bar.
    const pastes = header.querySelectorAll(PASTE);
    expect(pastes).toHaveLength(1);
    const chips = field.querySelector('[data-search-chips]')!;
    expect(chips.contains(pastes[0])).toBe(true);
    expect(trigger.compareDocumentPosition(chips) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // The paste word shows from lg; a phone gets the clipboard icon alone.
    const word = pastes[0].querySelector('[data-paste-word]')!;
    expect(word.textContent).toBe('Paste');
    expect(classes(word)).toEqual(expect.arrayContaining(['hidden', 'lg:inline']));
    expect(pastes[0].querySelector('svg')).not.toBeNull();
    // Shortcut chip after paste, desktop only, decorative (the trigger's name carries the key).
    const shortcut = chips.querySelector('[data-shortcut-chip]')!;
    expect(shortcut.getAttribute('aria-hidden')).toBe('true');
    expect(classes(shortcut)).toEqual(expect.arrayContaining(['hidden', 'lg:inline-flex', 'h-7']));
    expect(pastes[0].compareDocumentPosition(shortcut) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(header.querySelector('[data-search-icon]')).toBeNull();
    expect(assertControlEdges(header.outerHTML)).not.toMatch(/\bborder\b|border-[a-z]|\bring-/);
  });

  it('right cluster: quiet round create from md, then the accent sign-in; no account icon', async () => {
    const header = await renderBar(false);
    expect(clusterNames(header)).toEqual(['Create coin', 'Sign in']);
    const create = header.querySelector('a[aria-label="Create coin"]')!;
    expect(classes(create)).toEqual(
      expect.arrayContaining(['hidden', 'md:inline-flex', 'rounded-pill', 'bg-surface-2', 'size-9'])
    );
    expect(classes(create)).not.toContain('bg-accent');
    const signIn = [...header.querySelectorAll('button')].find(
      (button) => button.textContent?.trim() === 'Sign in'
    )!;
    expect(classes(signIn)).toEqual(
      expect.arrayContaining(['bg-accent', 'text-on-accent', 'h-10', 'rounded-sm'])
    );
    expect(classes(signIn)).not.toContain('bg-surface-inverse');
    expect(header.querySelector('button[aria-label="Open account menu"]')).toBeNull();
    expect(header.outerHTML).not.toMatch(/bg-surface-inverse|text-canvas/);
  });

  it('sign-in keeps the accent and dark text while it waits, at reduced strength', async () => {
    const header = await renderBar(false);
    const signIn = () =>
      [...header.querySelectorAll('button')].find((button) => button.textContent?.trim() === 'Sign in')!;
    expect(signIn().hasAttribute('data-waiting')).toBe(false);
    await act(async () => openAuthModal());
    expect(signIn().hasAttribute('data-waiting')).toBe(true);
    expect(classes(signIn())).toEqual(
      expect.arrayContaining(['data-waiting:opacity-60', 'disabled:bg-accent', 'disabled:text-on-accent'])
    );
    expect(classes(signIn())).not.toContain('disabled:text-text-disabled');
  });
});

describe('top bar, signed in', () => {
  it('balance pair, round icon buttons, then the 40 px avatar with its badge', async () => {
    const header = await renderBar(true);
    expect(clusterNames(header).map((name) => name.replace(/\s\(.*\)$/, ''))).toEqual([
      'USDL balance 36.36 USDL, open account menu',
      'Search coins and users',
      'Deposit',
      'Watchlist',
      'Create coin',
      'Account Mara Quill; open account menu',
    ]);
    const pair = header.querySelector<HTMLButtonElement>('button[data-balance-pair]')!;
    const label = pair.querySelector('[data-balance-label]')!;
    expect(label.textContent).toBe('Balance');
    expect(classes(label)).toEqual(expect.arrayContaining(['text-xs', 'text-text-muted']));
    const value = pair.querySelector('[data-balance-value]')!;
    expect(classes(value)).toEqual(expect.arrayContaining(['font-semibold', 'tabular-nums']));
    expect(value.querySelector('[data-currency-mark]')?.textContent).toBe('USDL');
    expect(value.querySelector('[data-balance-figure]')?.textContent).toBe('36.36');
    expect(label.compareDocumentPosition(value) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // Deposit is a round icon button now: a name, no word.
    const deposit = header.querySelector('button[aria-label="Deposit"]')!;
    expect(deposit.textContent?.trim()).toBe('');
    expect(classes(deposit)).toEqual(expect.arrayContaining(['rounded-pill', 'bg-surface-2', 'size-9', 'md:size-10']));
    for (const link of ['a[aria-label="Watchlist"]', 'a[aria-label="Create coin"]']) {
      expect(classes(header.querySelector(link))).toEqual(
        expect.arrayContaining(['hidden', 'md:inline-flex', 'rounded-pill', 'md:size-10'])
      );
    }
    expect(header.querySelector('a[aria-label="Watchlist"]')!.getAttribute('href')).toBe('/watchlist');
    const avatar = header.querySelector('button[data-account-avatar]')!;
    expect(classes(avatar)).toEqual(expect.arrayContaining(['size-avatar-lg', 'rounded-pill']));
    expect(classes(avatar)).not.toContain('md:size-8');
    expect(avatar.querySelector('[data-avatar-badge]')).not.toBeNull();
    // No button with a word in it in the cluster (the avatar shows initials until its image loads).
    for (const button of header.querySelectorAll('[data-bar-buttons] button:not([data-account-avatar]), [data-bar-buttons] a'))
      expect(button.textContent?.trim()).toBe('');
    // Pair, then the buttons 16 px on; buttons and avatar 8 px apart.
    expect(classes(header.querySelector('[data-bar-actions] > div'))).toContain('gap-4');
    expect(classes(header.querySelector('[data-bar-buttons]'))).toContain('gap-2');
  });

  it('desktop keeps the field; a phone gets the round search button instead', async () => {
    const header = await renderBar(true);
    const field = header.querySelector('[data-search-field]')!;
    expect(classes(field)).toEqual(expect.arrayContaining(['hidden', 'lg:flex', 'lg:w-80']));
    const icon = header.querySelector('[data-search-icon]')!;
    expect(classes(icon)).toContain('lg:hidden');
    expect(icon.closest('[data-bar-buttons]')).not.toBeNull();
    expect(classes(icon)).toEqual(
      expect.arrayContaining(['[&>button]:rounded-pill', '[&>button]:bg-surface-2', '[&>button]:size-9'])
    );
    expect(icon.querySelector('button')!.textContent?.trim()).toBe('');
  });

  it('the balance pair and the avatar open the account menu', async () => {
    const header = await renderBar(true);
    await act(async () => header.querySelector<HTMLButtonElement>('button[data-balance-pair]')!.click());
    await frames();
    expect(document.querySelector('[role="menu"][aria-label="Account menu"]')).not.toBeNull();
    await act(async () => closeAccountMenu());
    await frames();
    await act(async () => header.querySelector<HTMLButtonElement>('button[data-account-avatar]')!.click());
    await frames();
    expect(document.querySelector('[role="menu"][aria-label="Account menu"]')).not.toBeNull();
  });
});

it('uses same-origin Back availability without another history write on navigation', async () => {
  vi.stubGlobal('navigation', { canGoBack: true });
  const writes = vi.spyOn(window.history, 'replaceState');
  try {
    const header = await renderBar(false);
    expect(header.querySelector('button[aria-label="Back"]')).not.toBeNull();
    expect(writes).not.toHaveBeenCalled();
  } finally {
    writes.mockRestore();
    vi.unstubAllGlobals();
  }
});
