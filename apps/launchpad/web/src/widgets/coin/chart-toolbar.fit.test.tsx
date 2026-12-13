// @vitest-environment jsdom
/**
 * The late-data status of the chart toolbar: it fits its row beside the retry button at every width,
 * and it says when the data is from whether the candles are shown or the history was refused as late.
 */
import React from 'react';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium, webkit, type Browser } from 'playwright';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ChartFreshness } from '@/widgets/trading/udf-datafeed';
import { dataAsOfTime } from '@/core/market/platform-metrics';
import { ChartToolbar, type ChartToolbarProps } from './chart-toolbar';

const SOURCE_TIME = '2026-10-12T15:00:00.000Z';
const HEIGHT = '48161711';
const REFUSED = 'Authoritative history is stale or quarantined';
const feed = (connectionStatus: ChartFreshness['connectionStatus'], overrides: Partial<ChartFreshness> = {}): ChartFreshness => ({
  sourceObservedAt: '2026-10-12T12:00:00.000Z', lastReceivedAt: Date.parse('2026-10-12T12:00:00.000Z'), lastSourceHeight: HEIGHT, connectionStatus, lagReason: null, ...overrides,
});
const noop = () => {};

function props(overrides: Partial<ChartToolbarProps> = {}): ChartToolbarProps {
  return { interval: '5', onIntervalChange: noop, mode: 'price', onModeChange: noop, mcapDisabledReason: null, markers: true, onMarkersChange: noop, markerActors: [], freshness: feed('live'), onRetry: noop, ...overrides };
}

function status(overrides: Partial<ChartToolbarProps>): HTMLElement {
  const view = document.createElement('div');
  view.innerHTML = renderToStaticMarkup(<ChartToolbar {...props(overrides)} />);
  return view.querySelector<HTMLElement>('[role="status"]')!;
}

/** The app's compiled styles for the classes in `markup`, plus the coin stylesheet the toolbar imports. */
async function toolbarStyles(markup: string): Promise<string> {
  const nodeEntry = createRequire(createRequire(import.meta.url).resolve('@tailwindcss/postcss')).resolve('@tailwindcss/node');
  const { compile } = (await import(pathToFileURL(nodeEntry).href)) as {
    compile(css: string, options: { base: string; onDependency(path: string): void }): Promise<{ build(candidates: string[]): string }>;
  };
  const appDirectory = join(process.cwd(), 'src/app');
  const compiler = await compile(readFileSync(join(appDirectory, 'globals.css'), 'utf8'), { base: appDirectory, onDependency() {} });
  const candidates = [...markup.matchAll(/class="([^"]+)"/g)].flatMap(match => match[1].replaceAll('&#x27;', "'").replaceAll('&amp;', '&').split(/\s+/));
  return compiler.build(candidates) + readFileSync(join(process.cwd(), 'src/widgets/coin/coin-market.css'), 'utf8');
}

let browser: Browser;
beforeAll(async () => { browser = await chromium.launch(); }, 60_000);
afterAll(async () => { await browser?.close(); });

async function measure(markup: string, viewport: number, column: number) {
  const css = await toolbarStyles(markup);
  const page = await browser.newPage({ viewport: { width: viewport, height: 800 } });
  try {
    await page.setContent(`<!doctype html><html><head><style>${css}</style></head><body><div style="width:${column}px">${markup}</div></body></html>`);
    await page.evaluate(() => document.fonts.ready);
    return await page.evaluate(() => {
      const box = (node: Element) => { const rect = node.getBoundingClientRect(); return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom, width: rect.width }; };
      const toolbar = document.querySelector('[data-chart-toolbar]') as HTMLElement;
      const status = toolbar.querySelector('[role="status"]') as HTMLElement;
      const label = status.querySelector('[data-freshness-label]') as HTMLElement | null;
      const retry = [...status.querySelectorAll('button')].find(button => button.textContent === 'Try again')!;
      const retryText = retry.querySelector('span') ?? retry;
      return {
        scrollWidth: toolbar.scrollWidth, clientWidth: toolbar.clientWidth, row: box(toolbar),
        label: label?.textContent ?? null, labelClipped: label ? label.scrollWidth > label.clientWidth : null,
        retry: box(retry), retryDisplay: getComputedStyle(retry).display, retryClipped: retryText.scrollWidth > retryText.clientWidth,
        retryInert: retry.hasAttribute('inert'), retryHidden: retry.getAttribute('aria-hidden'),
        controlsFit: [...toolbar.querySelectorAll('[role="radiogroup"]')].every(group =>
          box(group).left >= box(toolbar).left && box(group).right <= box(toolbar).right),
        controlsInside: (() => { const controls = toolbar.querySelector('[data-chart-controls]'); return controls !== null && controls.getBoundingClientRect().right <= toolbar.getBoundingClientRect().right + 0.5; })(),
      };
    });
  } finally {
    await page.close();
  }
}

const stale = { stale: true, staleSourceTime: SOURCE_TIME };
const states = [
  ['live', {}],
  ['paused', { freshness: feed('offline') }],
  ['stale', stale],
  ['retry', { freshness: feed('degraded') }],
  ['stale with retry', { ...stale, freshness: feed('offline') }],
  ['phone with MCap explanation', { ...stale, freshness: feed('offline'), mcapDisabledReason: 'Supply unavailable' }],
] as const;

it.each([['Chromium', chromium], ['WebKit', webkit]] as const)('keeps the status beside touch controls in %s', async (_, engine) => {
  const markup = states.map(([, overrides]) => renderToStaticMarkup(<ChartToolbar {...props(overrides)} />)).join('');
  const css = await toolbarStyles(markup);
  const instance = engine === chromium ? browser : await engine.launch();
  const page = await instance.newPage();
  try {
    // Allow for the market column's gutters.
    await page.setContent(`<!doctype html><style>${css}</style><main style="margin-inline:9px">${markup}</main>`);
    for (const width of [320, 360, 390, 430, 640]) {
      await page.setViewportSize({ width, height: 1000 });
      const measurements = await page.locator('[data-chart-toolbar]').evaluateAll(toolbars => toolbars.map(toolbar => {
        const row = toolbar.getBoundingClientRect();
        const buttons = [...toolbar.querySelectorAll('button, [role="img"][tabindex]')].filter(button => button.getBoundingClientRect().width);
        const label = toolbar.querySelector('[data-freshness-label]')!;
        const block = [...toolbar.querySelectorAll('[data-numeric]')].find(node => node.getBoundingClientRect().width > 0);
        const boxes = [...buttons, label.parentElement!, ...(block ? [block] : [])].map(node => node.getBoundingClientRect());
        const centers = boxes.map(box => Math.round(box.top + box.height / 2));
        return {
          height: row.height, rows: new Set(centers).size,
          count: buttons.length,
          touch: boxes.slice(0, buttons.length).every(box => box.height >= 44 && box.width >= 44),
          inside: boxes.every(box => box.left >= row.left && box.right <= row.right && box.top >= row.top && box.bottom <= row.bottom),
          overlap: boxes.some((a, i) => boxes.slice(i + 1).some(b =>
            a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom)),
          clipped: [label, ...buttons, ...toolbar.querySelectorAll('[role="status"] button span')].some(node => node.scrollWidth > node.clientWidth + 1 || node.scrollHeight > node.clientHeight + 1),
          statusBesideControls: centers.slice(0, 8).includes(centers[buttons.length]),
          block: Boolean(block),
        };
      }));
      for (const [index, seen] of measurements.entries()) {
        const [state, overrides] = states[index];
        const hasInfo = 'mcapDisabledReason' in overrides;
        if (hasInfo && width >= 640) continue;
        const where = `${engine.name()} ${width}px ${state}`;
        expect(seen.height, where).toBeLessThanOrEqual(100);
        expect(seen.rows, where).toBeLessThanOrEqual(width < 640 ? 2 : 1);
        expect(seen, where).toMatchObject({
          count: 8 + Number('freshness' in overrides) + Number(hasInfo),
          touch: true, inside: true, overlap: false, clipped: false, statusBesideControls: true, block: width >= 640,
        });
      }
    }
  } finally {
    await page.close();
    if (instance !== browser) await instance.close();
  }
}, 120_000);

// The chart column the market layout gives at each viewport (collapsed and expanded rail at 1440, the
// column measured with the row scrolling by 29 px), and a tight phone column.
const COLUMNS: ReadonlyArray<readonly [number, number]> = [[1440, 722], [1440, 600], [1440, 546], [1024, 614], [1024, 600], [768, 742], [768, 686], [390, 372], [320, 302]];

describe('chart toolbar late status fit', () => {
  it('fits a late status with its retry into the row at every width', async function staleStatusWithRetryFitsTheRow() {
    const markup = renderToStaticMarkup(<ChartToolbar {...props({ freshness: feed('offline', { lagReason: 'Updates interrupted' }), stale: true, staleSourceTime: SOURCE_TIME })} />);
    for (const [viewport, column] of COLUMNS) {
      const seen = await measure(markup, viewport, column);
      const where = `${viewport} px, column ${column} px`;
      expect(seen.scrollWidth, where).toBe(seen.clientWidth);
      expect(seen.label, where).toBe(`Data as of ${dataAsOfTime(SOURCE_TIME)}`);
      expect(seen.labelClipped, where).toBe(false);
      expect(seen.retryDisplay, where).not.toBe('none');
      expect(seen.retryClipped, where).toBe(false);
      expect(seen.retry.left, where).toBeGreaterThanOrEqual(seen.row.left - 0.5);
      expect(seen.retry.right, where).toBeLessThanOrEqual(seen.row.right + 0.5);
      expect(seen.retry.top, where).toBeGreaterThanOrEqual(seen.row.top - 0.5);
      expect(seen.retry.bottom, where).toBeLessThanOrEqual(seen.row.bottom + 0.5);
      expect(seen.controlsInside, where).toBe(true);
      if (viewport === 390) expect(seen.controlsFit, where).toBe(true);
    }
  }, 120_000);

  it('gives a retry that is not offered no room in the row', async function retryButtonTakesNoRoomWhenNotOffered() {
    // A connected stream over a late source and a coin waiting for its first trade have nothing to retry.
    for (const overrides of [{ stale: true, staleSourceTime: SOURCE_TIME }, { noTrades: true, freshness: feed('connecting') }, {}] as const) {
      const markup = renderToStaticMarkup(<ChartToolbar {...props(overrides)} />);
      for (const [viewport, column] of [[1440, 600], [390, 372]] as const) {
        const seen = await measure(markup, viewport, column);
        expect(seen.retryDisplay).toBe('none');
        expect(seen.retry.width).toBe(0);
        expect(seen.retryInert).toBe(true);
        expect(seen.retryHidden).toBe('true');
      }
    }
  }, 120_000);

  it('reads a refused late history as of the pool source time', function refusedLateHistoryStillSaysDataAsOf() {
    // The candle history was refused as late: no candles, the feed waits for trades, the pool's late source time is known.
    const cases: ReadonlyArray<[ChartFreshness, boolean]> = [
      [feed('degraded', { lagReason: REFUSED, lastSourceHeight: null }), true],
      [feed('connecting', { lastSourceHeight: null }), true],
      [feed('offline', { lagReason: REFUSED }), true],
      [feed('live', { lastSourceHeight: null }), false],
    ];
    for (const [freshness, retry] of cases) {
      for (const waiting of [{ noTrades: true, waitingForFirstTrade: true }, { noTrades: true, waitingForFirstTrade: false }]) {
        const node = status({ freshness, stale: true, staleSourceTime: SOURCE_TIME, ...waiting });
        const label = node.querySelector('[data-freshness-label]');
        expect(label?.textContent, freshness.connectionStatus).toBe(`Data as of ${dataAsOfTime(SOURCE_TIME)}`);
        expect(label?.querySelector('time')?.getAttribute('dateTime')).toBe(SOURCE_TIME);
        expect(node.textContent).not.toContain('Waiting for trades');
        expect(node.textContent).not.toMatch(/\bLive\b/);
        expect(node.innerHTML).not.toMatch(/text-success|bg-success/);
        // The retry follows the connection.
        const button = node.querySelector('button')!;
        expect(button.hasAttribute('inert'), freshness.connectionStatus).toBe(!retry);
      }
    }
  });

  it('keeps waiting for trades for a coin without trades on a current source', function aCoinWithoutTradesOnACurrentSourceSaysWaitingForTrades() {
    for (const overrides of [
      { waitingForFirstTrade: true },
      { waitingForFirstTrade: true, stale: false, staleSourceTime: SOURCE_TIME },
      { noTrades: true, freshness: feed('connecting', { lastSourceHeight: null }) },
      { noTrades: true, freshness: feed('snapshotting', { lastSourceHeight: null }), stale: false, staleSourceTime: SOURCE_TIME },
    ] satisfies Partial<ChartToolbarProps>[]) {
      const node = status(overrides);
      expect(node.firstElementChild?.textContent).toBe('Waiting for trades');
      expect(node.querySelector('time')).toBeNull();
      expect(node.textContent).not.toContain('Data as of');
      expect(node.querySelector('button')?.hasAttribute('inert')).toBe(true);
    }
  });
});
