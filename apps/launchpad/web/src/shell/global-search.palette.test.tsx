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
type Answer = { status: number; body?: unknown };
const poolA = v2Reads.pools.example;
const poolB = v2Reads.pools.real;
const watermark: V2ContractTypes['Watermark'] = { chainId: '125', height: '4200', blockHash: '0x' + '6'.repeat(64), projectionRevision: '7', integrity: 'healthy', observedAt: '2026-10-12T15:00:00.000Z' };
const traderA = '0x1111111111111111111111111111111111111111';
const traderB = '0x2222222222222222222222222222222222222222';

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

function traderBoard(wallets: string[]): V2ContractTypes['LeaderboardsResponse'] {
  return {
    data: { snapshot: {
      category: 'trader', window: '24h', watermark,
      entries: wallets.map((wallet, index) => ({ rank: index + 1, wallet, metricRaw: String(5_000_000 * (index + 1)), metricSigned: String(5_000_000 * (index + 1)), quality: 'complete' as const })),
      methodologyVersion: 'dev-indexer-swaps-v1', snapshotId: '2881b873-06ec-5544-a753-30a471366389',
    } },
    generatedAt: '2026-10-12T15:00:01.000Z', nextCursor: null, quality: 'complete',
    requestId: '0f0e2a8e-5b3c-4d8a-9a1e-2c6d7b8f9a01', revision: '1', watermark,
  };
}

const emptySearch = { requestId: '0f0e2a8e-5b3c-4d8a-9a1e-2c6d7b8f9a01', generatedAt: '2026-10-13T05:09:44.463Z', nextCursor: null, quality: 'complete', revision: '1', watermark: null, data: { items: [] } };
const paths: string[] = [];
let trending: Answer;
let newest: Answer;
let traders: Answer;
const server = createServer((request, response) => {
  const path = request.url ?? '';
  paths.push(path);
  const chunks: Buffer[] = [];
  request.on('data', chunk => chunks.push(chunk as Buffer));
  request.on('end', () => {
    const answer = path === '/v2/rankings/trending' ? trending : path === '/v2/rankings/new' ? newest : path.startsWith('/v2/leaderboards/trader?') ? traders : null;
    let status = 404;
    let body: unknown;
    if (answer) { status = answer.status; body = answer.body; }
    else if (path.startsWith('/metadata/batch?')) { status = 200; body = {}; }
    else if (path.startsWith('/v2/search?q=fail&')) { status = 503; }
    else if (path.startsWith('/v2/search?q=coin&type=pool')) {
      status = 200;
      body = { ...emptySearch, data: { items: [{ id: '125:' + poolA, kind: 'pool', label: 'First Coin', tokenAddress: null, wallet: null, poolAddress: poolA, score: '1' }] } };
    }
    else if (path.startsWith('/v2/search?')) { status = 200; body = emptySearch; }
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
const { queryKeys } = await import('@/core/query-keys');
const { default: GlobalSearch, openSearchPalette, closeSearchPalette } = await import('./global-search');
const paxeer = defineChain({ id: 125, name: 'Paxeer', nativeCurrency: { name: 'PAX', symbol: 'PAX', decimals: 18 }, rpcUrls: { default: { http: ['http://127.0.0.1:1'] } } });
const wagmiConfig = createConfig({ chains: [paxeer], transports: { [paxeer.id]: http() }, ssr: true, multiInjectedProviderDiscovery: false });
const pushed: string[] = [];
const router = { back() {}, forward() {}, refresh() {}, push(href: string) { pushed.push(href); }, replace() {}, prefetch() {} } as unknown as React.ContextType<typeof AppRouterContext>;

function configure(trendingPools: string[], newestPools: string[], traderAnswer: Answer = { status: 404 }) {
  paths.length = 0;
  pushed.length = 0;
  trending = { status: 200, body: rankingPage('trending', trendingPools) };
  newest = { status: 200, body: rankingPage('new', newestPools) };
  traders = traderAnswer;
}

function mount() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  for (const wallet of [traderA, traderB]) queryClient.setQueryData(queryKeys.walletIdentity(wallet), null);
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

const dialog = () => document.querySelector<HTMLElement>('dialog');
const listbox = () => document.querySelector<HTMLElement>('[role="listbox"][aria-label="Search results"]');
const field = () => document.querySelector<HTMLInputElement>('input[role="combobox"]');
const strip = () => listbox()?.querySelector<HTMLElement>('[data-slot="card-strip"]') ?? null;
const cards = () => Array.from(strip()?.querySelectorAll<HTMLElement>('[role="option"]') ?? []);
const buttonNamed = (scope: ParentNode | null, name: string) =>
  Array.from(scope?.querySelectorAll<HTMLButtonElement>('button') ?? []).find(button => (button.getAttribute('aria-label') ?? button.textContent?.trim()) === name) ?? null;
const headings = () => Array.from(listbox()?.querySelectorAll('section h3') ?? [], node => node.textContent?.trim());
const setValue = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')!.set!;
function type(text: string) {
  act(() => {
    setValue.call(field()!, text);
    field()!.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  });
}
function key(name: string) {
  act(() => { field()!.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true })); });
}

afterAll(async () => {
  server.closeAllConnections();
  await new Promise<void>(resolve => server.close(() => resolve()));
  for (const [index, name] of ['NEXT_PUBLIC_DATA_API_URL', 'NEXT_PUBLIC_METADATA_API_URL', 'NEXT_PUBLIC_GATEWAY_URL'].entries()) {
    const value = previousOrigins[index];
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  dom.window.close();
});

async function paletteOpensOnTheFieldRowWithTheCloseButtonAtItsEnd() {
  configure([poolB], []);
  const view = mount();
  try {
    const panel = dialog()!;
    expect(panel).not.toBeNull();
    // No title band: nothing but the phone handle comes before the field row, and no heading is drawn.
    const children = Array.from(panel.children).filter(node => node.getAttribute('data-slot') !== 'sheet-handle');
    expect(children[0].getAttribute('data-slot')).toBe('search-field-row');
    expect(panel.querySelector('h2')).toBeNull();
    expect(panel.getAttribute('aria-label')).toBe('Search coins and users');
    const row = children[0] as HTMLElement;
    expect(row.querySelector('input[role="combobox"][data-autofocus]')).not.toBeNull();
    const names = () => Array.from(row.querySelectorAll('button'), button => button.getAttribute('aria-label'));
    expect(names()).toEqual(['Paste from clipboard', 'Close search']);
    type('pax');
    expect(names()).toEqual(['Clear search', 'Paste from clipboard', 'Close search']);
    expect(panel.querySelectorAll('button[aria-label="Close search"]')).toHaveLength(1);
    act(() => buttonNamed(row, 'Close search')!.click());
    expect(dialog()).toBeNull();
  } finally {
    view.close();
  }
}

async function idleViewShowsChipsCardsThenRecentlyViewed() {
  configure([poolB], [poolA]);
  const view = mount();
  try {
    await waitFor(() => cards().length === 1);
    const box = listbox()!;
    const chips = Array.from(box.querySelectorAll('[data-slot="discover-chips"] button[aria-pressed]'), chip => [chip.textContent, chip.getAttribute('aria-pressed')]);
    expect(chips).toEqual([['Trending', 'true'], ['Top traders', 'false']]);
    expect(buttonNamed(box, 'Scroll cards back')).not.toBeNull();
    expect(buttonNamed(box, 'Scroll cards forward')).not.toBeNull();
    expect(cards()[0].id).toMatch(new RegExp(`hot_${poolB}$`));
    expect(cards()[0].className).toMatch(/(^|\s)w-36(\s|$)/);
    expect(cards()[0].className).toMatch(/(^|\s)h-36(\s|$)/);
    // Order: chips and strip, then the sections. The present code remembers views only.
    expect(headings()).toEqual(['Recently viewed']);
    const section = box.querySelector('section')!;
    expect(strip()!.compareDocumentPosition(section) & dom.window.Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    for (const node of box.querySelectorAll('section h3')) expect(node.className).not.toMatch(/uppercase/);
    // Saving is off: one muted line with its own switch, and no checkbox anywhere in the dialog.
    expect(dialog()!.querySelector('input[type="checkbox"]')).toBeNull();
    expect(buttonNamed(section, 'Turn on saving')).not.toBeNull();
    expect(section.querySelector('[role="option"]')).toBeNull();
    expect(buttonNamed(section, 'Clear')).toBeNull();
    // Footer: key hints, not the saving choice.
    const hints = dialog()!.querySelector<HTMLElement>('[data-slot="search-key-hints"]')!;
    expect(hints).not.toBeNull();
    expect(Array.from(hints.querySelectorAll('kbd'), node => node.textContent)).toEqual(['Enter', 'Esc', 'Ctrl K']);
    expect(hints.className.split(/\s+/)).toEqual(expect.arrayContaining(['hidden', 'md:flex', 'pointer-fine:flex']));
    expect(dialog()!.lastElementChild).toBe(hints);
  } finally {
    view.close();
  }
}

async function trendingChipReadsNewestWhenTheFallbackShows() {
  configure([], [poolA, poolB]);
  const view = mount();
  try {
    await waitFor(() => cards().length === 2);
    const chips = Array.from(listbox()!.querySelectorAll('[data-slot="discover-chips"] button[aria-pressed]'), chip => chip.textContent);
    expect(chips).toEqual(['Newest', 'Top traders']);
    expect(paths).toContain('/v2/rankings/new');
  } finally {
    view.close();
  }
}

async function topTradersChipListsTradersOrItsOwnEmptyState() {
  configure([poolB], [], { status: 404 });
  let view = mount();
  try {
    await waitFor(() => cards().length === 1);
    expect(paths.some(path => path.startsWith('/v2/leaderboards/'))).toBe(false);
    act(() => buttonNamed(listbox(), 'Top traders')!.click());
    await waitFor(() => /Top traders aren.t available right now/.test(strip()?.textContent ?? ''));
    expect(paths.some(path => path.startsWith('/v2/leaderboards/trader?'))).toBe(true);
    expect(cards()).toHaveLength(0);
  } finally {
    view.close();
  }
  configure([poolB], [], { status: 200, body: traderBoard([]) });
  view = mount();
  try {
    act(() => buttonNamed(listbox(), 'Top traders')!.click());
    await waitFor(() => /No traders yet/.test(strip()?.textContent ?? ''));
  } finally {
    view.close();
  }
  configure([poolB], [], { status: 200, body: traderBoard([traderA, traderB]) });
  view = mount();
  try {
    act(() => buttonNamed(listbox(), 'Top traders')!.click());
    await waitFor(() => cards().length === 2);
    expect(cards()[0].id).toMatch(new RegExp(`trader_${traderA}$`));
    key('ArrowDown');
    key('Enter');
    expect(pushed).toEqual([`/profile/${traderA}`]);
  } finally {
    view.close();
  }
}

async function savingChoiceLivesInRecentlyViewedAndClearEmptiesIt() {
  configure([poolB], []);
  const view = mount();
  try {
    await waitFor(() => cards().length === 1);
    act(() => buttonNamed(listbox(), 'Turn on saving')!.click());
    expect(buttonNamed(listbox(), 'Turn on saving')).toBeNull();
    expect(listbox()!.querySelector('section')!.textContent).toContain('Coins you open show up here');
    // Arrow keys reach the card, Enter opens the coin and remembers it.
    key('ArrowDown');
    expect(field()!.getAttribute('aria-activedescendant')).toBe(cards()[0].id);
    key('Enter');
    expect(pushed).toEqual([`/coin/${poolB}`]);
    expect(dialog()).toBeNull();
    act(() => openSearchPalette());
    await waitFor(() => (listbox()?.querySelectorAll('section [role="option"]').length ?? 0) === 1);
    const section = listbox()!.querySelector('section')!;
    const row = section.querySelector<HTMLElement>('[role="option"]')!;
    expect(row.className).toMatch(/(^|\s)min-h-14!(\s|$)/);
    expect(row.textContent).not.toMatch(/Coin 0x/);
    expect(row.textContent).toContain(`${poolB.slice(0, 6)}`);
    // The watch star sits before the row, outside the option.
    const star = row.parentElement!.querySelector('button[aria-pressed]');
    expect(star?.getAttribute('aria-label')).toMatch(/to watchlist$/);
    act(() => buttonNamed(section, 'Clear')!.click());
    expect(listbox()!.querySelectorAll('section [role="option"]')).toHaveLength(0);
  } finally {
    view.close();
  }
}

async function resultsViewUsesCoinsAndPeopleHeadings() {
  configure([poolB], []);
  const view = mount();
  try {
    type('pax');
    await waitFor(() => /No coins or users match/.test(listbox()?.textContent ?? ''));
    expect(headings()).toEqual(['Coins', 'People']);
    expect(listbox()!.textContent).toContain('No coins match "pax"');
    expect(strip()).toBeNull();
  } finally {
    view.close();
  }
}

async function searchSheetUsesTheSharedHandle() {
  configure([poolB], []);
  const view = mount();
  try {
    const { renderToStaticMarkup } = await import('react-dom/server');
    const { SheetHandle } = await import('@/ui/primitives/sheet');
    const shared = document.createElement('div');
    shared.innerHTML = renderToStaticMarkup(<SheetHandle phoneOnly />);
    // One handle, the one every other phone sheet draws (48 x 4, 12 px from the top edge, hidden from md up).
    const handles = dialog()!.querySelectorAll<HTMLElement>('[data-slot="sheet-handle"]');
    expect(handles).toHaveLength(1);
    expect(handles[0].outerHTML).toBe(shared.firstElementChild!.outerHTML);
    expect(handles[0].className.split(/\s+/)).toEqual(expect.arrayContaining(['h-1', 'w-12', 'mt-3', 'md:hidden']));
    expect(dialog()!.firstElementChild).toBe(handles[0]);
  } finally {
    view.close();
  }
}

test(paletteOpensOnTheFieldRowWithTheCloseButtonAtItsEnd.name, paletteOpensOnTheFieldRowWithTheCloseButtonAtItsEnd);
test(searchSheetUsesTheSharedHandle.name, searchSheetUsesTheSharedHandle);
test(idleViewShowsChipsCardsThenRecentlyViewed.name, idleViewShowsChipsCardsThenRecentlyViewed);
test(trendingChipReadsNewestWhenTheFallbackShows.name, trendingChipReadsNewestWhenTheFallbackShows);
test(topTradersChipListsTradersOrItsOwnEmptyState.name, topTradersChipListsTradersOrItsOwnEmptyState);
test(savingChoiceLivesInRecentlyViewedAndClearEmptiesIt.name, savingChoiceLivesInRecentlyViewedAndClearEmptiesIt);
test(resultsViewUsesCoinsAndPeopleHeadings.name, resultsViewUsesCoinsAndPeopleHeadings);

test('paste focuses the field, repeated hits are immediate and one arrow opens the first coin', async () => {
  configure([], []);
  const view = mount();
  const previous = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
  try {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { readText: async () => 'coin' } });
    const paste = buttonNamed(dialog(), 'Paste from clipboard')!;
    paste.focus();
    await act(async () => paste.click());
    expect(document.activeElement).toBe(field());
    await waitFor(() => listbox()?.textContent?.includes('First Coin') === true);
    type('x');
    type('coin');
    expect(listbox()?.textContent).toContain('First Coin');
    expect(paths.filter(path => path.startsWith('/v2/search?'))).toHaveLength(3);
    key('ArrowDown');
    expect(field()?.getAttribute('aria-activedescendant')).toBe(listbox()?.querySelector('[role=option]')?.id);
    key('Enter');
    expect(pushed).toContain('/coin/' + poolA);
  } finally {
    if (previous) Object.defineProperty(navigator, 'clipboard', previous);
    else Reflect.deleteProperty(navigator, 'clipboard');
    view.close();
  }
});

test('failed lookup gives one retry without reporting an empty result', async () => {
  configure([], []);
  const view = mount();
  try {
    type('fail');
    await waitFor(() => !!buttonNamed(listbox(), 'Try again'));
    expect(listbox()?.textContent?.match(/Try again/g)).toHaveLength(1);
    expect(listbox()?.textContent).not.toContain('No users');
    act(() => buttonNamed(listbox(), 'Try again')!.click());
    await waitFor(() => paths.filter(path => path.includes('q=fail&type=pool')).length === 2);
  } finally { view.close(); }
});
