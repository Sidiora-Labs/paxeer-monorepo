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
const { SdkClient } = await import('@kindle/sdk');
const AppProviders = (await import('@/ui/providers/app-providers')).default;
const { MarketClientProvider } = await import('@/page-modules/token/market-session-context');
const { surfaceColor } = await import('@/core/app-foundation/surface-color');
const { setColorMode } = await import('@/core/app-foundation/color-mode');
const { default: TvChart } = await import('./tv-chart');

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

/** A stand-in for the library: it records what the chart hands over and reports the studies it was asked to create. */
class RecordingWidget {
  static last: RecordingWidget | null = null;
  readonly options: Options;
  readonly css = new Map<string, string>();
  readonly applied: Record<string, unknown>[] = [];
  readonly studies: string[] = [];
  private ready: (() => void)[] = [];
  constructor(options: Options) {
    this.options = options;
    if (options.enabled_features?.includes('create_volume_indicator_by_default')) this.studies.push('Volume');
    RecordingWidget.last = this;
  }
  onChartReady(callback: () => void) { this.ready.push(callback); }
  fireReady() { for (const callback of this.ready.splice(0)) callback(); }
  setCSSCustomProperty(name: string, value: string) { this.css.set(name, value); }
  changeTheme() { return Promise.resolve(); }
  applyOverrides(overrides: Record<string, unknown>) { this.applied.push(overrides); }
  applyStudiesOverrides() {}
  remove() {}
  activeChart() {
    const studies = this.studies;
    const subscription = { subscribe() {}, unsubscribe() {} };
    return {
      getAllStudies: () => studies.map((name, index) => ({ id: String(index), name })),
      createStudy: (name: string) => { studies.push(name); return Promise.resolve(String(studies.length)); },
      dataReady: () => true,
      onIntervalChanged: () => subscription,
      resolution: () => '5',
      setResolution: () => Promise.resolve(),
      refreshMarks() {},
      clearMarks() {},
      getVisibleRange: () => ({ from: 0, to: 0 }),
      setVisibleRange: () => Promise.resolve(),
    };
  }
}

let root: Root | undefined;
let host: HTMLDivElement | undefined;

async function mountChart() {
  (window as { TradingView?: unknown }).TradingView = { widget: RecordingWidget };
  RecordingWidget.last = null;
  const client = new SdkClient({ apiOrigin: origin, identityOrigin: origin, mediaOrigin: origin, streamOrigin: stream, approvedStreamOrigins: [stream], production: false });
  host = document.createElement('div');
  host.className = 'bg-surface-1';
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => { root!.render(<AppProviders><MarketClientProvider client={client}><TvChart poolAddress={pool} /></MarketClientProvider></AppProviders>); });
  for (let spent = 0; !RecordingWidget.last; spent += 25) {
    if (spent > 5_000) throw new Error('The chart did not create its widget');
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 25)); });
  }
  const widget = RecordingWidget.last as RecordingWidget;
  act(() => widget.fireReady());
  return { widget, view: host };
}

afterEach(() => {
  if (root) act(() => root!.unmount());
  root = undefined;
  host?.remove();
  host = undefined;
  delete (window as { TradingView?: unknown }).TradingView;
  setColorMode('dark');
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
    // The chart stylesheet adds no colour of its own: every colour is a custom property.
    const sheet = readFileSync(join(process.cwd(), 'public/chart-chrome.css'), 'utf8');
    expect(sheet).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i);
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
});
