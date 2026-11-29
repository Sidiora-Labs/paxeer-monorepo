import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createRequire } from 'node:module';
import React, { act } from 'react';
import { afterAll, expect, test } from 'vitest';
import { SdkClient, type V2ContractTypes } from '@kindle/sdk';
import { v2Reads } from '@/core/test-fixtures/market-production/v2-reads';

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
  const deadline = Date.now() + 5000;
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

const { default: TerminalTrendingView } = await import('./trending');

function shownPools(container: HTMLElement) {
  return Array.from(container.querySelectorAll('tbody tr a[href^="/terminal/"]'), link => link.getAttribute('href')!.slice('/terminal/'.length));
}

function listName(container: HTMLElement) {
  return container.querySelector('caption')?.textContent ?? container.querySelector('section[aria-label]')?.getAttribute('aria-label');
}

async function terminalEmptyTrendingShowsTheNewestPairsUnderOneNotice() {
  configure([], newestPools);
  const view = mount(<TerminalTrendingView />);
  try {
    await waitFor(() => shownPools(view.container).length === 2);
    expect(shownPools(view.container)).toEqual(newestPools);
    for (const pool of newestPools) expect(view.container.querySelector(`tbody tr a[href="/terminal/${pool}"]`)).not.toBeNull();
    expect(occurrences(view.container, newestPairsNotice)).toBe(1);
    expect(occurrences(view.container, newestCoinsNotice)).toBe(0);
    expect(view.container.querySelector('h2')?.textContent).toBe('Trending pairs');
    expect(listName(view.container)).toBe('Newest pairs');
    expect(view.container.textContent).not.toContain('No coins trending yet');
    expect(paths).toContain('/v2/rankings/new');
    const notice = Array.from(view.container.querySelectorAll('div')).find(node => node.textContent === newestPairsNotice);
    expect(notice).toBeDefined();
    expect(notice!.compareDocumentPosition(view.container.querySelector('tbody')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  } finally { view.close(); }
}

async function terminalTrendingWithARowAsksForNoNewestList() {
  configure([poolB], newestPools);
  const view = mount(<TerminalTrendingView />);
  try {
    await waitFor(() => shownPools(view.container).length === 1 && view.queryClient.isFetching() === 0);
    expect(shownPools(view.container)).toEqual([poolB]);
    expect(listName(view.container)).toBe('Trending pairs');
    expect(occurrences(view.container, newestPairsNotice)).toBe(0);
    expect(paths).not.toContain('/v2/rankings/new');
  } finally { view.close(); }
}

async function terminalEmptyTrendingAndEmptyNewestKeepTheEmptyState() {
  configure([], []);
  const view = mount(<TerminalTrendingView />);
  try {
    await waitFor(() => view.container.textContent?.includes('No coins trending yet') === true && view.queryClient.isFetching() === 0);
    expect(view.container.textContent).toContain('No coins trending yet');
    expect(view.container.querySelector('a[href="/create"]')?.textContent).toBe('Create coin');
    expect(occurrences(view.container, newestPairsNotice)).toBe(0);
    expect(shownPools(view.container)).toEqual([]);
    expect(paths).toContain('/v2/rankings/new');
  } finally { view.close(); }
}

test(terminalEmptyTrendingShowsTheNewestPairsUnderOneNotice.name, terminalEmptyTrendingShowsTheNewestPairsUnderOneNotice);
test(terminalTrendingWithARowAsksForNoNewestList.name, terminalTrendingWithARowAsksForNoNewestList);
test(terminalEmptyTrendingAndEmptyNewestKeepTheEmptyState.name, terminalEmptyTrendingAndEmptyNewestKeepTheEmptyState);
