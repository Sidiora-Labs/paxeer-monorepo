/**
 * The chart card's degraded states, rendered with the real TvChart, the app providers and the real
 * replay datafeed against a local HTTP origin:
 *  - a candle history read that never answers: after CHART_ANSWER_BUDGET_MS of wall time the
 *    "Loading chart" spinner gives way to a compact unavailable chip on surface-1 inside the card
 *    frame, with a "Check again" retry; a late answer clears it;
 *  - a chart initialisation failure carrying transport text ("Failed to fetch") renders through
 *    humanErrorText, so the raw text never reaches the screen.
 */
import { applyBrowserSurface } from '@/core/app-foundation/browser-surface.test-support';
import { createServer, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import React, { act } from 'react';
import type { Root } from 'react-dom/client';
import type { QueryClient } from '@tanstack/react-query';
import type { ChartAccessibleView } from './udf-datafeed';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';

interface BrowserDom { window: Window & typeof globalThis; reconfigure(options: { url: string }): void }
type JsdomModule = { JSDOM: new (html: string, options: { url: string; pretendToBeVisual: boolean }) => BrowserDom };
const { JSDOM } = createRequire(import.meta.url)('jsdom') as JsdomModule;
const dom = new JSDOM('<!DOCTYPE html><html><body></body></html>', { url: 'http://localhost:3000', pretendToBeVisual: true });
const browserGlobals = globalThis as unknown as Record<string, unknown>;
for (const key of Object.getOwnPropertyNames(dom.window)) {
  if (key in globalThis || key.startsWith('_')) continue;
  const value = (dom.window as unknown as Record<string, unknown>)[key];
  browserGlobals[key] = typeof value === 'function' && !/^[A-Z]/.test(key) ? value.bind(dom.window) : value;
}
browserGlobals.Event = dom.window.Event;
browserGlobals.CustomEvent = dom.window.CustomEvent;
browserGlobals.window = dom.window;
browserGlobals.document = dom.window.document;
browserGlobals.IS_REACT_ACT_ENVIRONMENT = true;
const closeBrowserSurface = applyBrowserSurface();

const pool = '0xce20da50f92d21d8bee497910c782e9aa25b6263';
const outage = { code: 'DEPENDENCY_UNAVAILABLE', message: 'no backing service', requestId: '0f0e2a8e-5b3c-4d8a-9a1e-2c6d7b8f9a01', retryable: false, retryAfterMs: null, fieldErrors: [], details: null };
/** Candle history reads held open (the datafeed "never answers") until the test releases them. */
let holdCandles = true;
const held: ServerResponse[] = [];
const candleReads: string[] = [];
const recorded = JSON.parse(readFileSync(new URL('../../core/test-fixtures/market-production/core-api-wire.json', import.meta.url), 'utf8'));
let emptyMarket = false;
let tradedMarket = false;
let snapshotReads = 0;
let tradeReads = 0;

function answerOutage(response: ServerResponse) {
  response.statusCode = 503;
  response.setHeader('Content-Type', 'application/json');
  response.end(JSON.stringify(outage));
}

const server = createServer((request, response) => {
  response.setHeader('Access-Control-Allow-Origin', '*');
  if (request.method === 'OPTIONS') {
    response.setHeader('Access-Control-Allow-Methods', 'GET,POST');
    response.setHeader('Access-Control-Allow-Headers', '*');
    response.statusCode = 204; response.end(); return;
  }
  const url = request.url ?? '';
  if (emptyMarket && url.startsWith('/v2/snapshots?') && new URL(url, 'http://localhost').searchParams.get('topics')?.includes('market.stats.')) {
    response.writeHead(200, { 'Content-Type': 'application/json', 'X-Schema-Version': '2' });
    response.end(JSON.stringify({ ...recorded.snapshot.body, data: { snapshot: { ...recorded.snapshot.body.data.snapshot, topics: recorded.snapshot.body.data.snapshot.topics.filter((entry: { topic: string }) => entry.topic.startsWith('market.stats.')) } } }));
    return;
  }
  if ((emptyMarket || tradedMarket) && url.startsWith('/v2/snapshots?')) {
    snapshotReads++;
    response.writeHead(404, { 'Content-Type': 'application/json', 'X-Schema-Version': '2', 'Retry-After': '8', 'Cache-Control': 'no-store' });
    response.end(JSON.stringify({ ...outage, code: 'TOPIC_NOT_STARTED', message: 'Topic has no first frame', retryable: true, retryAfterMs: 8000 }));
    return;
  }
  if ((emptyMarket || tradedMarket) && url.startsWith(`/v2/pools/${pool}/trades`)) {
    tradeReads++;
    response.writeHead(200, { 'Content-Type': 'application/json', 'X-Schema-Version': '2' });
    response.end(JSON.stringify(emptyMarket ? { ...recorded.tradesFirstPage.body, revision: null, watermark: null, nextCursor: null, data: { items: [] } } : recorded.trades.body));
    return;
  }
  if (url.startsWith(`/v2/pools/${pool}/candles`)) {
    candleReads.push(url);
    if (emptyMarket) {
      response.writeHead(200, { 'Content-Type': 'application/json', 'X-Schema-Version': '2' });
      response.end(JSON.stringify({ ...recorded.candles.body, revision: null, watermark: null, data: { ...recorded.candles.body.data, items: [] } }));
      return;
    }
    if (tradedMarket) {
      // The recorded candles, inside the requested half-open window (the feed also reads the candle before a page).
      const query = new URL(url, 'http://localhost').searchParams;
      const from = Date.parse(query.get('from') ?? ''), to = Date.parse(query.get('to') ?? '');
      const interval = query.get('interval');
      const items = recorded.candles.body.data.items.map((item: { start: string }) => interval === '5m'
        ? { ...item, interval, start: new Date(Math.floor(Date.parse(item.start) / 300000) * 300000).toISOString() }
        : item).filter((item: { start: string }) => Date.parse(item.start) >= from && Date.parse(item.start) < to);
      response.writeHead(200, { 'Content-Type': 'application/json', 'X-Schema-Version': '2' });
      response.end(JSON.stringify({ ...recorded.candles.body, data: { ...recorded.candles.body.data, items } }));
      return;
    }
    if (holdCandles) { held.push(response); return; }
  }
  answerOutage(response);
});
const origin = await new Promise<string>(resolve => server.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}`)));
dom.reconfigure({ url: origin });
for (const name of ['DATA_API_URL', 'GATEWAY_URL', 'USER_API_URL', 'METADATA_API_URL', 'PNL_API_URL', 'SOCIAL_API_URL', 'RPC_URL']) process.env[`NEXT_PUBLIC_${name}`] = origin;
process.env.NEXT_PUBLIC_STREAM_ORIGIN = 'ws://127.0.0.1:1';

const { createRoot } = await import('react-dom/client');
const { SdkClient } = await import('@kindle/sdk');
const { useQueryClient } = await import('@tanstack/react-query');
const AppProviders = (await import('@/ui/providers/app-providers')).default;
const { MarketClientProvider, useMarketLive } = await import('@/page-modules/token/market-session-context');
const { default: TvChart, CHART_ANSWER_BUDGET_MS, ChartPriceList } = await import('./tv-chart');
const { renderToStaticMarkup } = await import('react-dom/server');
const { transientRetryBudgetMs } = await import('@/core/transient-retry');
const { defaultChartSettings, updateChartSettings } = await import('@/widgets/coin/use-chart-settings');

const BORDER = /\b(border(?!-0\b|-none\b)(-[a-z0-9/\[\]-]+)?|divide-[a-z]|ring-(?!offset)[a-z0-9]|outline-(?!none|focus|2|offset)[a-z]+)\b|shadow/;
const stream = 'ws://127.0.0.1:1';

/**
 * Bumped after every test. A test that ran past its time limit keeps running in the background;
 * its waits and ticks are bound to the generation it started in, so once the next test has begun
 * they stop instead of driving that test's clock and tree.
 */
let generation = 0;
function session() {
  const own = generation;
  async function tick(ms: number) {
    if (own !== generation) throw new Error('This test has already ended');
    await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  }
  async function waitFor(check: () => boolean, budgetMs = 5_000) {
    for (let spent = 0; !check(); spent += 25) {
      if (spent > budgetMs) throw new Error(`Condition not met in time: ${document.body.textContent?.slice(0, 400)}`);
      await tick(25);
    }
  }
  return { tick, waitFor };
}

let root: Root | undefined;
let container: HTMLDivElement | undefined;
let queryClient: QueryClient | undefined;

function ChartScenario() {
  queryClient = useQueryClient();
  const market = useMarketLive(pool, { enabled: emptyMarket });
  return <TvChart poolAddress={pool} market={emptyMarket ? market.session : undefined} />;
}

function mount() {
  const client = new SdkClient({ apiOrigin: origin, identityOrigin: origin, mediaOrigin: origin, streamOrigin: stream, approvedStreamOrigins: [stream], production: false });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => { root!.render(<AppProviders><MarketClientProvider client={client}><ChartScenario /></MarketClientProvider></AppProviders>); });
  return container;
}

afterEach(() => {
  generation++;
  if (root) act(() => root!.unmount());
  root = undefined;
  queryClient?.clear();
  queryClient = undefined;
  container?.remove();
  container = undefined;
  emptyMarket = false;
  tradedMarket = false;
  candleReads.length = 0;
  updateChartSettings(defaultChartSettings);
  delete (window as { TradingView?: unknown }).TradingView;
  vi.useRealTimers();
});
afterAll(() => { for (const response of held.splice(0)) answerOutage(response); server.close(); });

describe('TvChart degraded canvas', () => {
  async function topicNotStartedShowsEmptyCandlesAndWaitingUpdates() {
    const { tick, waitFor } = session();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true });
    emptyMarket = true;
    snapshotReads = 0;
    tradeReads = 0;
    const view = mount();
    const mounted = root!;
    await waitFor(() => view.textContent?.includes('The chart starts with the first trade.') === true && candleReads.length > 0 && tradeReads > 0);
    expect(snapshotReads).toBe(0);
    expect(view.textContent).toContain('No trades yet');
    const status = view.querySelector('section[aria-label="Price chart"] [role="status"]')!;
    expect(status.firstElementChild?.textContent).toBe('Waiting for trades');
    const retry = status.querySelector('button');
    expect(retry?.textContent).toBe('Try again');
    expect(retry?.classList.contains('invisible')).toBe(true);
    expect(retry?.hasAttribute('inert')).toBe(true);
    expect(retry?.getAttribute('aria-hidden')).toBe('true');
    expect(status.querySelector('[data-numeric]')).toBeNull();
    expect(status.textContent).not.toMatch(/Last update at block|—/);
    expect(view.textContent).not.toMatch(/TOPIC_NOT_STARTED|Loading chart|Updates paused|May be out of date/);
    expect(view.querySelector('[role="alert"], [data-state="unavailable"]')).toBeNull();
    expect(view.querySelector<HTMLElement>('[data-chart-canvas]')?.style.visibility).toBe('hidden');
    expect(view.querySelector('[data-chart-canvas]')?.getAttribute('aria-hidden')).toBe('true');
    expect(view.querySelector('[data-chart-empty]')).not.toBeNull();
    expect(view.querySelector('[data-opening-chart]')).toBeNull();
    expect(view.querySelector('[data-opening-price]')?.textContent).toContain('Opening price');
    expect(view.querySelector('[data-chart-empty]')?.textContent).not.toContain('Try again');
    act(() => mounted.unmount());
    if (root === mounted) root = undefined;
    await tick(20_000);
    expect(snapshotReads).toBe(0);
  }
  it(topicNotStartedShowsEmptyCandlesAndWaitingUpdates, topicNotStartedShowsEmptyCandlesAndWaitingUpdates);

  it('an interval press before widget readiness changes both the opening canvas and widget', async () => {
    const { waitFor } = session();
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'], shouldAdvanceTime: true });
    vi.setSystemTime(Date.parse(recorded.candles.body.data.items[0].start) + 60_000);
    tradedMarket = true;
    const intervals: string[] = [];
    (window as { TradingView?: unknown }).TradingView = { widget: class {
      constructor({ interval, container }: { interval: string; container: HTMLElement }) {
        intervals.push(interval);
        container.appendChild(document.createElement('iframe'));
      }
      onChartReady() {}
      remove() {}
    } };
    updateChartSettings({ interval: '1' });
    const view = mount();
    const canvas = () => view.querySelector('[data-opening-chart]');
    await waitFor(() => canvas() !== null);
    const old = canvas();
    expect(intervals).toEqual(['1']);
    act(() => view.querySelector<HTMLButtonElement>('[aria-label="5 minutes"]')!.click());
    await waitFor(() => intervals.at(-1) === '5' && canvas() !== null && canvas() !== old);
    expect(candleReads.some(path => path.includes('interval=5m'))).toBe(true);
    expect(intervals).toEqual(['1', '5']);
  }, 30_000);

  async function tradedCoinKeepsFeedStatusWhileWaitingForFirstFrame() {
    const { waitFor } = session();
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'], shouldAdvanceTime: true });
    vi.setSystemTime(Date.parse(recorded.candles.body.data.items[0].start) + 60_000);
    updateChartSettings({ interval: '1' });
    tradedMarket = true;
    snapshotReads = 0;
    tradeReads = 0;
    const view = mount();
    await waitFor(() => snapshotReads === 1 && tradeReads > 0 && view.querySelector('[data-opening-chart]') !== null);
    const status = view.querySelector('section[aria-label="Price chart"] [role="status"]')!;
    expect(status.textContent).toContain('Syncing...');
    expect(status.querySelector('button')?.textContent).toBe('Try again');
    expect(status.querySelector('[data-numeric]')).toBeNull();
    expect(status.textContent).not.toMatch(/Last update at block|—/);
    expect(view.textContent).not.toContain('Waiting for trades');
    expect(view.textContent).not.toContain('No trades yet');
    const prices = view.querySelector<HTMLButtonElement>('button[aria-controls="canonical-chart-table"]')!;
    act(() => { prices.click(); });
    // The rows come from the candle history read, which is answered on its own schedule: the
    // feed status above can settle first.
    const rows = () => view.querySelectorAll('[aria-label="Prices and volume"] tbody tr').length;
    await waitFor(() => rows() > 0);
    expect(rows()).toBeGreaterThan(0);
  }
  it(tradedCoinKeepsFeedStatusWhileWaitingForFirstFrame, tradedCoinKeepsFeedStatusWhileWaitingForFirstFrame);

  it('bounds the wait on the candle datafeed by the transient-retry wall-time budget', () => {
    expect(CHART_ANSWER_BUDGET_MS).toBe(transientRetryBudgetMs);
    expect(CHART_ANSWER_BUDGET_MS).toBe(15_000);
  });

  it('replaces the spinner with a compact unavailable chip when the datafeed never answers, and clears it on a late answer', async () => {
    const { tick, waitFor } = session();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'], shouldAdvanceTime: true });
    holdCandles = true;
    const view = mount();
    const card = () => view.querySelector('section[aria-label="Price chart"]') as HTMLElement | null;
    await waitFor(() => candleReads.length > 0);

    // Inside the budget: the loading overlay, no chip.
    await tick(CHART_ANSWER_BUDGET_MS - 1_000);
    expect(card()).not.toBeNull();
    expect(card()!.textContent).toContain('Loading chart');
    expect(card()!.querySelector('[data-state="unavailable"]')).toBeNull();

    // Past the budget with no answer: the chip on surface-1, inside the same card frame.
    await tick(1_500);
    const chip = card()!.querySelector('[data-state="unavailable"]') as HTMLElement | null;
    expect(chip).not.toBeNull();
    expect(chip!.textContent).toContain('Chart data is not available yet');
    expect(chip!.className).toContain('bg-surface-2');
    expect(chip!.closest('.absolute')?.className).toContain('bg-surface-1');
    expect(card()!.textContent).not.toContain('Loading chart');
    expect(card()!.textContent).not.toMatch(/Failed to fetch|unavailable right now/i);
    // The card keeps its toolbar and data disclosure around the chip.
    expect(card()!.querySelector('button[aria-controls="canonical-chart-table"]')).not.toBeNull();
    for (const node of Array.from(card()!.querySelectorAll('section, div, span'))) expect(node.className).not.toMatch(BORDER);

    // "Check again" restarts the read; it is still held, so the wait starts over from loading.
    const before = candleReads.length;
    const retry = Array.from(chip!.querySelectorAll('button')).find(button => button.textContent === 'Try again');
    expect(retry).toBeDefined();
    act(() => { retry!.click(); });
    await waitFor(() => candleReads.length > before);
    expect(card()!.querySelector('[data-state="unavailable"]')).toBeNull();
    await tick(CHART_ANSWER_BUDGET_MS + 500);
    expect(card()!.querySelector('[data-state="unavailable"]')).not.toBeNull();

    // A late answer (here the history read's real 503) settles the wait and clears the chip.
    holdCandles = false;
    for (const response of held.splice(0)) answerOutage(response);
    await waitFor(() => card()!.querySelector('[data-state="unavailable"]') === null);
  }, 30_000);

  it('renders a chart initialisation failure through humanErrorText, never the raw transport text', async () => {
    const { waitFor } = session();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true });
    holdCandles = false;
    // The vendor library global (public/charting_library) failing to fetch its own bundle.
    (window as { TradingView?: unknown }).TradingView = { widget: class { constructor() { throw new TypeError('Failed to fetch'); } } };
    const view = mount();
    await waitFor(() => view.querySelector('section[aria-label="Price chart"] [role="alert"]') !== null);
    const alert = view.querySelector('section[aria-label="Price chart"] [role="alert"]') as HTMLElement;
    expect(alert.getAttribute('data-state')).toBe('error');
    expect(alert.textContent).toContain("Chart can't load right now");
    expect(view.textContent).not.toContain('Failed to fetch');
    expect(alert.closest('.absolute')?.className).toContain('bg-surface-1');
    expect(alert.className).not.toMatch(BORDER);
    expect(Array.from(alert.querySelectorAll('button')).map(button => button.textContent)).toContain('Try again');
    // The canonical data table opens alongside the error, as before.
    expect(view.querySelector('#canonical-chart-table')).not.toBeNull();
  }, 30_000);
});

describe('ChartPriceList', () => {
  /** One 5-minute candle as the reviewer saw it: sub-cent prices and a coin volume of 398,481.149474 (6 decimals). */
  const view: ChartAccessibleView = {
    rows: [{
      start: '2026-12-11T14:05:00.000Z',
      interval: '5m',
      revision: '3',
      open: '0.00001003',
      high: '0.0000101',
      low: '0.00000997',
      close: '0.00001003',
      volumeUsdl: '4.0021',
      volumeTokenRaw: '398481149474',
    }],
    markers: [],
    annotationState: 'complete',
    annotationReason: null,
  };
  function renderList(props: { decimals?: number | null }) {
    const host = document.createElement('div');
    host.innerHTML = renderToStaticMarkup(<ChartPriceList view={view} timeframe="5m" {...props} />);
    return host;
  }
  function pricesByHeader(host: HTMLElement) {
    const table = host.querySelector('[aria-label="Prices and volume"] table')!;
    const headers = Array.from(table.querySelectorAll('thead th')).map(node => node.textContent ?? '');
    const values = Array.from(table.querySelectorAll('tbody tr')[0].children).map(node => node.textContent ?? '');
    return Object.fromEntries(headers.map((header, index) => [header, values[index]]));
  }

  function priceListCellsStayOnOneLine() {
    const host = renderList({ decimals: 6 });
    const region = host.querySelector('[role="region"][aria-label="Prices and volume"]')!;
    // The table scrolls sideways inside its region instead of wrapping its cells.
    expect(region.className.split(/\s+/)).toContain('overflow-x-auto');
    const body = Array.from(region.querySelectorAll('tbody tr > *'));
    expect(body.length).toBe(8);
    for (const cell of body) expect(cell.className.split(/\s+/), cell.textContent ?? '').toContain('whitespace-nowrap');
    // Header and body cells share the same padding, so one-line rows are the same height.
    const head = Array.from(region.querySelectorAll('thead th'));
    for (const cell of [...head, ...body]) expect(cell.className.split(/\s+/)).toContain('p-2');
  }
  it(priceListCellsStayOnOneLine.name, priceListCellsStayOnOneLine);

  function priceListCoinVolumeUsesTokenDecimals() {
    const prices = pricesByHeader(renderList({ decimals: 6 }));
    expect(Object.keys(prices)).toContain('Volume (coin)');
    expect(Object.keys(prices)).not.toContain('Volume (coin, raw)');
    expect(prices['Volume (coin)']).toBe('398.48K');
    // The dollar volume column is unchanged.
    expect(prices['Volume ($)']).toBe('$4.00');
    // Another scale reads differently: the cell applies the token's own decimals.
    expect(pricesByHeader(renderList({ decimals: 9 }))['Volume (coin)']).toBe('398.4811');
    // Without verified decimals the list makes no coin amount claim.
    const unknown = pricesByHeader(renderList({ decimals: null }))['Volume (coin)'];
    expect(unknown).toBe('—');
    expect(unknown).not.toContain('398481149474');
  }
  it(priceListCoinVolumeUsesTokenDecimals.name, priceListCoinVolumeUsesTokenDecimals);

  /** One confirmed fill marked on the 5-minute chart: 14,580 coins (6 decimals) for 147.278912 USDL. */
  const marker: ChartAccessibleView['markers'][number] = {
    id: 'fill-1',
    time: Date.parse('2026-12-11T14:06:31.000Z') / 1000,
    candleStart: '2026-12-11T14:05:00.000Z',
    interval: '5m',
    side: 'buy',
    tokenAmountRaw: '14580000000',
    usdlAmountRaw: '147278912',
    executionPrice: '0.0101',
    transactionHash: '0xf5f9ed1136e71f03ffd44ae7f80ee192998b80fccd96ad3f75824fa9ef3c2845',
    actor: '0x0f92fdd087c96dd3413ef98646b94d0d986192fa',
    actorBasis: 'sender',
  };
  function renderView(current: ChartAccessibleView, props: { decimals?: number | null; symbol?: string | null } = {}) {
    const host = document.createElement('div');
    host.innerHTML = renderToStaticMarkup(<ChartPriceList view={current} timeframe="5m" {...props} />);
    return host;
  }
  const statusText = (host: HTMLElement) => Array.from(host.querySelectorAll('[role="status"]')).map(node => node.textContent ?? '');

  function priceListSaysWhenNoTradesAreMarked() {
    for (const annotationState of ['complete', 'partial'] as const) {
      const host = renderView({ ...view, markers: [], annotationState }, { decimals: 6 });
      // No marked trades: no empty table, one muted line in its place.
      expect(host.querySelector('[aria-label="Trades on the chart"]'), annotationState).toBeNull();
      expect(host.textContent, annotationState).not.toContain('Trades shown on the chart');
      const empty = host.querySelector<HTMLElement>('[data-slot="price-list-no-marks"]');
      expect(empty, annotationState).not.toBeNull();
      expect(empty!.textContent).toBe('No trades are marked on the chart');
      expect(empty!.className.split(/\s+/)).toContain('text-text-muted');
      // The status line does not claim missing marks when there are none to miss.
      expect(statusText(host).join(' '), annotationState).not.toMatch(/Some trades are not marked/);
    }
    // Marks on another timeframe are not marks of this one.
    const elsewhere = renderView({ ...view, markers: [{ ...marker, interval: '1h' }], annotationState: 'partial' });
    expect(elsewhere.querySelector('[data-slot="price-list-no-marks"]')).not.toBeNull();
    expect(statusText(elsewhere).join(' ')).not.toMatch(/Some trades are not marked/);
    // Marks exist and some are missing: the status says so, and the table lists the marked ones.
    const partial = renderView({ ...view, markers: [marker], annotationState: 'partial' }, { decimals: 6 });
    expect(statusText(partial)).toContain('Some trades are not marked on the chart.');
    expect(partial.querySelectorAll('[aria-label="Trades on the chart"] tbody tr')).toHaveLength(1);
    expect(partial.querySelector('[data-slot="price-list-no-marks"]')).toBeNull();
    // Every mark there: up to date.
    const complete = renderView({ ...view, markers: [marker], annotationState: 'complete' }, { decimals: 6 });
    expect(statusText(complete)).toContain('Trade markers are up to date.');
    // Still loading: says so, and claims no empty list yet.
    const loading = renderView({ ...view, markers: [], annotationState: 'unavailable' });
    expect(statusText(loading).join(' ')).toMatch(/still loading/);
    expect(loading.querySelector('[data-slot="price-list-no-marks"]')).toBeNull();
  }
  it(priceListSaysWhenNoTradesAreMarked.name, priceListSaysWhenNoTradesAreMarked);

  function priceListTradeAmountsAreFormatted() {
    const trades = (host: HTMLElement) => {
      const table = host.querySelector('[aria-label="Trades on the chart"] table')!;
      const headers = Array.from(table.querySelectorAll('thead th')).map(node => node.textContent ?? '');
      const values = Array.from(table.querySelectorAll('tbody tr')[0].children).map(node => node.textContent ?? '');
      return Object.fromEntries(headers.map((header, index) => [header, values[index]]));
    };
    const cells = trades(renderView({ ...view, markers: [marker], annotationState: 'complete' }, { decimals: 6, symbol: 'PUMP' }));
    for (const header of Object.keys(cells)) expect(header).not.toMatch(/raw/i);
    expect(Object.keys(cells)).toEqual(expect.arrayContaining(['Amount', 'USDL']));
    // The trade feed's own formatters, with units.
    expect(cells.Amount).toBe('14.58K PUMP');
    expect(cells.USDL).toBe('147.28 USDL');
    for (const text of Object.values(cells)) {
      expect(text).not.toContain('14580000000');
      expect(text).not.toContain('147278912');
    }
    // Without verified decimals the list makes no coin amount claim; the USDL amount stays.
    const unknown = trades(renderView({ ...view, markers: [marker], annotationState: 'complete' }, { decimals: null, symbol: 'PUMP' }));
    expect(unknown.Amount).toBe('—');
    expect(unknown.USDL).toBe('147.28 USDL');
  }
  it(priceListTradeAmountsAreFormatted.name, priceListTradeAmountsAreFormatted);
});

afterAll(closeBrowserSurface);
