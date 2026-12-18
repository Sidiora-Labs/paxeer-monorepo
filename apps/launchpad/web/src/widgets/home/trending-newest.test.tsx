import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createRequire } from 'node:module';
import React, { act } from 'react';
import { afterAll, expect, test } from 'vitest';
import { SdkClient, type V2ContractTypes } from '@kindle/sdk';
import { v2Reads } from '@/core/test-fixtures/market-production/v2-reads';
import { dataAsOfTime } from '@/core/market/platform-metrics';

interface BrowserDom { window: Window & typeof globalThis }
type JsdomModule = { JSDOM: new (html: string, options: { url: string; pretendToBeVisual: boolean }) => BrowserDom };
const { JSDOM } = createRequire(import.meta.url)('jsdom') as JsdomModule;
const dom = new JSDOM('<!DOCTYPE html><html><body></body></html>', { url: 'http://localhost:3000', pretendToBeVisual: true });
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
type Quality = RankingsResponse['quality'];
type Answer = { status: number; body?: RankingsResponse };
const poolA = v2Reads.pools.example;
const poolB = v2Reads.pools.real;
const newestPools = [poolA, poolB];
const watermark: V2ContractTypes['Watermark'] = { chainId: '125', height: '4200', blockHash: '0x' + '6'.repeat(64), projectionRevision: '7', integrity: 'healthy', observedAt: '2026-10-12T15:00:00.000Z' };

function rankingPage(category: Category, pools: string[], quality: Quality = 'complete'): RankingsResponse {
  return {
    requestId: '0f0e2a8e-5b3c-4d8a-9a1e-2c6d7b8f9a01', generatedAt: '2026-10-12T15:00:01.000Z', nextCursor: null, quality, revision: '7', watermark,
    data: { snapshot: {
      snapshotId: '7b6f2b4e-3c1d-4e2f-9a8b-1c2d3e4f5a6b', category, modelVersion: 'dev-v1', computedAt: watermark.observedAt, watermark,
      items: pools.map((poolAddress, index) => ({ category, modelVersion: 'dev-v1', computedAt: watermark.observedAt, poolAddress, rank: index + 1, score: String(90 - index) })),
      totalEligible: String(pools.length), truncated: false, replace: true,
    } },
  };
}

const paths: string[] = [];
let trending: Answer;
let newest: Answer;
let newestGate = Promise.resolve();
let releaseNewest = () => undefined as void;
const metadata = {
  [v2Reads.pools.realToken]: { token_address: v2Reads.pools.realToken, name: 'Chaotic Rocket', symbol: 'CHAROC', images: { logo: null } },
  ['0x' + '3'.repeat(40)]: { token_address: '0x' + '3'.repeat(40), name: 'Lil Black Bull', symbol: 'LILAN', images: { logo: null } },
};
const server = createServer((request, response) => {
  const path = request.url ?? '';
  paths.push(path);
  const chunks: Buffer[] = [];
  request.on('data', chunk => chunks.push(chunk as Buffer));
  request.on('end', () => {
    const answer = path === '/v2/rankings/trending' ? trending
      : path === '/v2/rankings/new' ? newest
      : path === '/v2/rankings/movers' ? { status: 200, body: rankingPage('movers', []) }
      : null;
    const respond = () => {
      let status = 404;
      let body: unknown;
      if (answer) { status = answer.status; body = answer.body; }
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
    if (path === '/v2/rankings/new') void newestGate.then(respond);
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
const { MarketClientContext } = await import('@/core/market/client');
const { newestCoinsNotice, newestPairsNotice } = await import('@/widgets/explore/trending-or-newest');
const paxeer = defineChain({ id: 125, name: 'Paxeer', nativeCurrency: { name: 'PAX', symbol: 'PAX', decimals: 18 }, rpcUrls: { default: { http: ['http://127.0.0.1:1'] } } });
const wagmiConfig = createConfig({ chains: [paxeer], transports: { [paxeer.id]: http() }, ssr: true, multiInjectedProviderDiscovery: false });

function configure(trendingPools: string[], newestPools: string[], trendingQuality: Quality = 'complete', newestQuality: Quality = 'complete') {
  paths.length = 0;
  trending = { status: 200, body: rankingPage('trending', trendingPools, trendingQuality) };
  newest = { status: 200, body: rankingPage('new', newestPools, newestQuality) };
  newestGate = Promise.resolve();
}

function holdNewest() {
  newestGate = new Promise<void>(resolve => { releaseNewest = resolve; });
}

function mount(node: React.ReactElement) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = new SdkClient({ apiOrigin: origin, identityOrigin: origin, mediaOrigin: origin, streamOrigin: 'ws://127.0.0.1:1', approvedStreamOrigins: ['ws://127.0.0.1:1'], production: false });
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => root.render(
    <WagmiProvider config={wagmiConfig}>
      <QueryClientProvider client={queryClient}>
        <MarketClientContext.Provider value={client}>{node}</MarketClientContext.Provider>
      </QueryClientProvider>
    </WagmiProvider>,
  ));
  return { container, queryClient, close() {
    releaseNewest();
    act(() => root.unmount());
    queryClient.clear();
    container.remove();
  } };
}

async function waitFor(check: () => boolean) {
  const deadline = Date.now() + 4000;
  while (!check()) {
    if (Date.now() > deadline) throw new Error('The ranking view did not reach the expected state');
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
  }
}

function occurrences(container: HTMLElement, text: string) {
  return (container.textContent ?? '').split(text).length - 1;
}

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

const { TrendingWidget, trendingEmptyTitles, trendingEmptyBody } = await import('./trending-widget');
const props = { columnId: 'home-1', filter: '', density: 'comfortable' as const, view: 'list' as const };
const failure = "Couldn't load trending coins";
const lateNotice = 'Rankings may be a little behind right now';

test('a server-rendered first ranking contains coin links before browser effects', async () => {
  const { renderToString } = await import('react-dom/server');
  const { queryKeys } = await import('@/core/query-keys');
  const { marketLimits } = await import('@/page-modules/token/market-session');
  const client = new SdkClient({ apiOrigin: origin, identityOrigin: origin, mediaOrigin: origin, streamOrigin: 'ws://127.0.0.1:1', approvedStreamOrigins: ['ws://127.0.0.1:1'], production: false });
  const queries = new QueryClient();
  queries.setQueryData(queryKeys.rankings(origin, 'trending', null, marketLimits.rankingPage), rankingPage('trending', [poolA]));
  const html = renderToString(
    <WagmiProvider config={wagmiConfig}>
      <QueryClientProvider client={queries}>
        <MarketClientContext.Provider value={client}><TrendingWidget {...props} /></MarketClientContext.Provider>
      </QueryClientProvider>
    </WagmiProvider>,
  );
  queries.clear();
  expect(html).toContain(`href="/coin/${poolA.toLowerCase()}"`);
});

function shownPools(container: HTMLElement) {
  return Array.from(container.querySelectorAll('ol > li[data-pool]'), row => row.getAttribute('data-pool'));
}

function panelOf(container: HTMLElement) {
  const text = container.textContent ?? '';
  return {
    skeleton: container.querySelector('[aria-busy="true"]') !== null || text.includes('Loading coins'),
    error: text.includes(failure),
    empty: text.includes(trendingEmptyTitles.trending),
    rows: shownPools(container).length > 0,
  };
}

function recordPanels(container: HTMLElement) {
  const seen = [panelOf(container)];
  const observer = new MutationObserver(() => { seen.push(panelOf(container)); });
  observer.observe(container, { childList: true, subtree: true, characterData: true, attributes: true });
  return { seen, stop: () => observer.disconnect() };
}

function expectEmpty(container: HTMLElement) {
  expect(container.textContent).toContain(trendingEmptyTitles.trending);
  expect(container.textContent).toContain(trendingEmptyBody);
  expect(container.querySelector('a[href="/create"]')?.textContent).toBe('Create coin');
  expect(container.textContent).not.toContain(newestCoinsNotice);
  expect(container.textContent).not.toContain(newestPairsNotice);
  expect(container.textContent).not.toContain(failure);
  expect(container.textContent).not.toMatch(/try again|retry/i);
  expect(container.querySelector('[data-state="error"], [data-state="unavailable"]')).toBeNull();
  expect(shownPools(container)).toEqual([]);
}

async function emptyTrendingShowsTheNewestRowsUnderOneNotice() {
  configure([], newestPools);
  const view = mount(<TrendingWidget {...props} />);
  try {
    await waitFor(() => shownPools(view.container).length === 2);
    expect(shownPools(view.container)).toEqual(newestPools);
    expect(occurrences(view.container, newestCoinsNotice)).toBe(1);
    expect(view.container.querySelector('[aria-label="Trending"]')?.getAttribute('aria-checked')).toBe('true');
    expect(view.container.textContent).not.toContain(trendingEmptyTitles.trending);
    expect(paths).toContain('/v2/rankings/new');
    const notice = Array.from(view.container.querySelectorAll('div')).find(node => node.textContent === newestCoinsNotice);
    expect(notice).toBeDefined();
    expect(notice!.compareDocumentPosition(view.container.querySelector('ol')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  } finally { view.close(); }
}

async function trendingWithARowAsksForNoNewestList() {
  configure([poolB], newestPools);
  const view = mount(<TrendingWidget {...props} />);
  try {
    await waitFor(() => shownPools(view.container).length === 1 && view.queryClient.isFetching() === 0);
    expect(shownPools(view.container)).toEqual([poolB]);
    expect(occurrences(view.container, newestCoinsNotice)).toBe(0);
    expect(paths).not.toContain('/v2/rankings/new');
  } finally { view.close(); }
}

async function noEmptyStateStandsBeforeTheNewestRows() {
  configure([], newestPools);
  holdNewest();
  const view = mount(<TrendingWidget {...props} />);
  const record = recordPanels(view.container);
  try {
    await waitFor(() => paths.includes('/v2/rankings/new'));
    expect(panelOf(view.container)).toEqual({ skeleton: true, error: false, empty: false, rows: false });
    releaseNewest();
    await waitFor(() => shownPools(view.container).length === 2 && view.queryClient.isFetching() === 0);
    expect(shownPools(view.container)).toEqual(newestPools);
    expect(occurrences(view.container, newestCoinsNotice)).toBe(1);
    expect(record.seen.some(panel => panel.empty)).toBe(false);
    const firstRow = record.seen.findIndex(panel => panel.rows);
    expect(firstRow).toBeGreaterThanOrEqual(0);
    expect(record.seen.slice(firstRow).some(panel => panel.skeleton)).toBe(false);
    holdNewest();
    let refetch!: Promise<void>;
    await act(async () => { refetch = view.queryClient.refetchQueries(); await new Promise(resolve => setTimeout(resolve, 20)); });
    expect(panelOf(view.container)).toEqual({ skeleton: false, error: false, empty: false, rows: true });
    releaseNewest();
    await act(async () => { await refetch; });
    expect(record.seen.slice(firstRow).some(panel => panel.skeleton)).toBe(false);
  } finally { record.stop(); view.close(); }
}

async function emptyTrendingAndEmptyNewestKeepTheEmptyState() {
  configure([], []);
  const view = mount(<TrendingWidget {...props} />);
  try {
    await waitFor(() => view.container.textContent?.includes(trendingEmptyTitles.trending) === true && view.queryClient.isFetching() === 0);
    expectEmpty(view.container);
    expect(paths).toContain('/v2/rankings/new');
  } finally { view.close(); }
}

async function aFailedNewestReadKeepsTheEmptyState() {
  configure([], []);
  newest = { status: 404 };
  const view = mount(<TrendingWidget {...props} />);
  try {
    await waitFor(() => view.container.textContent?.includes(trendingEmptyTitles.trending) === true && view.queryClient.isFetching() === 0);
    expectEmpty(view.container);
    expect(paths).toContain('/v2/rankings/new');
  } finally { view.close(); }
}

async function aFailureFormStaysUntilTheNewestListAnswers() {
  configure([], newestPools);
  trending = { status: 500 };
  const view = mount(<TrendingWidget {...props} />);
  const record = recordPanels(view.container);
  try {
    await waitFor(() => panelOf(view.container).error);
    expect(paths).not.toContain('/v2/rankings/new');
    trending = { status: 200, body: rankingPage('trending', []) };
    holdNewest();
    let refetch!: Promise<void>;
    await act(async () => { refetch = view.queryClient.refetchQueries(); await new Promise(resolve => setTimeout(resolve, 20)); });
    await waitFor(() => paths.includes('/v2/rankings/new'));
    expect(panelOf(view.container)).toEqual({ skeleton: false, error: true, empty: false, rows: false });
    releaseNewest();
    await act(async () => { await refetch; });
    await waitFor(() => shownPools(view.container).length === 2);
    expect(shownPools(view.container)).toEqual(newestPools);
    expect(occurrences(view.container, newestCoinsNotice)).toBe(1);
    const firstError = record.seen.findIndex(panel => panel.error);
    expect(firstError).toBeGreaterThanOrEqual(0);
    expect(record.seen.slice(firstError).some(panel => panel.skeleton || panel.empty)).toBe(false);
    for (const panel of record.seen) expect(Number(panel.skeleton) + Number(panel.error) + Number(panel.rows)).toBeLessThanOrEqual(1);
  } finally { record.stop(); view.close(); }
}

async function theOtherTabsAskForNoNewestList() {
  configure([poolB], newestPools);
  const view = mount(<TrendingWidget {...props} />);
  try {
    await waitFor(() => shownPools(view.container).length === 1 && view.queryClient.isFetching() === 0);
    const movers = view.container.querySelector<HTMLButtonElement>('[aria-label="Movers"]');
    expect(movers).not.toBeNull();
    act(() => movers!.click());
    await waitFor(() => view.container.textContent?.includes(trendingEmptyTitles.movers) === true && view.queryClient.isFetching() === 0);
    expect(view.container.textContent).toContain(trendingEmptyTitles.movers);
    expect(shownPools(view.container)).toEqual([]);
    expect(paths).toContain('/v2/rankings/movers');
    expect(paths).not.toContain('/v2/rankings/new');
  } finally { view.close(); }
}

async function theFilterNarrowsTheNewestRows() {
  for (const filter of ['CHAROC', 'no matching coin']) {
    configure([], newestPools);
    const view = mount(<TrendingWidget {...props} filter={filter} />);
    try {
      await waitFor(() => view.queryClient.isFetching() === 0 && paths.some(path => path.startsWith('/metadata/batch?')));
      if (filter === 'CHAROC') {
        await waitFor(() => shownPools(view.container).length === 1);
        expect(shownPools(view.container)).toEqual([poolB]);
        expect(view.container.querySelector('ol')?.textContent).toContain('CHAROC');
        expect(occurrences(view.container, newestCoinsNotice)).toBe(1);
      } else {
        expect(view.container.textContent).toContain('No coins match this filter');
        expect(shownPools(view.container)).toEqual([]);
        expect(occurrences(view.container, newestCoinsNotice)).toBe(0);
      }
    } finally { view.close(); }
  }
}

async function theLateNoticeFollowsTheListShown() {
  for (const quality of ['complete', 'stale'] as const) {
    configure([], newestPools, 'stale', quality);
    const view = mount(<TrendingWidget {...props} />);
    try {
      await waitFor(() => shownPools(view.container).length === 2);
      expect(shownPools(view.container)).toEqual(newestPools);
      expect(occurrences(view.container, newestCoinsNotice)).toBe(1);
      expect(occurrences(view.container, lateNotice)).toBe(quality === 'stale' ? 1 : 0);
      if (quality === 'stale') {
        // The late notice carries the chain time of the stale ranking's source block.
        for (const text of [newestCoinsNotice, `${lateNotice}. Data as of ${dataAsOfTime(watermark.observedAt)}`]) {
          const notice = Array.from(view.container.querySelectorAll('div')).find(node => node.textContent === text);
          expect(notice).toBeDefined();
          expect(notice!.compareDocumentPosition(view.container.querySelector('ol')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        }
      }
    } finally { view.close(); }
  }
}

test(emptyTrendingShowsTheNewestRowsUnderOneNotice.name, emptyTrendingShowsTheNewestRowsUnderOneNotice);
test(trendingWithARowAsksForNoNewestList.name, trendingWithARowAsksForNoNewestList);
test(noEmptyStateStandsBeforeTheNewestRows.name, noEmptyStateStandsBeforeTheNewestRows);
test(emptyTrendingAndEmptyNewestKeepTheEmptyState.name, emptyTrendingAndEmptyNewestKeepTheEmptyState);
test(aFailedNewestReadKeepsTheEmptyState.name, aFailedNewestReadKeepsTheEmptyState);
test(aFailureFormStaysUntilTheNewestListAnswers.name, aFailureFormStaysUntilTheNewestListAnswers);
test(theOtherTabsAskForNoNewestList.name, theOtherTabsAskForNoNewestList);
test(theFilterNarrowsTheNewestRows.name, theFilterNarrowsTheNewestRows);
test(theLateNoticeFollowsTheListShown.name, theLateNoticeFollowsTheListShown);

test('both ranking hooks hold rows only during a refetch and accept a true zero and removals', async () => {
  const { useRanking } = await import('@/hooks/market/use-ranking');
  const { useRankings } = await import('@/core/market/use-rankings');
  function Lists() {
    const projected = useRanking('new', 10, 0);
    const page = useRankings('new');
    return <>{[projected.data?.items, page.data?.data.snapshot.items].map((items, i) =>
      <span key={i}>{items?.map(row => row.poolAddress).join(',') ?? 'loading'}</span>)}</>;
  }
  configure([], newestPools);
  const view = mount(<Lists />);
  const rows = () => [...view.container.querySelectorAll('span')].map(node => node.textContent);
  try {
    await waitFor(() => rows().every(value => value === newestPools.join(',')));
    for (const next of [[], newestPools, [poolB]]) {
      const previous = rows();
      const count = paths.length;
      newest = { status: 200, body: rankingPage('new', next) };
      holdNewest();
      const pending = view.queryClient.invalidateQueries();
      await waitFor(() => paths.length >= count + 2);
      expect(rows()).toEqual(previous);
      await act(async () => { releaseNewest(); await pending; });
      await waitFor(() => rows().every(value => value === next.join(',')));
      expect(rows()).toEqual([next.join(','), next.join(',')]);
    }
  } finally { view.close(); }
});
