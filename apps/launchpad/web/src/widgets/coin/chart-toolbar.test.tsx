import { applyBrowserSurface } from '@/core/app-foundation/browser-surface.test-support';
import { assertControlEdges } from '@/core/app-foundation/control-edges.test-support';
// @vitest-environment jsdom
import React, { act } from 'react';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { createRoot, type Root } from 'react-dom/client';
import type { ChartFreshness } from '@/widgets/trading/udf-datafeed';
import { ChartToolbar, freshnessLabel, type ChartToolbarProps } from './chart-toolbar';
import { ChartSplit } from './chart-split';
import { CHART_DEFAULT_HEIGHT, CHART_MAX_HEIGHT, CHART_MIN_HEIGHT } from './use-chart-settings';
import { dataAsOfTime } from '@/core/market/platform-metrics';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';

const closeBrowserSurface = applyBrowserSurface();
afterAll(closeBrowserSurface);

beforeAll(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });

const BORDER = /\b(border(?!-0\b|-none\b)(-[a-z0-9/\[\]-]+)?|divide-[a-z]|ring-(?!offset)[a-z0-9]|outline-(?!none|focus|2|offset)[a-z]+)\b/;
// A fixed, long past candle source time: the age of the last trade does not make a connected chart less live.
const live: ChartFreshness = { sourceObservedAt: '2026-10-12T12:00:00.000Z', lastReceivedAt: Date.parse('2026-10-12T12:00:00.000Z'), lastSourceHeight: '4242', connectionStatus: 'live', lagReason: null };
const noop = () => {};

function props(overrides: Partial<ChartToolbarProps> = {}): ChartToolbarProps {
  return { interval: '5', onIntervalChange: noop, mode: 'price', onModeChange: noop, mcapDisabledReason: null, markers: true, onMarkersChange: noop, markerActors: [], freshness: live, onRetry: noop, ...overrides };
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

function mount(node: React.ReactElement): { root: Root; container: HTMLDivElement } {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => root.render(node));
  return { root, container };
}
function unmount(root: Root, container: HTMLDivElement) { act(() => root.unmount()); container.remove(); }

function expectRetryVisibility(status: Element, visible: boolean) {
  const retry = status.querySelector('button');
  expect(retry?.textContent).toBe('Try again');
  expect(retry?.classList.contains('invisible')).toBe(!visible);
  // Not offered, the retry takes no room in the row.
  expect(retry?.classList.contains('hidden')).toBe(!visible);
  expect(retry?.hasAttribute('inert')).toBe(!visible);
  expect(retry?.getAttribute('aria-hidden')).toBe(String(!visible));
}

function chart_retry_keeps_its_element_when_updates_resume() {
  const { root, container } = mount(<ChartToolbar {...props({ freshness: { ...live, connectionStatus: 'degraded' } })} />);
  try {
    const status = container.querySelector('[role="status"]')!;
    const retry = status.querySelector('button');
    expectRetryVisibility(status, true);
    act(() => root.render(<ChartToolbar {...props()} />));
    expect(status.querySelector('button')).toBe(retry);
    expectRetryVisibility(status, false);
    act(() => root.render(<ChartToolbar {...props({ freshness: { ...live, connectionStatus: 'offline' } })} />));
    expect(status.querySelector('button')).toBe(retry);
    expectRetryVisibility(status, true);
  } finally {
    unmount(root, container);
  }
}

describe('ChartToolbar', () => {
  it(chart_retry_keeps_its_element_when_updates_resume);
  it('shows inline intervals and valuation with secondary controls in one menu', () => {
    const html = renderToStaticMarkup(<ChartToolbar {...props()} />);
    const group = html.match(/aria-label="Candle interval".*?<\/div>/s)?.[0] ?? '';
    for (const label of ['1m', '5m', '1h', '4h', 'D']) expect(group).toContain(`>${label}<`);
    expect(group).not.toContain('>15m<');
    expect(html).toContain('aria-label="Chart options"');
    expect(html).toContain('>Price<');
    expect(html).toContain('>MCap<');
    expect(html).not.toContain('role="switch"');
    expect(html).not.toContain('>USDL<');
    expect(html).not.toMatch(/\bSOL\b/);
    expect(html).toContain('Live');
    expect(html).toContain('Last update at block 4242');
    expect(assertControlEdges(html)).not.toMatch(BORDER);
  });

  it('promotes a caret interval into the group while it is active', () => {
    const html = renderToStaticMarkup(<ChartToolbar {...props({ interval: '1W' })} />);
    const group = html.match(/aria-label="Candle interval".*?<\/div>/s)?.[0] ?? '';
    expect(group).toContain('>1W<');
    expect(group).toMatch(/aria-checked="true"[^>]*>(<[^>]+>)*1W</);
  });

  it('disables MCap with the real reason when supply is unverified', () => {
    const reason = 'Token supply is partial; market cap needs a verified supply';
    const html = renderToStaticMarkup(<ChartToolbar {...props({ mcapDisabledReason: reason })} />);
    expect(html).toMatch(/<button[^>]*disabled[^>]*>(<[^>]+>)*MCap</);
    expect(html).toContain(`Market cap not available yet: ${reason}`);
  });

  it('lists marker actors as an avatar stack only while markers are on', () => {
    const actors = [{ wallet: '0x1234567890abcdef1234567890abcdef12345678', name: 'Ada', avatarUrl: null }, { wallet: '0xabcdefabcdefabcdefabcdefabcdefabcdefabcd', name: '0xabcd...abcd', avatarUrl: null }];
    expect(renderToStaticMarkup(<ChartToolbar {...props({ markerActors: actors })} />)).toContain('2 traders marked on the chart');
    expect(renderToStaticMarkup(<ChartToolbar {...props({ markerActors: actors, markers: false })} />)).not.toContain('traders marked');
  });

  it('offers a retry beside failed updates and routes interval, value and marker choices', () => {
    const calls: string[] = [];
    const { root, container } = mount(<ChartToolbar {...props({ freshness: { ...live, connectionStatus: 'degraded', lagReason: 'No source observation within 1000 ms' }, onRetry: () => calls.push('retry'), onIntervalChange: value => calls.push(`interval:${value}`), onModeChange: value => calls.push(`mode:${value}`), onMarkersChange: value => calls.push(`markers:${value}`) })} />);
    const buttons = Array.from(container.querySelectorAll('button'));
    expectRetryVisibility(container.querySelector('[role="status"]')!, true);
    act(() => { buttons.find(button => button.textContent === 'Try again')?.click(); });
    act(() => { buttons.find(button => button.textContent === '4h')?.click(); });
    act(() => { buttons.find(button => button.textContent === 'MCap')?.click(); });
    act(() => { container.querySelector<HTMLButtonElement>('[aria-label="Chart options"]')?.click(); });
    act(() => { Array.from(document.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]')).find(button => button.textContent?.includes('Hide trade markers'))?.click(); });
    expect(calls).toEqual(['retry', 'interval:240', 'mode:mcap', 'markers:false']);
    expect(container.textContent).toContain('May be out of date');
    unmount(root, container);
  });

  async function chartOptionsExposeIntervalsMarkersAndCurrency() {
    const calls: string[] = [];
    const { root, container } = mount(<ChartToolbar {...props({ onIntervalChange: value => calls.push(value) })} />);
    const trigger = container.querySelector<HTMLButtonElement>('[aria-label="Chart options"]')!;
    act(() => trigger.click());
    const menu = document.querySelector<HTMLElement>('[role="menu"][aria-label="Chart options"]')!;
    expect(menu).not.toBeNull();
    expect(menu.textContent).toContain('More intervals');
    expect(menu.textContent).toContain('Trade markers');
    expect(menu.textContent).toContain('Currency');
    expect(menu.querySelector('[role="menuitemradio"][aria-checked="true"]')?.textContent).toContain('Hide trade markers');
    expect(menu.textContent).toContain('USDL');
    act(() => Array.from(menu.querySelectorAll<HTMLButtonElement>('button')).find(button => button.textContent?.includes('15m'))!.click());
    expect(calls).toEqual(['15']);
    expect(document.querySelector('[role="menu"][aria-label="Chart options"]')).toBeNull();
    act(() => trigger.click());
    act(() => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(trigger);
    unmount(root, container);
  }
  it(chartOptionsExposeIntervalsMarkersAndCurrency, chartOptionsExposeIntervalsMarkersAndCurrency);

  it('labels every stream state honestly', () => {
    expect(freshnessLabel('live')).toBe('Live');
    expect(freshnessLabel('offline')).toBe('Updates paused');
    expect(freshnessLabel('replaying')).toBe('Syncing...');
    expect(freshnessLabel('resync_required')).toBe('May be out of date');
  });

  it.each([
    ['connecting', 'Syncing...'],
    ['snapshotting', 'Syncing...'],
    ['replaying', 'Syncing...'],
    ['live', 'Live'],
    ['degraded', 'May be out of date'],
    ['offline', 'Updates paused'],
    ['resync_required', 'May be out of date'],
    ['closed', 'Chart closed'],
  ] as const)('shows the last update block only when known while %s', function lastUpdateBlockRequiresHeight(connectionStatus, label) {
    for (const lastSourceHeight of ['4242', '0', null]) {
      const view = document.createElement('div');
      view.innerHTML = renderToStaticMarkup(<ChartToolbar {...props({ freshness: { ...live, connectionStatus, lastSourceHeight } })} />);
      const status = view.querySelector('[role="status"]')!;
      expect(status.textContent).toContain(label);
      const numeric = status.querySelector('[data-numeric]');
      if (lastSourceHeight === null) {
        expect(numeric).toBeNull();
        expect(status.textContent).not.toContain('Last update at block');
        expect(status.textContent).not.toContain('—');
      } else {
        expect(numeric?.textContent).toBe(`Last update at block ${lastSourceHeight}`);
        expect(numeric?.className).toBe('hidden min-w-0 truncate tabular-nums xl:inline');
      }
    }
  });

  it.each(['connecting', 'snapshotting', 'replaying'] as const)('waits for trades with a neutral mark while %s', function waitsForTrades(connectionStatus) {
    const html = renderToStaticMarkup(<ChartToolbar {...props({ noTrades: true, freshness: { ...live, connectionStatus, lastSourceHeight: null } })} />);
    const view = document.createElement('div');
    view.innerHTML = html;
    const status = view.querySelector('[role="status"]')!;
    expect(status.firstElementChild?.textContent).toBe('Waiting for trades');
    expect(status.querySelector('[aria-hidden="true"]')?.className).toContain('bg-text-faint');
    expect(status.querySelector('[data-numeric]')).toBeNull();
    expectRetryVisibility(status, false);
    expect(status.textContent).not.toMatch(/Last update at block|—/);
    expect(freshnessLabel(connectionStatus)).toBe('Syncing...');
  });

  it('keeps a known source block while waiting for trades', function waitingForTradesKeepsSourceHeight() {
    const html = renderToStaticMarkup(<ChartToolbar {...props({ noTrades: true, freshness: { ...live, connectionStatus: 'snapshotting' } })} />);
    expect(html).toContain('Waiting for trades');
    expect(html).toContain('Last update at block 4242');
    const view = document.createElement('div');
    view.innerHTML = html;
    expectRetryVisibility(view.querySelector('[role="status"]')!, false);
  });

  it.each([
    ['offline', 'Updates paused', 'bg-danger', true],
    ['live', 'Live', 'bg-success', false],
    ['degraded', 'May be out of date', 'bg-text-faint', true],
    ['resync_required', 'May be out of date', 'bg-text-faint', true],
    ['closed', 'Chart closed', 'bg-text-faint', false],
  ] as const)('keeps the %s status for a coin without trades', function noTradesKeepsOtherFeedStatuses(connectionStatus, label, mark, retry) {
    const view = document.createElement('div');
    view.innerHTML = renderToStaticMarkup(<ChartToolbar {...props({ noTrades: true, freshness: { ...live, connectionStatus, lastSourceHeight: null, lagReason: retry ? 'Updates interrupted' : null } })} />);
    const status = view.querySelector('[role="status"]')!;
    expect(status.textContent).toContain(label);
    expect(status.textContent).not.toContain('Waiting for trades');
    expect(status.querySelector('[aria-hidden="true"]')?.className).toContain(mark);
    expect(status.querySelector('[data-numeric]')).toBeNull();
    expect(status.textContent).not.toMatch(/Last update at block|—/);
    expectRetryVisibility(status, retry);
  });

  it.each([false, undefined])('keeps connecting status when noTrades is %s', function connectingKeepsFeedStatus(noTrades) {
    const html = renderToStaticMarkup(<ChartToolbar {...props({ noTrades, freshness: { ...live, connectionStatus: 'connecting', lastSourceHeight: null } })} />);
    expect(html).toContain('Syncing...');
    expect(html).toContain('bg-text-faint');
    expect(html).not.toMatch(/data-numeric|Last update at block|—/);
    const view = document.createElement('div');
    view.innerHTML = html;
    expectRetryVisibility(view.querySelector('[role="status"]')!, true);
    expect(html).not.toContain('Waiting for trades');
  });

  it('reads a stale pool as of its source time and keeps the ellipsis, the title and the short form', function staleStatusReadsAsOfAndKeepsTheShortBlockBelowXl() {
    const sourceTime = '2026-10-12T15:00:00.000Z';
    for (const connectionStatus of ['live', 'offline'] as const) {
      const view = document.createElement('div');
      view.innerHTML = renderToStaticMarkup(<ChartToolbar {...props({ freshness: { ...live, connectionStatus }, stale: true, staleSourceTime: sourceTime })} />);
      const status = view.querySelector<HTMLElement>('[role="status"]')!;
      // Not live on stale data: the label reads as of the pool's source time.
      const label = status.querySelector('[data-freshness-label]')!;
      expect(label.textContent).toBe(`Data as of ${dataAsOfTime(sourceTime)}`);
      expect(label.querySelector('time')?.getAttribute('dateTime')).toBe(sourceTime);
      expect(status.textContent).not.toMatch(/\bLive\b/);
      expect(status.innerHTML).not.toMatch(/text-success|bg-success/);
      expectRetryVisibility(status, connectionStatus === 'offline');
      // The status still shrinks: the block line ends in an ellipsis, its full text in the title, a shorter form below xl.
      expect(status.className.split(' ')).toEqual(expect.arrayContaining(['min-w-0', 'shrink!']));
      expect(status.firstElementChild?.className.split(' ')).toContain('shrink-0');
      const blocks = [...status.querySelectorAll<HTMLElement>('[data-numeric]')].map(node => ({ text: node.textContent, title: node.getAttribute('title'), className: node.className }));
      expect(blocks).toEqual([
        { text: 'Last update at block 4242', title: 'Last update at block 4242', className: 'hidden min-w-0 truncate tabular-nums xl:inline' },
        { text: 'Block 4242', title: 'Last update at block 4242', className: 'hidden min-w-0 truncate tabular-nums sm:inline xl:hidden' },
      ]);
    }
    // The same source time on current data: the chart stays live with both block forms.
    const current = renderToStaticMarkup(<ChartToolbar {...props({ stale: false, staleSourceTime: sourceTime })} />);
    expect(current).toContain('Live');
    expect(current).not.toContain('Data as of');
    expect(current).toContain('>Block 4242<');
  });

  it('fits a stale status into a tight column with the block line cut by an ellipsis', async function staleStatusTruncatesInATightColumn() {
    const sourceTime = '2026-10-12T15:00:00.000Z';
    const markup = renderToStaticMarkup(<ChartToolbar {...props({ freshness: { ...live, lastSourceHeight: '48161711' }, stale: true, staleSourceTime: sourceTime })} />);
    const css = await toolbarStyles(markup);
    const browser = await chromium.launch();
    try {
      for (const [viewport, column, text] of [[1440, 1100, 'Last update at block 48161711'], [1440, 640, 'Last update at block 48161711'], [1024, 640, 'Block 48161711']] as const) {
        const page = await browser.newPage({ viewport: { width: viewport, height: 600 } });
        await page.setContent(`<!doctype html><html><head><style>${css}</style></head><body><div style="width:${column}px">${markup}</div></body></html>`);
        const seen = await page.evaluate(() => {
          const toolbar = document.querySelector('[data-chart-toolbar]') as HTMLElement;
          const status = toolbar.querySelector('[role="status"]') as HTMLElement;
          const label = status.querySelector('[data-freshness-label]') as HTMLElement;
          const shown = [...status.querySelectorAll<HTMLElement>('[data-numeric]')].filter(node => getComputedStyle(node).display !== 'none');
          return {
            label: label.textContent, labelClipped: label.scrollWidth > label.clientWidth,
            shown: shown.map(node => ({ text: node.textContent, title: node.getAttribute('title'), overflow: getComputedStyle(node).textOverflow })),
            toolbarScrolls: toolbar.scrollWidth > toolbar.clientWidth + 1,
            statusInside: status.getBoundingClientRect().right <= toolbar.getBoundingClientRect().right + 0.5,
          };
        });
        await page.close();
        expect(seen.label).toBe(`Data as of ${dataAsOfTime(sourceTime)}`);
        expect(seen.labelClipped).toBe(false);
        expect(seen.shown).toEqual([{ text, title: 'Last update at block 48161711', overflow: 'ellipsis' }]);
        expect(seen.toolbarScrolls).toBe(false);
        expect(seen.statusInside).toBe(true);
      }
    } finally {
      await browser.close();
    }
  }, 60_000);
});

describe('ChartSplit', () => {
  it('renders the body at the clamped height with a keyboard-resizable separator and no border utilities', () => {
    const heights: number[] = [];
    const { root, container } = mount(<ChartSplit height={CHART_MAX_HEIGHT + 500} onHeightChange={value => heights.push(value)}><span>chart</span></ChartSplit>);
    const body = container.querySelector<HTMLDivElement>('div[style]');
    expect(body?.style.height).toBe(`${CHART_MAX_HEIGHT}px`);
    const handle = container.querySelector<HTMLDivElement>('[role="separator"]');
    expect(handle?.getAttribute('aria-valuemin')).toBe(String(CHART_MIN_HEIGHT));
    expect(handle?.getAttribute('aria-valuemax')).toBe(String(CHART_MAX_HEIGHT));
    act(() => { handle?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); });
    expect(heights).toEqual([CHART_DEFAULT_HEIGHT]);
    expect(assertControlEdges(container.innerHTML)).not.toMatch(BORDER);
    unmount(root, container);
  });
});
