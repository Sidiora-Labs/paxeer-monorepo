import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createRequire } from 'node:module';
import React, { act } from 'react';
import { afterAll, afterEach, expect, test } from 'vitest';
import { SdkClient, type V2ContractTypes } from '@kindle/sdk';
import { v2Reads } from '@/core/test-fixtures/market-production/v2-reads';

interface BrowserDom { window: Window & typeof globalThis }
type JsdomModule = { JSDOM: new (html: string, options: { url: string; pretendToBeVisual: boolean }) => BrowserDom };
const { JSDOM } = createRequire(import.meta.url)('jsdom') as JsdomModule;
const dom = new JSDOM('<!DOCTYPE html><html><body></body></html>', { url: 'http://localhost:3000/explore', pretendToBeVisual: true });
const browserGlobals = globalThis as unknown as Record<string, unknown>;
for (const key of Object.getOwnPropertyNames(dom.window)) {
  if (key in globalThis || key.startsWith('_')) continue;
  const value = (dom.window as unknown as Record<string, unknown>)[key];
  browserGlobals[key] = typeof value === 'function' && !/^[A-Z]/.test(key) ? value.bind(dom.window) : value;
}
browserGlobals.window = dom.window;
browserGlobals.document = dom.window.document;
browserGlobals.IS_REACT_ACT_ENVIRONMENT = true;

type RankingsResponse = V2ContractTypes['RankingsResponse'];
type Category = RankingsResponse['data']['snapshot']['category'];
const poolA = v2Reads.pools.example;
const poolB = v2Reads.pools.real;
const watermark: V2ContractTypes['Watermark'] = { chainId: '125', height: '4200', blockHash: '0x' + '6'.repeat(64), projectionRevision: '7', integrity: 'healthy', observedAt: '2026-10-12T15:00:00.000Z' };

function rankingPage(category: Category, pools: string[]): RankingsResponse {
  return {
    requestId: '0f0e2a8e-5b3c-4d8a-9a1e-2c6d7b8f9a01', generatedAt: '2026-10-12T15:00:01.000Z', nextCursor: null, quality: 'complete', revision: '7', watermark,
    data: { snapshot: {
      snapshotId: '7b6f2b4e-3c1d-4e2f-9a8b-1c2d3e4f5a6b', category, modelVersion: 'dev-v1', computedAt: watermark.observedAt, watermark,
      items: pools.map((poolAddress, index) => ({ category, modelVersion: 'dev-v1', computedAt: watermark.observedAt, poolAddress, rank: index + 1, score: String(90 - index) })),
      totalEligible: String(pools.length), truncated: false, replace: true,
    } },
  };
}

/** Ranking rows per category; a category not listed answers an empty ranking. */
let rankings: Partial<Record<Category, string[]>> = {};
let newestGate = Promise.resolve();
let releaseNewest = () => undefined as void;
const metadata = {
  [v2Reads.pools.realToken]: { token_address: v2Reads.pools.realToken, name: 'Chaotic Rocket', symbol: 'CHAROC', images: { logo: null } },
  ['0x' + '3'.repeat(40)]: { token_address: '0x' + '3'.repeat(40), name: 'Lil Black Bull', symbol: 'LILAN', images: { logo: null } },
};
let statsGate = Promise.resolve();
const server = createServer((request, response) => {
  const path = request.url ?? '';
  const chunks: Buffer[] = [];
  request.on('data', chunk => chunks.push(chunk as Buffer));
  request.on('end', () => {
    const ranking = /^\/v2\/rankings\/([a-z]+)$/.exec(path)?.[1] as Category | undefined;
    const respond = () => {
      let status = 404;
      let body: unknown;
      if (ranking) { status = 200; body = rankingPage(ranking, rankings[ranking] ?? []); }
      else if (path.startsWith('/metadata/batch?')) { status = 200; body = metadata; }
      else {
        const reads = [v2Reads.responses.poolListNew, v2Reads.responses.poolDetailReal];
        const read = path === '/v2/pools/stats:batch'
          ? (Buffer.concat(chunks).toString().includes(poolA) ? v2Reads.responses.statsBatch : v2Reads.responses.statsBatchReal)
          : reads.find(entry => entry.path === path);
        if (read) { status = read.status; body = read.body; }
      }
      response.statusCode = status;
      response.setHeader('Access-Control-Allow-Origin', '*');
      if (body === undefined) { response.end(); return; }
      response.setHeader('Content-Type', 'application/json');
      response.end(JSON.stringify(body));
    };
    if (ranking === 'new') void newestGate.then(respond);
    else if (path === '/v2/pools/stats:batch') void statsGate.then(respond);
    else respond();
  });
});
await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
const previousOrigins = [process.env.NEXT_PUBLIC_DATA_API_URL, process.env.NEXT_PUBLIC_METADATA_API_URL, process.env.NEXT_PUBLIC_GATEWAY_URL];
process.env.NEXT_PUBLIC_DATA_API_URL = origin;
process.env.NEXT_PUBLIC_METADATA_API_URL = origin;
process.env.NEXT_PUBLIC_GATEWAY_URL = origin;

const { createRoot } = await import('react-dom/client');
const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query');
const { WagmiProvider, createConfig, http } = await import('wagmi');
const { defineChain } = await import('viem');
const { SearchParamsContext } = await import('next/dist/shared/lib/hooks-client-context.shared-runtime');
const { MarketClientContext } = await import('@/core/market/client');
const { newestCoinsNotice } = await import('@/widgets/explore/trending-or-newest');
const { presetFor } = await import('@/widgets/explore/preset-tabs');
const { default: ExploreModule } = await import('./index');
const paxeer = defineChain({ id: 125, name: 'Paxeer', nativeCurrency: { name: 'PAX', symbol: 'PAX', decimals: 18 }, rpcUrls: { default: { http: ['http://127.0.0.1:1'] } } });
const wagmiConfig = createConfig({ chains: [paxeer], transports: { [paxeer.id]: http('http://127.0.0.1:1') }, ssr: true, multiInjectedProviderDiscovery: false });

const cleanup: Array<() => Promise<void>> = [];

function configure(next: Partial<Record<Category, string[]>>) {
  rankings = next;
  newestGate = Promise.resolve();
}

function holdNewest() {
  newestGate = new Promise<void>(resolve => { releaseNewest = resolve; });
}

async function mount(preset?: string) {
  const queries = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  const client = new SdkClient({ apiOrigin: origin, identityOrigin: origin, mediaOrigin: origin, streamOrigin: 'ws://127.0.0.1:1', approvedStreamOrigins: ['ws://127.0.0.1:1'], production: false });
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  cleanup.push(async () => {
    releaseNewest();
    await act(async () => root.unmount());
    await queries.cancelQueries();
    queries.clear();
    host.remove();
  });
  await act(async () => root.render(
    <WagmiProvider config={wagmiConfig}>
      <QueryClientProvider client={queries}>
        <MarketClientContext.Provider value={client}>
          <SearchParamsContext.Provider value={new URLSearchParams(preset ? { preset } : {})}>
            <ExploreModule />
          </SearchParamsContext.Provider>
        </MarketClientContext.Provider>
      </QueryClientProvider>
    </WagmiProvider>,
  ));
  return host;
}

async function waitFor(check: () => boolean) {
  const deadline = Date.now() + 8000;
  while (!check()) {
    if (Date.now() > deadline) throw new Error('The explore page did not reach the expected state');
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
  }
}

afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
  localStorage.clear();
});

afterAll(async () => {
  releaseNewest();
  server.closeAllConnections();
  await new Promise<void>(resolve => server.close(() => resolve()));
  for (const [index, key] of ['NEXT_PUBLIC_DATA_API_URL', 'NEXT_PUBLIC_METADATA_API_URL', 'NEXT_PUBLIC_GATEWAY_URL'].entries()) {
    const value = previousOrigins[index];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  dom.window.close();
});

const occurrences = (host: HTMLElement, text: string) => (host.textContent ?? '').split(text).length - 1;
const headers = (host: HTMLElement) => Array.from(host.querySelectorAll('thead th'), cell => cell.textContent?.trim() ?? '');
/** The table's skeleton rows (hidden from assistive technology) or a busy region. */
const loading = (host: HTMLElement) => host.querySelector('[aria-busy="true"], tbody tr[aria-hidden="true"] .sl-skeleton') !== null;
const shownRows = (host: HTMLElement) => host.querySelectorAll('tbody tr:not([aria-hidden="true"])').length;
const emptyTitle = (host: HTMLElement) => host.querySelector('[data-explore-empty] h3')?.textContent ?? null;

/** Header cells of the Trending tab's own table, read while the ranking has rows. */
async function trendingHeaders() {
  configure({ trending: [poolB] });
  const host = await mount();
  await waitFor(() => shownRows(host) === 1);
  const cells = headers(host);
  for (const close of cleanup.splice(0).reverse()) await close();
  return cells;
}

test('renders ranked coins while the stats batch is still pending', { timeout: 15000 }, async () => {
  configure({ trending: [poolB] });
  let release!: () => void;
  statsGate = new Promise<void>(resolve => { release = resolve; });
  try {
    const host = await mount();
    await waitFor(() => shownRows(host) === 1);
  } finally {
    release();
    statsGate = Promise.resolve();
  }
});

async function exploreTrendingFallsBackToNewest() {
  const expectedHeaders = await trendingHeaders();
  expect(expectedHeaders.length).toBeGreaterThan(3);

  configure({ trending: [], new: [poolA, poolB] });
  holdNewest();
  const host = await mount();
  // While the newest list loads, the tab shows its skeleton and neither an empty state nor the note.
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 300)); });
  expect(emptyTitle(host)).toBeNull();
  expect(loading(host)).toBe(true);
  expect(host.textContent).not.toContain('No coins in Trending yet');
  expect(occurrences(host, newestCoinsNotice)).toBe(0);

  releaseNewest();
  await waitFor(() => shownRows(host) === 2);
  expect(occurrences(host, newestCoinsNotice)).toBe(1);
  expect(host.textContent).not.toContain('No coins in Trending yet');
  expect(emptyTitle(host)).toBeNull();
  expect(headers(host)).toEqual(expectedHeaders);
  expect(host.querySelector('caption')?.textContent).toBe('Trending coins');
  expect(host.querySelector('nav[aria-label="Explore presets"] a[aria-current="page"]')?.textContent).toBe('Trending');
  // The note sits above the coin table, not inside it.
  const notice = Array.from(host.querySelectorAll('div')).find(node => node.textContent === newestCoinsNotice)!;
  expect(notice).toBeDefined();
  expect(notice.compareDocumentPosition(host.querySelector('table')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  for (const close of cleanup.splice(0).reverse()) await close();

  // With the newest list empty too, the present empty state stays.
  configure({ trending: [], new: [] });
  const empty = await mount();
  await waitFor(() => emptyTitle(empty) !== null);
  expect(emptyTitle(empty)).toBe('No coins in Trending yet');
  expect(empty.textContent).toContain(presetFor('trending').emptyDescription);
  expect(occurrences(empty, newestCoinsNotice)).toBe(0);
  expect(shownRows(empty)).toBe(0);
}
test(exploreTrendingFallsBackToNewest.name, { timeout: 30000 }, exploreTrendingFallsBackToNewest);

async function exploreTrendingWithRowsShowsNoNote() {
  configure({ trending: [poolB], new: [poolA, poolB] });
  const host = await mount();
  await waitFor(() => shownRows(host) === 1);
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 100)); });
  expect(shownRows(host)).toBe(1);
  expect(host.textContent).toContain('Chaotic Rocket');
  expect(occurrences(host, newestCoinsNotice)).toBe(0);
  expect(emptyTitle(host)).toBeNull();
}
test(exploreTrendingWithRowsShowsNoNote.name, { timeout: 30000 }, exploreTrendingWithRowsShowsNoNote);

async function exploreOtherTabsKeepTheirEmptyState() {
  // Trending is empty and the newest list has rows: only the Trending tab falls back.
  for (const id of ['movers', 'volume', 'mcap']) {
    configure({ trending: [], new: [poolA, poolB] });
    const host = await mount(id);
    await waitFor(() => emptyTitle(host) !== null);
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 100)); });
    expect(emptyTitle(host)).toBe(`No coins in ${presetFor(id).label} yet`);
    expect(host.textContent).toContain(presetFor(id).emptyDescription);
    expect(occurrences(host, newestCoinsNotice)).toBe(0);
    expect(shownRows(host)).toBe(0);
    for (const close of cleanup.splice(0).reverse()) await close();
  }
  // The New tab with no coins keeps its own empty state.
  configure({ trending: [poolB], new: [] });
  const host = await mount('new');
  await waitFor(() => emptyTitle(host) !== null);
  expect(emptyTitle(host)).toBe('No coins in New yet');
  expect(occurrences(host, newestCoinsNotice)).toBe(0);
}
test(exploreOtherTabsKeepTheirEmptyState.name, { timeout: 30000 }, exploreOtherTabsKeepTheirEmptyState);

async function exploreTitleTabsAndNoteFollowTheReference() {
  configure({ trending: [], new: [poolA, poolB] });
  const host = await mount();
  await waitFor(() => shownRows(host) === 2);
  // The section heading shares the page's 12 px gap with the tabs.
  const title = host.querySelector('h1')!;
  expect(title.textContent).toBe('Explore coins');
  expect(title.className).toContain('text-base');
  expect(title.className).toContain('font-semibold');
  expect(title.className).not.toContain('font-bold');
  expect(title.parentElement!.className).toContain('gap-3');
  // The newest-coins note keeps its wording and sits inside the coin card, above the table.
  const notice = Array.from(host.querySelectorAll('div')).find(node => node.textContent === newestCoinsNotice)!;
  const card = host.querySelector('[aria-label="Coin rankings"]')!;
  expect(card.contains(notice)).toBe(true);
  expect(notice.compareDocumentPosition(card.querySelector('table')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  // One set of period columns, named after the chosen period.
  const cells = headers(host);
  expect(cells.filter(text => text.startsWith('Change '))).toHaveLength(1);
}
test(exploreTitleTabsAndNoteFollowTheReference.name, { timeout: 30000 }, exploreTitleTabsAndNoteFollowTheReference);
