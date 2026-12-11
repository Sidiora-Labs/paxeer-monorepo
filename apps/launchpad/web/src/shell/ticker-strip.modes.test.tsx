// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterAll, afterEach, beforeAll, expect, test } from 'vitest';
import type { V2ContractTypes } from '@kindle/sdk';
import { queryKeys } from '@/core/query-keys';
import { validateLeaderboard } from '@/core/market/use-leaderboard';
import TickerStrip from './ticker-strip';
import { tickerModes } from './use-ticker';
import { WagmiProvider, createConfig, http } from 'wagmi';
import { defineChain } from 'viem';

const paxeer = defineChain({ id: 125, name: 'Paxeer', nativeCurrency: { name: 'PAX', symbol: 'PAX', decimals: 18 }, rpcUrls: { default: { http: ['http://127.0.0.1:1'] } } });
const wagmiConfig = createConfig({ chains: [paxeer], transports: { [paxeer.id]: http() }, ssr: true, multiInjectedProviderDiscovery: false });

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

/** Signed out, with an empty 24h board and an empty following feed already in the cache. */
function mount() {
  const queries = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  const watermark: V2ContractTypes['Watermark'] = {
    chainId: '125', height: '1', blockHash: `0x${'1'.repeat(64)}`,
    projectionRevision: '1', observedAt: '2026-11-26T00:00:00Z', integrity: 'healthy',
  };
  const board: V2ContractTypes['LeaderboardsResponse'] = {
    data: { snapshot: {
      category: 'trader', window: '24h', entries: [], watermark,
      methodologyVersion: 'dev-indexer-swaps-v1', snapshotId: '2881b873-06ec-5544-a753-30a471366389',
    } },
    generatedAt: '2026-11-26T00:00:00Z', nextCursor: null, quality: 'complete',
    requestId: '0f0e2a8e-5b3c-4d8a-9a1e-2c6d7b8f9a01', revision: '1', watermark,
  };
  queries.setQueryData(queryKeys.leaderboard('trader', '24h', 20), validateLeaderboard(board, 'trader', '24h', 20));
  queries.setQueryData(queryKeys.feed('chronological', null, 20), { Entries: [] });
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  mounted.push({ root, queries, container });
  act(() => {
    root.render(<WagmiProvider config={wagmiConfig}><QueryClientProvider client={queries}><TickerStrip /></QueryClientProvider></WagmiProvider>);
  });
  return container;
}

/** Text a reader of a 640px-or-wider screen sees in the strip's feed area. */
function wideFeedText(container: HTMLElement): string {
  const feed = container.querySelector<HTMLElement>('[data-ticker-state]');
  if (!feed) return '';
  const clone = feed.cloneNode(true) as HTMLElement;
  for (const node of clone.querySelectorAll('.sm\\:hidden, .sr-only')) node.remove();
  return clone.textContent?.trim() ?? '';
}

const expected: Record<string, RegExp> = {
  watchlist: /^Star a coin to follow it here$/,
  earners: /^No top earners in the last 24h$/,
  holdings: /^Sign in to see your holdings here$/,
  following: /^No callouts from people you follow yet$/,
  recent: /^Coins you open show up here$/,
};

function tickerEmptyTextFollowsTheMode() {
  const container = mount();
  const radios = Array.from(container.querySelectorAll<HTMLButtonElement>('[role="radiogroup"][aria-label="Ticker mode"] [role="radio"]'));
  // The modes and their order are unchanged.
  expect(radios.map(radio => radio.getAttribute('aria-label'))).toEqual(tickerModes.map(mode => mode.label));
  expect(tickerModes.map(mode => mode.id)).toEqual(['watchlist', 'earners', 'holdings', 'following', 'recent']);

  // Signed out without a stored choice: Top earners.
  expect(radios[1].getAttribute('aria-checked')).toBe('true');
  expect(wideFeedText(container)).toMatch(expected.earners);

  for (const [index, mode] of tickerModes.entries()) {
    act(() => { radios[index].click(); });
    expect(radios[index].getAttribute('aria-checked')).toBe('true');
    const text = wideFeedText(container);
    expect(text, mode.id).toMatch(expected[mode.id]);
    if (mode.id !== 'earners') expect(text, mode.id).not.toContain('No top earners');

    // The active mode is named in text beside its icon from the sm breakpoint up; the others stay icon-only.
    for (const [other, radio] of radios.entries()) {
      const name = radio.querySelector<HTMLElement>('[data-ticker-mode-name]');
      if (other === index) {
        expect(name?.textContent, mode.id).toBe(mode.label);
        expect(name?.classList.contains('hidden')).toBe(true);
        expect(name?.classList.contains('sm:inline')).toBe(true);
        expect(name?.hasAttribute('aria-hidden')).toBe(true);
        expect(radio.querySelector('svg')).not.toBeNull();
      } else {
        expect(name, tickerModes[other].id).toBeNull();
      }
    }
  }
}

test(tickerEmptyTextFollowsTheMode.name, tickerEmptyTextFollowsTheMode);
