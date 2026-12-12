// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterAll, afterEach, beforeAll, expect, test } from 'vitest';
import type { V2ContractTypes } from '@kindle/sdk';
import { queryKeys } from '@/core/query-keys';
import { leaderboardLimit, validateLeaderboard } from '@/core/market/use-leaderboard';
import type { ProfileView } from '@/core/market/use-profile';
import TickerStrip from './ticker-strip';
import { tickerModes } from './use-ticker';
import { WagmiProvider, createConfig, http } from 'wagmi';
import { defineChain } from 'viem';

const paxeer = defineChain({ id: 125, name: 'Paxeer', nativeCurrency: { name: 'PAX', symbol: 'PAX', decimals: 18 }, rpcUrls: { default: { http: ['http://127.0.0.1:1'] } } });
const wagmiConfig = createConfig({ chains: [paxeer], transports: { [paxeer.id]: http() }, ssr: true, multiInjectedProviderDiscovery: false });

type Entry = V2ContractTypes['LeaderboardEntry'];

const mounted: Array<{ root: Root; queries: QueryClient; container: HTMLDivElement }> = [];
const actEnvironment = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
const previousActEnvironment = actEnvironment.IS_REACT_ACT_ENVIRONMENT;

beforeAll(() => { actEnvironment.IS_REACT_ACT_ENVIRONMENT = true; });
afterAll(() => { actEnvironment.IS_REACT_ACT_ENVIRONMENT = previousActEnvironment; });
afterEach(() => {
  for (const { root, queries, container } of mounted.splice(0)) {
    try { act(() => root.unmount()); }
    finally { queries.clear(); container.remove(); }
  }
  window.localStorage.clear();
});

const wallet = (index: number) => `0x${(index + 1).toString(16).padStart(2, '0').repeat(20)}`;
const avatar = (index: number) => `data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 1 1'%3E%3Crect width='1' height='1' fill='%23${(index * 2 + 3).toString(16).repeat(6).slice(0, 6)}'/%3E%3C/svg%3E`;

function profile(index: number): ProfileView {
  return {
    wallet: wallet(index), displayName: `Trader ${index + 1}`, bio: '', avatarAssetId: null, bannerAssetId: null,
    avatarUrl: avatar(index), website: null, socials: {}, revision: '1', source: 'v2',
  };
}

/** Signed out with the Top earners mode chosen, the 24h board holding `count` gaining traders with names and avatars. */
function mount(count: number) {
  const queries = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  const watermark: V2ContractTypes['Watermark'] = {
    chainId: '125', height: '1', blockHash: `0x${'1'.repeat(64)}`,
    projectionRevision: '1', observedAt: '2026-11-26T00:00:00Z', integrity: 'healthy',
  };
  const entries: Entry[] = Array.from({ length: count }, (_, index) => {
    const raw = String((count - index) * 1_250_000);
    return { rank: index + 1, wallet: wallet(index), metricRaw: raw, metricSigned: raw, quality: 'complete' };
  });
  const board: V2ContractTypes['LeaderboardsResponse'] = {
    data: { snapshot: {
      category: 'trader', window: '24h', entries, watermark,
      methodologyVersion: 'dev-indexer-swaps-v1', snapshotId: '2881b873-06ec-5544-a753-30a471366389',
    } },
    generatedAt: '2026-11-26T00:00:00Z', nextCursor: null, quality: 'complete',
    requestId: '0f0e2a8e-5b3c-4d8a-9a1e-2c6d7b8f9a01', revision: '1', watermark,
  };
  queries.setQueryData(queryKeys.leaderboard('trader', '24h', leaderboardLimit), validateLeaderboard(board, 'trader', '24h', leaderboardLimit));
  entries.forEach((_, index) => queries.setQueryData(queryKeys.walletIdentity(wallet(index)), profile(index)));
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  mounted.push({ root, queries, container });
  act(() => {
    root.render(<WagmiProvider config={wagmiConfig}><QueryClientProvider client={queries}><TickerStrip /></QueryClientProvider></WagmiProvider>);
  });
  const band = container.querySelector<HTMLElement>('section[aria-label="Market ticker"]');
  if (!band) throw new Error('No ticker band');
  return { container, band };
}

function classes(element: Element | null | undefined): string[] {
  return Array.from(element?.classList ?? []);
}

function stripIsOneBorderedBand() {
  const { band } = mount(0);
  // One band on one line: hairline edge, radius, 36px high from 835px up (touch targets may raise it below), a step lighter than the page, 8px under the top bar.
  expect(classes(band)).toEqual(expect.arrayContaining(['sl-ticker-band', 'rounded-sm', 'min-h-control-height-md', 'min-[835px]:h-control-height-md', 'bg-surface-1', 'mt-2', 'flex-nowrap']));
  expect(classes(band)).not.toContain('bg-canvas');
  // The edge is a hairline drawn by the shell stylesheet; border utilities stay on controls.
  expect(classes(band).filter(name => /^border(?:-|$)/.test(name))).toEqual([]);
  const shellCss = readFileSync(join(process.cwd(), 'src/shell/shell.css'), 'utf8');
  const rule = shellCss.match(/\.sl-ticker-band\s*\{([^}]*)\}/);
  expect(rule?.[1]).toMatch(/\bborder:\s*var\(--sl-edge-width\)\s+solid\s+var\(--sl-surface-3\)\s*;/);
  expect(band.querySelectorAll('section, [data-ticker-band]')).toHaveLength(0);

  // Inner order: panel icon control, divider, modes, divider, entries (the feed area last).
  const parts = Array.from(band.children);
  expect(parts).toHaveLength(5);
  const [panel, firstDivider, modes, secondDivider, feed] = parts;
  expect(panel.matches('a[href="/leaderboard"]')).toBe(true);
  expect(panel.getAttribute('aria-label')).toBe('Open top earners');
  expect(panel.getAttribute('title')).toBe('Open top earners');
  expect(panel.textContent?.trim()).toBe('');
  expect(classes(panel.querySelector('svg'))).toContain('size-icon-md');
  for (const divider of [firstDivider, secondDivider]) {
    expect(divider.hasAttribute('data-ticker-divider')).toBe(true);
    expect(divider.getAttribute('aria-hidden')).toBe('true');
    expect(classes(divider)).toEqual(expect.arrayContaining(['w-px', 'h-4', 'bg-surface-3']));
  }
  expect(modes.getAttribute('role')).toBe('radiogroup');
  expect(feed.hasAttribute('data-ticker-state')).toBe(true);

  // With nothing to show, one 13px muted sentence sits where the entries would.
  const empty = feed.querySelector<HTMLElement>('[data-ticker-empty]');
  expect(empty).not.toBeNull();
  expect(classes(empty)).toEqual(expect.arrayContaining(['text-sm', 'text-text-muted']));
  expect(classes(empty)).not.toContain('text-xs');
  expect(classes(empty)).not.toContain('text-text-faint');
  expect(empty!.querySelector('.sm\\:inline')?.textContent).toBe('No top earners in the last 24h');
}

function stripModesAreIconButtonsWithNames() {
  const { band } = mount(0);
  const radios = Array.from(band.querySelectorAll<HTMLButtonElement>('[role="radiogroup"][aria-label="Ticker mode"] [role="radio"]'));
  expect(radios.map(radio => radio.getAttribute('aria-label'))).toEqual(tickerModes.map(mode => mode.label));
  expect(classes(band.querySelector('[role="radiogroup"]'))).toContain('gap-2');

  const check = () => {
    expect(radios.filter(radio => radio.getAttribute('aria-checked') === 'true')).toHaveLength(1);
    for (const [index, radio] of radios.entries()) {
      const label = tickerModes[index].label;
      // No visible text inside a mode button: only its line icon.
      expect(radio.textContent?.trim(), label).toBe('');
      expect(radio.querySelector('[data-ticker-mode-name]'), label).toBeNull();
      expect(radio.getAttribute('aria-label')).toBe(label);
      expect(radio.getAttribute('title')).toBe(label);
      expect(classes(radio)).toEqual(expect.arrayContaining(['size-6', 'rounded-direction']));
      expect(classes(radio.querySelector('svg'))).toContain('size-icon-md');
      const chosen = radio.getAttribute('aria-checked') === 'true';
      if (chosen) expect(classes(radio)).toEqual(expect.arrayContaining(['bg-surface-3', 'text-text']));
      else {
        expect(classes(radio)).toContain('text-text-muted');
        expect(classes(radio)).not.toContain('bg-surface-3');
      }
    }
  };

  // Signed out without a stored choice: Top earners.
  expect(radios[1].getAttribute('aria-checked')).toBe('true');
  check();
  for (const radio of radios) {
    act(() => { radio.click(); });
    expect(radio.getAttribute('aria-checked')).toBe('true');
    check();
  }
}

function stripEntriesHaveAvatarNameAmount() {
  const { band } = mount(8);
  const scroller = band.querySelector<HTMLElement>('[data-ticker-entries]');
  expect(scroller).not.toBeNull();
  // The right end fades the last entry out.
  expect(classes(scroller)).toContain('sl-ticker-fade');

  const list = band.querySelector('ul:not([aria-hidden="true"])');
  expect(classes(list)).toContain('gap-6');
  const links = Array.from(list!.querySelectorAll<HTMLAnchorElement>('li > a[href^="/profile/"]'));
  expect(links).toHaveLength(8);
  for (const [index, link] of links.entries()) {
    expect(link.getAttribute('href')).toBe(`/profile/${wallet(index)}`);
    const [avatarBox, name, amount] = Array.from(link.children);
    // Round avatar with the trader's image.
    expect(classes(avatarBox)).toContain('size-avatar-xs');
    const image = avatarBox.querySelector('img');
    expect(image?.getAttribute('src')).toBe(avatar(index));
    expect(classes(image)).toContain('rounded-pill');
    // Name in 13px; amount in 13px semibold, tabular, in the gain colour.
    expect(name.textContent).toBe(`Trader ${index + 1}`);
    expect(classes(name)).toContain('text-sm');
    expect(amount.textContent).toMatch(/^\+\$\d/);
    expect(classes(amount)).toEqual(expect.arrayContaining(['text-num-sm', 'font-semibold', 'tabular-nums', 'text-percent-up']));
    // A plain entry on the band, not a filled pill.
    expect(classes(link)).not.toContain('bg-surface-2');
    expect(classes(link)).not.toContain('rounded-pill');
  }
}

test(stripIsOneBorderedBand.name, stripIsOneBorderedBand);
test(stripModesAreIconButtonsWithNames.name, stripModesAreIconButtonsWithNames);
test(stripEntriesHaveAvatarNameAmount.name, stripEntriesHaveAvatarNameAmount);

/** The chosen mode is a square two steps lighter than the band, primary icon, hairline edge; the others are bare muted icons. */
function stripChosenModeStandsOut() {
  const { band } = mount(0);
  expect(classes(band)).toContain('bg-surface-1');
  const shellCss = readFileSync(join(process.cwd(), 'src/shell/shell.css'), 'utf8');
  const rule = shellCss.match(/\.sl-ticker-mode-chosen\s*\{([^}]*)\}/);
  // The hairline edge is a step lighter than the square it draws round.
  expect(rule?.[1]).toMatch(/\bborder:\s*var\(--sl-edge-width\)\s+solid\s+var\(--sl-surface-(?:hover|active)\)\s*;/);
  const radios = Array.from(band.querySelectorAll<HTMLButtonElement>('[role="radiogroup"][aria-label="Ticker mode"] [role="radio"]'));
  expect(radios).toHaveLength(tickerModes.length);
  for (const pick of radios) {
    act(() => { pick.click(); });
    for (const radio of radios) {
      const own = classes(radio);
      const resting = own.filter(name => !name.includes(':'));
      // No word is added: the icon stays the only content.
      expect(radio.textContent?.trim()).toBe('');
      if (radio === pick) {
        expect(radio.getAttribute('aria-checked')).toBe('true');
        expect(own).toEqual(expect.arrayContaining(['bg-surface-3', 'text-text', 'sl-ticker-mode-chosen']));
        expect(resting.filter(name => /^bg-/.test(name))).toEqual(['bg-surface-3']);
        expect(own).not.toContain('text-text-muted');
      } else {
        expect(radio.getAttribute('aria-checked')).toBe('false');
        expect(own).toContain('text-text-muted');
        expect(own).not.toContain('sl-ticker-mode-chosen');
        expect(resting.filter(name => /^(?:bg-|border)/.test(name))).toEqual([]);
      }
    }
  }
}

test(stripChosenModeStandsOut.name, stripChosenModeStandsOut);
