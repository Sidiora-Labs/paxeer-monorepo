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
dom.window.matchMedia = ((query: string) => ({
  matches: false, media: query, onchange: null,
  addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false,
})) as unknown as typeof dom.window.matchMedia;
browserGlobals.matchMedia = dom.window.matchMedia;

type RankingsResponse = V2ContractTypes['RankingsResponse'];
type Category = RankingsResponse['data']['snapshot']['category'];
type Answer = { status: number; body?: RankingsResponse };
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

const paths: string[] = [];
let trending: Answer;
let newest: Answer;
const server = createServer((request, response) => {
  const path = request.url ?? '';
  paths.push(path);
  const chunks: Buffer[] = [];
  request.on('data', chunk => chunks.push(chunk as Buffer));
  request.on('end', () => {
    const answer = path === '/v2/rankings/trending' ? trending : path === '/v2/rankings/new' ? newest : null;
    let status = 404;
    let body: unknown;
    if (answer) { status = answer.status; body = answer.body; }
    else if (path.startsWith('/metadata/batch?')) { status = 200; body = {}; }
    else if (path === '/v2/pools/stats:batch') {
      const read = Buffer.concat(chunks).toString().includes(poolA) ? v2Reads.responses.statsBatch : v2Reads.responses.statsBatchReal;
      status = read.status; body = read.body;
    }
    response.statusCode = status;
    response.setHeader('Access-Control-Allow-Origin', '*');
    if (body === undefined) { response.end(); return; }
    response.setHeader('Content-Type', 'application/json');
    response.end(JSON.stringify(body));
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
const { AppRouterContext } = await import('next/dist/shared/lib/app-router-context.shared-runtime');
const { MarketClientContext } = await import('@/core/market/client');
const { default: GlobalSearch, openSearchPalette, closeSearchPalette } = await import('./global-search');
const paxeer = defineChain({ id: 125, name: 'Paxeer', nativeCurrency: { name: 'PAX', symbol: 'PAX', decimals: 18 }, rpcUrls: { default: { http: ['http://127.0.0.1:1'] } } });
const wagmiConfig = createConfig({ chains: [paxeer], transports: { [paxeer.id]: http() }, ssr: true, multiInjectedProviderDiscovery: false });
const router = { back() {}, forward() {}, refresh() {}, push() {}, replace() {}, prefetch() {} } as unknown as React.ContextType<typeof AppRouterContext>;
const savingSwitch = 'Turn on saving';

function configure(trendingPools: string[], newestPools: string[]) {
  paths.length = 0;
  trending = { status: 200, body: rankingPage('trending', trendingPools) };
  newest = { status: 200, body: rankingPage('new', newestPools) };
}

function mount() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = new SdkClient({ apiOrigin: origin, identityOrigin: origin, mediaOrigin: origin, streamOrigin: 'ws://127.0.0.1:1', approvedStreamOrigins: ['ws://127.0.0.1:1'], production: false });
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => root.render(
    <WagmiProvider config={wagmiConfig}>
      <QueryClientProvider client={queryClient}>
        <AppRouterContext.Provider value={router}>
          <MarketClientContext.Provider value={client}><GlobalSearch /></MarketClientContext.Provider>
        </AppRouterContext.Provider>
      </QueryClientProvider>
    </WagmiProvider>,
  ));
  act(() => openSearchPalette());
  return { close() {
    act(() => closeSearchPalette());
    act(() => root.unmount());
    queryClient.clear();
    container.remove();
    document.body.innerHTML = '';
  } };
}

async function waitFor(check: () => boolean) {
  const deadline = Date.now() + 4000;
  while (!check()) {
    if (Date.now() > deadline) throw new Error('The search dialog did not reach the expected state');
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
  }
}

function listbox() {
  return document.querySelector<HTMLElement>('[role="listbox"][aria-label="Search results"]');
}

function idlePools() {
  return Array.from(listbox()?.querySelectorAll('[role="option"]') ?? [], option => {
    const match = /hot_(0x[0-9a-f]{40})$/.exec(option.id);
    return match ? match[1] : null;
  }).filter((pool): pool is string => pool !== null);
}

function input() {
  return document.querySelector<HTMLInputElement>('input:not([type="checkbox"])');
}

afterAll(async () => {
  server.closeAllConnections();
  await new Promise<void>(resolve => server.close(() => resolve()));
  for (const [index, key] of ['NEXT_PUBLIC_DATA_API_URL', 'NEXT_PUBLIC_METADATA_API_URL', 'NEXT_PUBLIC_GATEWAY_URL'].entries()) {
    const value = previousOrigins[index];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  dom.window.close();
});

async function idleDialogListsTheNewestCoinsAboveTheSavingLineWhenTrendingIsEmpty() {
  configure([], [poolA, poolB]);
  const view = mount();
  try {
    await waitFor(() => idlePools().length === 2);
    const box = listbox()!;
    expect(idlePools()).toEqual([poolA, poolB]);
    expect(paths).toContain('/v2/rankings/trending');
    expect(paths).toContain('/v2/rankings/new');
    // Saving is off: one line with its switch stands where recent coins would be, under the newest coins.
    expect(document.querySelector('input[type="checkbox"]')).toBeNull();
    const savingLine = box.querySelector('[data-slot="saving-off"]');
    expect(Array.from(savingLine?.querySelectorAll('button') ?? [], node => node.textContent)).toEqual([savingSwitch]);
    const newestGroup = box.querySelector('[data-slot="card-strip"][aria-label="Newest coins"]');
    expect(newestGroup).not.toBeNull();
    expect(box.querySelector('[data-slot="card-strip"][aria-label="Trending coins"]')).toBeNull();
    expect(newestGroup!.compareDocumentPosition(savingLine!) & dom.window.Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(newestGroup!.querySelectorAll('[role="option"]')).toHaveLength(2);
  } finally {
    view.close();
  }
}

async function idleDialogKeepsTrendingCoinsAndSkipsTheNewestRead() {
  configure([poolB], [poolA]);
  const view = mount();
  try {
    await waitFor(() => idlePools().length === 1);
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 100)); });
    expect(idlePools()).toEqual([poolB]);
    expect(listbox()!.querySelector('[data-slot="card-strip"][aria-label="Trending coins"]')).not.toBeNull();
    expect(listbox()!.querySelector('[data-slot="card-strip"][aria-label="Newest coins"]')).toBeNull();
    expect(paths).not.toContain('/v2/rankings/new');
  } finally {
    view.close();
  }
}

async function idleDialogKeepsItsHeightWhenTypingStarts() {
  configure([], [poolA, poolB]);
  const view = mount();
  try {
    await waitFor(() => idlePools().length === 2);
    const idleClass = listbox()!.className;
    expect(idleClass).toMatch(/(^|\s)min-h-\[/);
    const field = input()!;
    const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')!.set!;
    act(() => {
      setter.call(field, 'pax');
      field.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    });
    expect(listbox()!.className).toBe(idleClass);
    expect(Array.from(listbox()!.querySelectorAll('section h3'), node => node.textContent)).toContain('Coins');
    expect(listbox()!.querySelector('[data-slot="card-strip"]')).toBeNull();
  } finally {
    view.close();
  }
}

test(idleDialogListsTheNewestCoinsAboveTheSavingLineWhenTrendingIsEmpty.name, idleDialogListsTheNewestCoinsAboveTheSavingLineWhenTrendingIsEmpty);
test(idleDialogKeepsTrendingCoinsAndSkipsTheNewestRead.name, idleDialogKeepsTrendingCoinsAndSkipsTheNewestRead);
test(idleDialogKeepsItsHeightWhenTypingStarts.name, idleDialogKeepsItsHeightWhenTypingStarts);
