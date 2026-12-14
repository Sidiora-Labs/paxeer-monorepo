/**
 * The chart's look, as handed to the charting library: the real TvChart mounts against a stand-in
 * library global that records the widget options, the properties applied after a theme change and
 * the custom properties of the chart's own document. Colours are the page's tokens, resolved by a
 * real browser engine (tokens.css), in both colour schemes.
 */
import { applyBrowserSurface } from '@/core/app-foundation/browser-surface.test-support';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createRequire } from 'node:module';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import React, { act } from 'react';
import type { Root } from 'react-dom/client';
import type { BrowserType } from 'playwright';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';

/**
 * The DOM used here does not substitute var() inside a colour, so every role is resolved by the
 * browser engine below, once per colour scheme, and the chart reads the resolved values.
 */
vi.mock('@/core/app-foundation/surface-color', () => ({
  surfaceColor: (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim() || undefined,
}));

interface BrowserDom { window: Window & typeof globalThis; reconfigure(options: { url: string }): void }
type JsdomModule = { JSDOM: new (html: string, options: { url: string; pretendToBeVisual: boolean }) => BrowserDom };
const { JSDOM } = createRequire(import.meta.url)('jsdom') as JsdomModule;
const dom = new JSDOM('<!DOCTYPE html><html data-color-mode="dark"><body></body></html>', { url: 'http://localhost:3000', pretendToBeVisual: true });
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

/** Every `--sl-*` role of tokens.css as the browser computes it in each scheme (colours as rgb()). */
async function resolvedSchemes(): Promise<string> {
  const { chromium } = createRequire(join(process.cwd(), 'package.json'))('playwright') as { chromium: BrowserType };
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    await page.setContent('<!doctype html><html><head></head><body></body></html>');
    await page.addStyleTag({ content: readFileSync(join(process.cwd(), 'src/app/tokens.css'), 'utf8') });
    return await page.evaluate(() => {
      const blocks: string[] = [];
      for (const scheme of ['dark', 'light']) {
        document.documentElement.setAttribute('data-color-mode', scheme);
        const root = getComputedStyle(document.documentElement);
        const probe = document.createElement('span');
        document.body.append(probe);
        const declarations: string[] = [];
        for (const name of Array.from(root)) {
          if (!name.startsWith('--sl-')) continue;
          let value = root.getPropertyValue(name).trim();
          probe.style.color = '';
          probe.style.color = `var(${name})`;
          if (value && CSS.supports('color', value)) value = getComputedStyle(probe).color;
          declarations.push(`${name}:${value}`);
        }
        probe.remove();
        blocks.push(`html[data-color-mode="${scheme}"] { ${declarations.join(';')} }`);
      }
      return blocks.join('\n');
    });
  } finally {
    await browser.close();
  }
}
const schemes = document.createElement('style');
schemes.textContent = await resolvedSchemes();
document.head.append(schemes);

/** Every read the chart makes is refused: the look does not depend on market data. */
const server = createServer((request, response) => {
  response.setHeader('Access-Control-Allow-Origin', '*');
  response.statusCode = request.method === 'OPTIONS' ? 204 : 503;
  response.setHeader('Content-Type', 'application/json');
  response.end(request.method === 'OPTIONS' ? '' : JSON.stringify({ code: 'DEPENDENCY_UNAVAILABLE', message: 'no backing service', requestId: '0f0e2a8e-5b3c-4d8a-9a1e-2c6d7b8f9a01', retryable: false, retryAfterMs: null, fieldErrors: [], details: null }));
});
const origin = await new Promise<string>(resolve => server.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}`)));
dom.reconfigure({ url: origin });
for (const name of ['DATA_API_URL', 'GATEWAY_URL', 'USER_API_URL', 'METADATA_API_URL', 'PNL_API_URL', 'SOCIAL_API_URL', 'RPC_URL']) process.env[`NEXT_PUBLIC_${name}`] = origin;
process.env.NEXT_PUBLIC_STREAM_ORIGIN = 'ws://127.0.0.1:1';

const { createRoot } = await import('react-dom/client');
const { marketRetryPace } = await import('@/core/retry-pace');
const { SdkClient } = await import('@kindle/sdk');
const AppProviders = (await import('@/ui/providers/app-providers')).default;
const { MarketClientProvider } = await import('@/page-modules/token/market-session-context');
const { surfaceColor } = await import('@/core/app-foundation/surface-color');
const { setColorMode } = await import('@/core/app-foundation/color-mode');
const { default: TvChart, chartCssProperties, CoinChartHost } = await import('./tv-chart');
const { CHART_DEFAULT_HEIGHT, CHART_MAX_HEIGHT, CHART_MIN_HEIGHT, defaultChartSettings, updateChartSettings } = await import('@/widgets/coin/use-chart-settings');

vi.mock('@/core/market/use-pool-snapshot', () => ({
  usePoolSnapshot: () => ({ data: { pool: {}, token: { supplyQuality: 'verified', decimalsQuality: 'verified', decimals: 18, totalSupplyRaw: '1000000000000000000000000000' } } }),
}));
const pool = '0xce20da50f92d21d8bee497910c782e9aa25b6263';
const stream = 'ws://127.0.0.1:1';

type Options = Record<string, unknown> & {
  overrides: Record<string, unknown>;
  studies_overrides?: Record<string, unknown>;
  enabled_features?: string[];
  disabled_features?: string[];
  loading_screen?: { backgroundColor?: string; foregroundColor?: string };
  toolbar_bg?: string;
  custom_css_url?: string;
};

/**
 * The library's own geometry, measured on the real library (v28.3, public/charting_library) in the
 * chart card with six candles: the price pane is 311 px tall at the default chart height (380 px; the
 * bar under the chart and the time scale take the rest), the legend's text starts 7 px below the
 * pane's top and ends 25 px below it on one line (from about 800 px of width) and 44 px below it
 * on two lines (the close, the change and the percentage wrap under the title on a phone), and
 * the last-price label is a 20 px pill centred on the last close.
 */
const LIBRARY_PANE_AT_DEFAULT_HEIGHT = 311;
const LIBRARY_CHROME_HEIGHT = 380 - LIBRARY_PANE_AT_DEFAULT_HEIGHT;
const LEGEND_BOTTOM: Record<number, number> = { 1440: 25, 390: 44 };
const LAST_PRICE_LABEL_HALF = 10;
/** The library's logo in the pane's lower left corner reaches 46 px above the time scale; the lowest candle stays under none of it. */
const BOTTOM_CLEARANCE = 47;

/**
 * A stand-in for the library: it records what the chart hands over and reports the studies it was
 * asked to create. Its time scale starts at the library's own opening view (6 px bars, 10 bars of
 * right offset) and its price pane is as tall as the library draws it in the default chart height.
 */
class RecordingWidget {
  static last: RecordingWidget | null = null;
  /** Bars the next widget's loaded history holds. */
  static bars = 6;
  readonly options: Options;
  readonly frame: HTMLIFrameElement;
  resolution: string;
  readonly css = new Map<string, string>();
  readonly applied: Record<string, unknown>[] = [];
  readonly studies: string[] = [];
  /** The price pane's height the next widget reports. */
  static paneHeight = LIBRARY_PANE_AT_DEFAULT_HEIGHT;
  bars = RecordingWidget.bars;
  paneHeight = RecordingWidget.paneHeight;
  readonly timeScale = { barSpacing: 6, rightOffset: 10, spacingSets: 0, offsetSets: 0 };
  readonly dataLoaded: (() => void)[] = [];
  readonly intervalChanged: ((interval: string) => void)[] = [];
  private ready: (() => void)[] = [];
  constructor(options: Options) {
    this.options = options;
    this.resolution = String(options.interval);
    const container = options.container as HTMLElement;
    container.innerHTML = '<iframe></iframe>';
    this.frame = container.querySelector('iframe')!;
    if (options.enabled_features?.includes('create_volume_indicator_by_default')) this.studies.push('Volume');
    RecordingWidget.last = this;
  }
  onChartReady(callback: () => void) { this.ready.push(callback); }
  fireReady() { for (const callback of this.ready.splice(0)) callback(); }
  setCSSCustomProperty(name: string, value: string) { this.css.set(name, value); }
  changeTheme() { return Promise.resolve(); }
  applyOverrides(overrides: Record<string, unknown>) { this.applied.push(overrides); }
  applyStudiesOverrides() {}
  readonly symbols: string[] = [];
  setSymbol(symbol: string, interval: string, ready: () => void) {
    this.symbols.push(symbol);
    this.resolution = interval;
    ready();
  }
  remove() {}
  /** The series finished a history load (a first load, an interval change, or the library's own reload). */
  loadData() { for (const callback of [...this.dataLoaded]) callback(); }
  /** The person changes the interval in the chart. */
  changeInterval(interval: string) { this.resolution = interval; for (const callback of [...this.intervalChanged]) callback(interval); }
  activeChart() {
    const studies = this.studies;
    const subscription = { subscribe() {}, unsubscribe() {} };
    const watch = <T,>(list: T[]) => ({ subscribe: (_owner: unknown, callback: T) => { list.push(callback); }, unsubscribe: (_owner: unknown, callback: T) => { list.splice(list.indexOf(callback) >>> 0, 1); } });
    const scale = this.timeScale;
    return {
      getAllStudies: () => studies.map((name, index) => ({ id: String(index), name })),
      createStudy: (name: string) => { studies.push(name); return Promise.resolve(String(studies.length)); },
      dataReady: (callback?: () => void) => { callback?.(); return true; },
      onDataLoaded: () => watch(this.dataLoaded),
      onIntervalChanged: () => watch(this.intervalChanged as unknown[]),
      exportData: () => Promise.resolve({ schema: [], data: Array.from({ length: this.bars }, (_, index) => new Float64Array([index])), displayedData: [] }),
      getPanes: () => [{ getHeight: () => this.paneHeight, getMainSourcePriceScale: () => null }],
      getTimeScale: () => ({
        barSpacing: () => scale.barSpacing,
        rightOffset: () => scale.rightOffset,
        setBarSpacing: (value: number) => { scale.barSpacing = value; scale.spacingSets++; },
        setRightOffset: (value: number) => { scale.rightOffset = value; scale.offsetSets++; },
        width: () => 1297,
      }),
      subscription,
      resolution: () => this.resolution,
      setResolution: (interval: string) => { this.changeInterval(interval); return Promise.resolve(true); },
      refreshMarks() {},
      clearMarks() {},
      getVisibleRange: () => ({ from: 0, to: 0 }),
      setVisibleRange: () => Promise.resolve(),
    };
  }
}

let root: Root | undefined;
let host: HTMLDivElement | undefined;
/** The width the chart's container lays out at (the DOM here does no layout). */
let chartWidth = 1440;
Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get() { return chartWidth; } });

async function mountChart({ width = 1440, bars = 6, ready = true }: { width?: number; bars?: number; ready?: boolean } = {}) {
  (window as { TradingView?: unknown }).TradingView = { widget: RecordingWidget };
  RecordingWidget.last = null;
  RecordingWidget.bars = bars;
  chartWidth = width;
  const client = new SdkClient({ apiOrigin: origin, identityOrigin: origin, mediaOrigin: origin, streamOrigin: stream, approvedStreamOrigins: [stream], production: false });
  host = document.createElement('div');
  host.className = 'bg-surface-1';
  document.body.appendChild(host);
  root = createRoot(host);
  const renderPool = (address: string) => act(() => {
    root!.render(<AppProviders><MarketClientProvider client={client}><TvChart poolAddress={address} /></MarketClientProvider></AppProviders>);
  });
  renderPool(pool);
  for (let spent = 0; !RecordingWidget.last; spent += 25) {
    if (spent > 5_000) throw new Error('The chart did not create its widget');
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 25)); });
  }
  const widget = RecordingWidget.last as RecordingWidget;
  if (ready) act(() => widget.fireReady());
  return { widget, view: host, renderPool };
}

function mockCandleHistory({ holdOpening = false, refuseOpening = false } = {}) {
  const fixture = JSON.parse(readFileSync(join(process.cwd(), 'src/core/test-fixtures/market-production/core-api-wire.json'), 'utf8'));
  const page = fixture.candles.body;
  const intervals: string[] = [];
  const original = globalThis.fetch;
  const requests = vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
    const url = new URL(String(input), origin);
    if (url.pathname.endsWith('/' + pool)) return Promise.resolve(Response.json(fixture.v2Reads.responses.poolDetailReal.body));
    if (!url.pathname.endsWith('/candles')) return original(input, init);
    const interval = url.searchParams.get('interval')!;
    intervals.push(interval);
    if (refuseOpening && interval === '5m') {
      return Promise.resolve(Response.json({ retryable: true, retryAfterMs: 20_000 }, { status: 429 }));
    }
    if (holdOpening && interval === '5m') return new Promise((_, reject) => init?.signal?.addEventListener('abort', () => reject(init.signal?.reason)));
    const duration = interval === '5m' ? 300000 : 60000;
    const start = Math.floor(Date.now() / duration) * duration;
    const items = Date.parse(url.searchParams.get('to')!) > start
      ? [{ ...page.data.items[0], interval, start: new Date(start).toISOString() }] : [];
    return Promise.resolve(Response.json({ ...page, data: { ...page.data, items } }));
  });
  return { intervals, requests };
}

describe('chart frame ownership', () => {
  it('keeps the original layout canvas and frame when the pending market arrives', async () => {
    window.TradingView = { widget: RecordingWidget };
    const client = new SdkClient({ apiOrigin: origin, identityOrigin: origin, mediaOrigin: origin, streamOrigin: stream, approvedStreamOrigins: [stream], production: false });
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    const render = (pending: boolean) => act(() => {
      root!.render(
        <AppProviders><MarketClientProvider client={client}>
          <CoinChartHost grid="grid">
            {pending ? <div>Loading</div> : <TvChart poolAddress={pool} />}
          </CoinChartHost>
        </MarketClientProvider></AppProviders>
      );
    });
    render(true);
    const canvas = host.querySelector('[data-chart-canvas]')!;
    const frame = canvas.querySelector('iframe');
    expect(frame).toBeTruthy();
    render(false);
    expect(canvas.getAttribute('data-chart-widgets')).toBe('1');
    expect(host.querySelector('[data-chart-canvas]')).toBe(canvas);
    expect(canvas.querySelector('iframe')).toBe(frame);
    expect(host.querySelectorAll('iframe')).toHaveLength(1);
  });

  it('ignores a late ready from the first widget and accepts either signal only once for the second', async () => {
    const { widget, renderPool } = await mountChart({ ready: false });
    const canvas = widget.frame.parentElement!;
    renderPool('0x1111111111111111111111111111111111111111');
    const next = RecordingWidget.last!;
    expect(next).not.toBe(widget);
    expect(canvas.querySelectorAll('iframe')).toHaveLength(1);
    expect(canvas.firstChild).toBe(next.frame);
    act(() => widget.fireReady());
    expect(widget.css.size).toBe(0);
    expect(canvas.dataset.chartReady).toBe('false');
    expect(canvas.dataset.chartWidgets).toBe('2');
    Object.assign(next.frame.contentWindow!, { widgetReady: (callback: () => void) => callback() });
    act(() => { next.frame.dispatchEvent(new Event('load')); });
    expect(canvas.dataset.chartReady).toBe('true');
    expect(next.css.get('--sl-chart-legend-text')).toBe(role('--sl-chart-legend-text'));
    act(() => next.fireReady());
    expect(next.intervalChanged).toHaveLength(1);
  });

  it('clears an unloaded frame even when vendor remove leaves it attached', async () => {
    const { widget } = await mountChart({ ready: false });
    const canvas = widget.frame.parentElement!;
    act(() => root!.unmount());
    root = undefined;
    widget.fireReady();
    expect(canvas.querySelector('iframe')).toBeNull();
    expect(canvas.dataset.chartReady).toBe('false');
    expect(canvas.dataset.chartResolution).toBeUndefined();
    expect(widget.css.size).toBe(0);
  });

  it('applies the latest interval and palette when only the frame signals ready', async () => {
    const { widget } = await mountChart({ ready: false });
    act(() => { updateChartSettings({ interval: '1' }); setColorMode('light'); });
    const next = RecordingWidget.last!;
    expect(next).not.toBe(widget);
    expect(widget.frame.isConnected).toBe(false);
    const canvas = next.frame.parentElement!;
    act(() => widget.fireReady());
    expect(canvas.dataset.chartReady).toBe('false');
    Object.assign(next.frame.contentWindow!, { widgetReady: (callback: () => void) => callback() });
    act(() => { next.frame.dispatchEvent(new Event('load')); });
    expect(next.resolution).toBe('1');
    expect(canvas.dataset.chartReady).toBe('true');
    expect(canvas.dataset.chartResolution).toBe('1');
    expect(next.css.get('--sl-chart-legend-text')).toBe(role('--sl-chart-legend-text'));
  });

  it('keeps the settled widget and frame for both changes of unit', async () => {
    const { requests } = mockCandleHistory();
    try {
      const { widget, view } = await mountChart();
      await vi.waitFor(() => expect(view.textContent).not.toContain('Loading chart'));
      act(() => { updateChartSettings({ mode: 'mcap' }); });
      expect(widget.symbols).toEqual([pool + '_MCAP']);
      act(() => { updateChartSettings({ mode: 'price' }); });
      expect(widget.symbols).toEqual([pool + '_MCAP', pool]);
      expect(RecordingWidget.last).toBe(widget);
      expect(view.querySelector('iframe')).toBe(widget.frame);
      expect(widget.resolution).toBe('5');
    } finally {
      requests.mockRestore();
    }
  });

  it('applies later interval choices immediately and records chart-originated changes', async () => {
    const { requests } = mockCandleHistory();
    try {
      const { widget, view } = await mountChart();
      await vi.waitFor(() => expect(view.textContent).not.toContain('Loading chart'));
      const canvas = widget.frame.parentElement!;
      act(() => { updateChartSettings({ interval: '60' }); });
      expect(widget.resolution).toBe('60');
      expect(canvas.dataset.chartResolution).toBe('60');
      act(() => widget.changeInterval('1'));
      expect(canvas.dataset.chartResolution).toBe('1');
      expect(canvas.dataset.chartWidgets).toBe('1');
    } finally {
      requests.mockRestore();
    }
  });
});

afterEach(() => {
  if (root) act(() => root!.unmount());
  root = undefined;
  host?.remove();
  host = undefined;
  delete (window as { TradingView?: unknown }).TradingView;
  setColorMode('dark');
  updateChartSettings(defaultChartSettings);
  RecordingWidget.paneHeight = LIBRARY_PANE_AT_DEFAULT_HEIGHT;
});
afterAll(async () => { server.close(); await closeBrowserSurface(); });

const role = (name: `--sl-${string}`) => {
  const value = surfaceColor(name);
  if (!value) throw new Error(`${name} does not resolve`);
  return value;
};
const channels = (color: unknown) => (String(color).match(/\d+(?:\.\d+)?/g) ?? []).slice(0, 3).map(Number);
const alphaOf = (color: unknown) => { const parts = String(color).match(/\d+(?:\.\d+)?/g) ?? []; return parts.length > 3 ? Number(parts[3]) : 1; };

describe('TvChart look', () => {
  it('requests and displays the selected interval when the opening read is still pending', async () => {
    const { intervals, requests } = mockCandleHistory({ holdOpening: true });
    try {
      const { widget, view } = await mountChart();
      await act(async () => { await vi.waitFor(() => expect(intervals).toContain('5m')); });
      await act(async () => { view.querySelector<HTMLButtonElement>('[aria-label="1 minute"]')!.click(); });
      await act(async () => { await vi.waitFor(() => expect(intervals).toContain('1m')); });
      await vi.waitFor(() => expect(view.textContent).not.toContain('Loading chart'));
      expect(view.querySelector('[data-chart-empty]')).toBeNull();
      const next = RecordingWidget.last!;
      expect(next).not.toBe(widget);
      act(() => next.fireReady());
      expect(next.frame.parentElement!.dataset.chartResolution).toBe('1');
      expect(view.querySelectorAll('[data-chart-canvas] iframe')).toHaveLength(1);
    } finally {
      requests.mockRestore();
    }
  });

  it('opens the new interval with bars while the previous opening read waits on a refusal', async () => {
    const { intervals, requests } = mockCandleHistory({ refuseOpening: true });
    const timers = vi.spyOn(globalThis, 'setTimeout');
    try {
      const { widget, view } = await mountChart();
      // Wait for the advised retry to re-arm the silence budget before switching.
      await act(async () => {
        await vi.waitFor(() => expect(timers.mock.calls.some(([, delay]) =>
          delay !== undefined && delay > 34_000 && delay <= 35_000
        )).toBe(true));
      });
      act(() => { updateChartSettings({ mode: 'mcap' }); });
      expect(RecordingWidget.last).toBe(widget);
      expect(intervals).toEqual(['5m']);
      expect(view.textContent).toContain('Loading chart');
      expect(view.textContent).not.toContain('Chart data is not available yet');
      await act(async () => { view.querySelector<HTMLButtonElement>('[aria-label="1 minute"]')!.click(); });
      const next = RecordingWidget.last!;
      expect(next).not.toBe(widget);
      act(() => next.fireReady());
      act(() => view.querySelector<HTMLButtonElement>('[aria-controls="canonical-chart-table"]')!.click());
      await vi.waitFor(() => expect(view.querySelector('#canonical-chart-table tbody tr')).not.toBeNull());
      expect(intervals).toContain('1m');
      expect(next.frame.parentElement!.dataset.chartResolution).toBe('1');
      expect(view.textContent).not.toContain('Loading chart');
      expect(view.textContent).not.toContain('Chart data is not available yet');
    } finally {
      timers.mockRestore();
      requests.mockRestore();
      marketRetryPace.clear();
    }
  });

  async function chartOpensWithoutAnyIndicator() {
    const { widget } = await mountChart();
    const options = widget.options;
    expect(options.enabled_features ?? []).not.toContain('create_volume_indicator_by_default');
    expect(options.enabled_features ?? []).not.toContain('create_volume_indicator_by_default_once');
    expect(options.disabled_features).toEqual(expect.arrayContaining(['create_volume_indicator_by_default', 'use_localstorage_for_settings', 'save_chart_properties_to_local_storage']));
    expect(options.overrides['paneProperties.legendProperties.showVolume']).toBe(false);
    expect(options.overrides['paneProperties.legendProperties.showSeriesOHLC']).toBe(true);
    expect(options.overrides['paneProperties.legendProperties.showBarChange']).toBe(true);
    // Nothing saved by an earlier visit: no saved layout, no study template is offered to load.
    expect(options.saved_data).toBeUndefined();
    expect(options.load_last_chart).not.toBe(true);
    expect(options.studies_overrides ?? {}).not.toHaveProperty('volume.volume.color.0');
    // The ready chart holds the price series alone.
    expect(widget.activeChart().getAllStudies()).toEqual([]);
  }
  it(chartOpensWithoutAnyIndicator.name, chartOpensWithoutAnyIndicator, 30_000);

  async function chartSurfacesFollowTheCard() {
    for (const scheme of ['dark', 'light'] as const) {
      setColorMode(scheme);
      const card = role('--sl-surface-1');
      expect(role('--sl-chart-surface'), scheme).toBe(card);
      const { widget, view } = await mountChart();
      const options = widget.options;
      expect(options.overrides['paneProperties.background'], scheme).toBe(card);
      expect(options.overrides['paneProperties.backgroundType']).toBe('solid');
      expect(options.overrides['scalesProperties.backgroundColor'], scheme).toBe(card);
      expect(options.toolbar_bg, scheme).toBe(card);
      expect(options.loading_screen?.backgroundColor, scheme).toBe(card);
      expect(options.custom_css_url).toBe('/chart-chrome.css');
      expect(existsSync(join(process.cwd(), 'public', options.custom_css_url!))).toBe(true);
      // The bar under the chart and the chart's own document paint the card surface.
      expect(widget.css.get('--tv-color-pane-background'), scheme).toBe(card);
      expect(widget.css.get('--tv-color-platform-background'), scheme).toBe(card);
      expect(widget.css.get('--sl-chart-surface'), scheme).toBe(card);
      // The chart's own rows around the canvas sit on the card surface too, not on the page.
      const section = view.querySelector<HTMLElement>('section[aria-label="Price chart"]')!;
      expect(section.className.split(/\s+/)).toContain('bg-surface-1');
      expect(section.className).not.toMatch(/\bbg-canvas\b/);
      expect(section.querySelector('[data-chart-toolbar]')!.className.split(/\s+/)).toContain('bg-surface-1');
      expect(section.querySelector('[data-chart-toolbar]')!.className).not.toMatch(/\bbg-canvas\b/);
      expect(view.querySelector('[role="status"].absolute')?.className ?? 'bg-surface-1').toContain('bg-surface-1');
      act(() => root!.unmount());
      root = undefined;
    }
    // Only the legend needs a literal before the host delivers its theme.
    const sheet = readFileSync(join(process.cwd(), 'public/chart-chrome.css'), 'utf8');
    const fallback = 'var(--sl-chart-legend-text, #a6a6b0)';
    expect(sheet).toContain(fallback);
    expect(sheet.replace(fallback, '')).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i);
  }
  it(chartSurfacesFollowTheCard.name, chartSurfacesFollowTheCard, 60_000);

  async function chartGridIsQuiet() {
    const { widget } = await mountChart();
    const overrides = widget.options.overrides;
    expect(alphaOf(overrides['paneProperties.vertGridProperties.color'])).toBe(0);
    expect(alphaOf(overrides['scalesProperties.lineColor'])).toBe(0);
    expect(alphaOf(overrides['paneProperties.separatorColor'])).toBe(0);
    const hairline = role('--sl-chart-hairline');
    expect(hairline).toBe(role('--sl-surface-3'));
    const horizontal = overrides['paneProperties.horzGridProperties.color'];
    expect(channels(horizontal)).toEqual(channels(hairline));
    expect(alphaOf(horizontal)).toBeGreaterThan(0);
    expect(alphaOf(horizontal)).toBeLessThan(1);
    expect(overrides['scalesProperties.textColor']).toBe(role('--sl-text-faint'));
    expect(overrides['scalesProperties.fontSize']).toBe(Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--sl-text-num-sm')));
    expect(String(widget.options.custom_font_family)).toMatch(/Manrope/);
    expect(widget.css.get('--sl-chart-legend-text')).toMatch(/^(?!.*var\().+$/);
    expect(widget.css.get('--sl-chart-legend-text')).toBe(role('--sl-text-muted'));
  }
  it(chartGridIsQuiet.name, chartGridIsQuiet, 30_000);

  async function candlesUseThePositiveAndNegativeRoleColours() {
    for (const scheme of ['dark', 'light'] as const) {
      setColorMode(scheme);
      const up = role('--sl-percent-up');
      const down = role('--sl-percent-down');
      expect(role('--sl-candle-up'), scheme).toBe(up);
      expect(role('--sl-candle-down'), scheme).toBe(down);
      const { widget } = await mountChart();
      const overrides = widget.options.overrides;
      expect(overrides['mainSeriesProperties.style']).toBe(1);
      for (const key of ['upColor', 'wickUpColor', 'borderUpColor']) expect(overrides[`mainSeriesProperties.candleStyle.${key}`], `${scheme} ${key}`).toBe(up);
      for (const key of ['downColor', 'wickDownColor', 'borderDownColor']) expect(overrides[`mainSeriesProperties.candleStyle.${key}`], `${scheme} ${key}`).toBe(down);
      expect(overrides['mainSeriesProperties.candleStyle.drawWick']).toBe(true);
      expect(overrides['mainSeriesProperties.candleStyle.drawBorder']).toBe(true);
      act(() => root!.unmount());
      root = undefined;
    }
  }
  it(candlesUseThePositiveAndNegativeRoleColours.name, candlesUseThePositiveAndNegativeRoleColours, 60_000);

  async function lastPriceAndCrosshairFollowTheTokens() {
    const { widget } = await mountChart();
    const overrides = widget.options.overrides;
    // The last-price line: thin, in the last candle's colour (the library's own dotted line and pill label).
    expect(overrides['mainSeriesProperties.showPriceLine']).toBe(true);
    expect(overrides['mainSeriesProperties.priceLineWidth']).toBe(1);
    expect(overrides['mainSeriesProperties.priceLineColor']).toBe('');
    // The crosshair: faint and dashed, its labels on the raised surface.
    expect(overrides['paneProperties.crossHairProperties.color']).toBe(role('--sl-text-faint'));
    expect(overrides['paneProperties.crossHairProperties.style']).toBe(2);
    expect(overrides['paneProperties.crossHairProperties.width']).toBe(1);
    const raised = role('--sl-floating-layer-background');
    expect(overrides['scalesProperties.crosshairLabelBgColorDark']).toBe(raised);
    expect(overrides['scalesProperties.crosshairLabelBgColorLight']).toBe(raised);
    // The bar under the chart: muted text, the chosen range in primary text, never the library's blue.
    expect(widget.css.get('--tv-color-toolbar-button-text')).toBe(role('--sl-text-muted'));
    expect(widget.css.get('--tv-color-toolbar-button-text-active')).toBe(role('--sl-text'));
    expect(widget.css.get('--tv-color-toolbar-button-text-active-hover')).toBe(role('--sl-text'));
    // A scheme change reads the tokens again.
    const darkSurface = widget.css.get('--tv-color-pane-background');
    await act(async () => { setColorMode('light'); await new Promise(resolve => setTimeout(resolve, 50)); });
    expect(widget.applied.length).toBeGreaterThan(0);
    const latest = widget.applied[widget.applied.length - 1];
    expect(latest['paneProperties.background']).toBe(role('--sl-surface-1'));
    expect(latest['mainSeriesProperties.candleStyle.upColor']).toBe(role('--sl-percent-up'));
    expect(widget.css.get('--tv-color-pane-background')).toBe(role('--sl-surface-1'));
    expect(widget.css.get('--tv-color-pane-background')).not.toBe(darkSurface);
  }
  it(lastPriceAndCrosshairFollowTheTokens.name, lastPriceAndCrosshairFollowTheTokens, 30_000);

  /**
   * The tree's browser test of the real library runs only against joined services, so the render
   * cannot run here: the pane margins handed to the library are checked against the library's
   * measured geometry instead. With auto scaling the highest candle's top sits the top margin below
   * the pane's top, and the last-price label (centred on a close no higher than that) at most half a
   * label above it; both must stay below the legend's last line. The margins do not depend on the
   * price or market-cap mode: the legend keeps the same lines in both.
   */
  async function candlesStayBelowTheLegend() {
    const effective = (widget: RecordingWidget, key: string) => {
      let value = widget.options.overrides[key];
      for (const applied of widget.applied) if (key in applied) value = applied[key];
      return Number(value);
    };
    for (const height of [CHART_DEFAULT_HEIGHT, CHART_MIN_HEIGHT, CHART_MAX_HEIGHT]) {
      updateChartSettings({ height });
      const pane = height - LIBRARY_CHROME_HEIGHT;
      for (const width of [1440, 390]) {
        const label = `${width} px wide, ${height} px tall`;
        RecordingWidget.paneHeight = pane;
        const { widget } = await mountChart({ width });
        // The first paint (before the chart is ready) and every later fit keep the room.
        for (const top of [Number(widget.options.overrides['paneProperties.topMargin']), effective(widget, 'paneProperties.topMargin')]) {
          expect(top, label).toBeGreaterThan(0);
          const highestCandleTop = (top / 100) * pane;
          expect(highestCandleTop, label).toBeGreaterThan(LEGEND_BOTTOM[width]);
          expect(highestCandleTop - LAST_PRICE_LABEL_HALF, label).toBeGreaterThan(LEGEND_BOTTOM[width]);
        }
        for (const bottom of [Number(widget.options.overrides['paneProperties.bottomMargin']), effective(widget, 'paneProperties.bottomMargin')])
          expect((bottom / 100) * pane, label).toBeGreaterThanOrEqual(BOTTOM_CLEARANCE);
        // Room for the legend, not a squashed series: the candles keep most of the pane.
        expect(effective(widget, 'paneProperties.topMargin') + effective(widget, 'paneProperties.bottomMargin'), label).toBeLessThanOrEqual(45);
        act(() => root!.unmount());
        root = undefined;
      }
    }
    RecordingWidget.paneHeight = LIBRARY_PANE_AT_DEFAULT_HEIGHT;
  }
  it(candlesStayBelowTheLegend.name, candlesStayBelowTheLegend, 60_000);

  async function chartHasNoLibraryBlue() {
    const LIBRARY_BLUE = /#2962ff|#1e53e5|rgba?\(\s*41,\s*98,\s*255|rgba?\(\s*30,\s*83,\s*229/i;
    for (const width of [1440, 390]) {
      for (const scheme of ['dark', 'light'] as const) {
        setColorMode(scheme);
        const { widget } = await mountChart({ width });
        const { datafeed: _feed, container: _container, ...options } = widget.options;
        const handed = JSON.stringify({ options, applied: widget.applied, css: [...widget.css] });
        expect(handed, `${width} ${scheme}`).not.toMatch(LIBRARY_BLUE);
        // The focus ring and the hover surface inside the chart's own document are the page's roles.
        expect(widget.css.get('--sl-chart-focus'), scheme).toBe(role('--sl-focus'));
        expect(widget.css.get('--sl-chart-bar-hover'), scheme).toBe(role('--sl-surface-hover'));
        expect(widget.css.get('--tv-color-toolbar-button-background-hover'), scheme).toBe(role('--sl-surface-hover'));
        expect(widget.css.get('--tv-color-toolbar-button-background-clicked'), scheme).toBe(role('--sl-surface-3'));
        // Every chart role the stylesheet reads reaches the chart's document.
        const sheet = readFileSync(join(process.cwd(), 'public/chart-chrome.css'), 'utf8');
        for (const name of new Set(sheet.match(/--sl-chart-[a-z-]+/g) ?? [])) expect(widget.css.has(name), `${name} ${scheme}`).toBe(true);
        act(() => root!.unmount());
        root = undefined;
      }
    }
    const sheet = readFileSync(join(process.cwd(), 'public/chart-chrome.css'), 'utf8');
    expect(sheet).not.toMatch(LIBRARY_BLUE);
    expect(sheet).not.toMatch(/\bblue\b/i);
    // The price scale's "A" and "L" buttons are hidden: the bar under the chart offers log and auto at every width.
    expect(sheet).toMatch(/\.price-axis__modeButtons[^{]*\{[^}]*display:\s*none\s*!important/);
    // Should the library show them anyway, every one of their colours is a chart role: the card
    // surface, the hairline, muted text, and the chosen one in primary text on the chosen-toggle surface.
    const buttons = /\[class\*='priceScaleModeButtons-'\][^{]*\{([^}]*)\}/.exec(sheet)?.[1] ?? '';
    const expected: Record<string, string> = {
      color: 'bar-text', background: 'surface', border: 'hairline',
      'background-hover': 'bar-hover', 'border-hover': 'hairline',
      'background-active': 'bar-chosen', 'border-active': 'hairline',
      'background-activated': 'bar-chosen', 'background-activated-hover': 'bar-chosen', 'text-activated': 'bar-text-active',
    };
    for (const [name, chartRole] of Object.entries(expected))
      expect(buttons, name).toMatch(new RegExp(`--priceScaleModeButtons-${name}:\\s*var\\(--sl-chart-${chartRole}\\b[^;]*!important`));
    // Keyboard focus anywhere in the chart's document (the bar's ranges, the scale buttons) rings in the site's colour.
    expect(sheet).toMatch(/outline-color:\s*var\(--sl-chart-focus\b[^;]*!important/);
    expect(role('--sl-chart-focus')).toBe(role('--sl-focus'));
    // The library's dialogs (the date picker behind "Go to") take the site's accent and dark text, not the library's brand colour.
    for (const name of ['brand', 'btn-brand-primary-default-bg', 'btn-brand-primary-hover-bg', 'btn-brand-primary-active-bg', 'link-primary-default'])
      expect(sheet, name).toMatch(new RegExp(`--themed-color-${name}:\\s*var\\(--sl-chart-accent\\b[^;]*!important`));
    expect(sheet).toMatch(/--themed-color-btn-brand-primary-default-content:\s*var\(--sl-chart-on-accent\b[^;]*!important/);
  }
  it(chartHasNoLibraryBlue.name, chartHasNoLibraryBlue, 60_000);

  async function sparseSeriesOpensAtAReadableWidth() {
    const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
    const readable = (widget: RecordingWidget) => {
      expect(widget.timeScale.barSpacing).toBeGreaterThanOrEqual(10);
      expect(widget.timeScale.barSpacing).toBeLessThanOrEqual(14);
      expect(widget.timeScale.rightOffset).toBeGreaterThanOrEqual(2);
      expect(widget.timeScale.rightOffset).toBeLessThanOrEqual(5);
    };
    // Six bars: a readable width, a right offset of a few bars, anchored at the right.
    const { widget } = await mountChart({ bars: 6 });
    await settle();
    readable(widget);
    // The person zooms out and scrolls back; the next live bar and the library's own reloads keep that.
    widget.timeScale.barSpacing = 4;
    widget.timeScale.rightOffset = 20;
    const sets = widget.timeScale.spacingSets + widget.timeScale.offsetSets;
    widget.bars = 7;
    act(() => widget.loadData());
    await settle();
    act(() => widget.loadData());
    await settle();
    expect(widget.timeScale.barSpacing).toBe(4);
    expect(widget.timeScale.rightOffset).toBe(20);
    expect(widget.timeScale.spacingSets + widget.timeScale.offsetSets).toBe(sets);
    // An interval change applies the rule again for the new series.
    widget.bars = 9;
    act(() => widget.changeInterval('15'));
    act(() => widget.loadData());
    await settle();
    readable(widget);
    act(() => root!.unmount());
    root = undefined;
    // 500 bars: the library's opening view, untouched.
    const long = (await mountChart({ bars: 500 })).widget;
    await settle();
    act(() => long.loadData());
    await settle();
    expect(long.timeScale.spacingSets + long.timeScale.offsetSets).toBe(0);
    expect(long.timeScale.barSpacing).toBe(6);
    expect(long.timeScale.rightOffset).toBe(10);
  }
  it(sparseSeriesOpensAtAReadableWidth.name, sparseSeriesOpensAtAReadableWidth, 30_000);

  /**
   * The library's floating navigation buttons (zoom in, zoom out, scroll, reset view) belong to its
   * "control_bar" feature; once the view differs from the library's default they float over the
   * price pane (always on a phone, on hover at desktop widths). They are switched off at every width,
   * and the chart stylesheet hides their container should the library show them anyway.
   */
  async function chartShowsNoFloatingNavigationButtons() {
    for (const width of [390, 1440]) {
      const { widget } = await mountChart({ width });
      expect(widget.options.disabled_features, String(width)).toContain('control_bar');
      expect(widget.options.enabled_features ?? [], String(width)).not.toContain('control_bar');
      // The bar under the chart keeps its time ranges: the way back to a default view.
      expect(widget.options.enabled_features, String(width)).toContain('timeframes_toolbar');
      act(() => root!.unmount());
      root = undefined;
    }
    const sheet = readFileSync(join(process.cwd(), 'public/chart-chrome.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    const hidden = (selector: string) => {
      for (const match of sheet.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        const selectors = match[1].split(',').map(part => part.trim());
        if (selectors.includes(selector) && /display:\s*none\s*!important/.test(match[2])) return true;
      }
      return false;
    };
    expect(hidden('.control-bar-wrapper')).toBe(true);
    expect(hidden('.control-bar')).toBe(true);
  }
  it(chartShowsNoFloatingNavigationButtons.name, chartShowsNoFloatingNavigationButtons, 30_000);

  /** The sparse-series rule keeps every assertion with the floating navigation buttons off. */
  async function sparseSeriesStillOpensAtAReadableWidth() {
    const { widget } = await mountChart({ bars: 6 });
    expect(widget.options.disabled_features).toContain('control_bar');
    act(() => root!.unmount());
    root = undefined;
    await sparseSeriesOpensAtAReadableWidth();
  }
  it(sparseSeriesStillOpensAtAReadableWidth.name, sparseSeriesStillOpensAtAReadableWidth, 30_000);
});

it('hands the frame a concrete legend colour even before the theme is available', () => {
  for (const legendText of [undefined, '', 'var(--sl-text-muted)']) {
    expect(chartCssProperties({ legendText })['--sl-chart-legend-text']).toBe('#a6a6b0');
  }
});
