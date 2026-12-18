import React, { act, useState } from 'react';
import { createRequire } from 'node:module';
import type { Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';

// Node environment with a real jsdom window installed (same approach as explore-chrome.test.tsx).
interface BrowserDom {
  window: Window & typeof globalThis;
}
type JsdomModule = {
  JSDOM: new (html: string, options: { url: string; pretendToBeVisual: boolean }) => BrowserDom;
};
const { JSDOM } = createRequire(import.meta.url)('jsdom') as JsdomModule;
const dom = new JSDOM('<!DOCTYPE html><html><body></body></html>', {
  url: 'http://localhost:3000/explore',
  pretendToBeVisual: true,
});
const browserGlobals = globalThis as unknown as Record<string, unknown>;
for (const key of Object.getOwnPropertyNames(dom.window)) {
  if (key in globalThis || key.startsWith('_')) continue;
  const value = (dom.window as unknown as Record<string, unknown>)[key];
  browserGlobals[key] =
    typeof value === 'function' && !/^[A-Z]/.test(key) ? value.bind(dom.window) : value;
}
browserGlobals.window = dom.window;
browserGlobals.document = dom.window.document;
browserGlobals.IS_REACT_ACT_ENVIRONMENT = true;

const { createRoot } = await import('react-dom/client');
const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query');
const { ExploreTable } = await import('./explore-table');
const { ExploreRow } = await import('./explore-row');
const { FilterPanel } = await import('./filter-panel');
const { defaultSettings } = await import('./column-settings');
const { emptyFilters } = await import('./sort');
const { buildExploreRow } = await import('./use-explore-rows');
const { SearchCoinRow } = await import('@/page-modules/search/search-coin-row');
const { TrendingRow } = await import('@/widgets/home/trending-row');
const { toTrendingRow } = await import('@/widgets/home/trending-widget');
type Filters = import('./sort').ExploreFilters;

let mounted: { root: Root; container: HTMLElement } | null = null;
afterEach(() => {
  if (mounted) {
    const { root, container } = mounted;
    act(() => root.unmount());
    container.remove();
    mounted = null;
  }
});

function mount(node: React.ReactNode): HTMLElement {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => root.render(node));
  mounted = { root, container };
  return container;
}

/** jsdom has no layout: the table scroller reports a phone-width viewport over a wider table. */
function fakeScrollerGeometry(scrollWidth: number, clientWidth: number) {
  const proto = window.HTMLElement.prototype;
  const saved = {
    scrollWidth: Object.getOwnPropertyDescriptor(proto, 'scrollWidth'),
    clientWidth: Object.getOwnPropertyDescriptor(proto, 'clientWidth'),
  };
  const scroller = (element: HTMLElement) => element.getAttribute('aria-label') === 'Coin rankings table';
  Object.defineProperty(proto, 'scrollWidth', { configurable: true, get(this: HTMLElement) { return scroller(this) ? scrollWidth : 0; } });
  Object.defineProperty(proto, 'clientWidth', { configurable: true, get(this: HTMLElement) { return scroller(this) ? clientWidth : 0; } });
  return () => {
    if (saved.scrollWidth) Object.defineProperty(proto, 'scrollWidth', saved.scrollWidth);
    if (saved.clientWidth) Object.defineProperty(proto, 'clientWidth', saved.clientWidth);
  };
}

const pool = '0xabcdefabcdefabcdefabcdefabcdefabcdefabcd';
const token = '0x1234567890abcdef1234567890abcdef12345678';

function sampleRow() {
  const base = buildExploreRow({ poolAddress: pool, rank: 1, listing: { poolAddress: pool, tokenAddress: token, creator: pool, createdAtMs: null }, stats: null, metadata: null, now: 1000 });
  const change = (value: number) => ({ value, reason: null });
  return {
    ...base,
    mcap: 10_000,
    mcapRaw: '10000000000',
    change1h: 1.234,
    change6h: -0.5,
    change24h: 2.345,
    changes: { ...base.changes, '5m': change(0), '1h': change(1.234), '6h': change(-0.5), '24h': change(2.345) },
  };
}

/** Decimal places of every signed percentage a reader sees in the markup. */
function percentDecimals(html: string): number[] {
  const text = html.replace(/<[^>]*>/g, ' ');
  return Array.from(text.matchAll(/[+\u2212-]\d+(?:\.(\d+))?%/g), match => (match[1] ?? '').length);
}

function tableProps(scrollerRows: [] = []) {
  return {
    rows: scrollerRows,
    sort: null,
    onSort: () => {},
    columns: defaultSettings.columns,
    density: 'default' as const,
    isStarred: () => false,
    onToggleStar: () => {},
    loading: false,
    hasMore: false,
    loadingMore: false,
    moreError: false,
    onLoadMore: () => {},
    empty: <p>No coins</p>,
    disclosure: null,
    caption: 'Coins',
  };
}

async function r016PhoneTableCuesColumnsPastTheRightEdge() {
  const restore = fakeScrollerGeometry(1600, 390);
  try {
    const container = mount(<ExploreTable {...tableProps()} />);
    const scroller = container.querySelector<HTMLElement>('[aria-label="Coin rankings table"]')!;
    act(() => { window.dispatchEvent(new window.Event('resize')); });
    const cue = () => container.querySelector<HTMLElement>('[data-scroll-cue]');
    // More columns sit past the right edge: a visible cue says so.
    expect(cue()).not.toBeNull();
    expect(cue()!.hidden).toBe(false);
    expect(cue()!.querySelector('svg')).not.toBeNull();
    // Scrolled to the last column: nothing more to the right, the cue goes.
    scroller.scrollLeft = 1210;
    act(() => { scroller.dispatchEvent(new window.Event('scroll')); });
    expect(cue() === null || cue()!.hidden).toBe(true);
  } finally {
    restore();
  }
}

function setInput(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!;
  act(() => {
    setter.call(input, value);
    input.dispatchEvent(new window.Event('input', { bubbles: true }));
  });
}

async function r017FiltersKeepInvalidTextAndSayWhatIsWrong() {
  const seen: Filters[] = [];
  function Harness() {
    const [filters, setFilters] = useState<Filters>({ ...emptyFilters });
    return <FilterPanel id="f" filters={filters} onChange={next => { seen.push(next); setFilters(next); }} loadedCount={2} matchCount={2} onClose={() => {}} />;
  }
  const container = mount(<Harness />);
  const input = (field: keyof Filters) => container.querySelector<HTMLInputElement>(`#f-${field}`)!;
  const error = (field: keyof Filters) => container.querySelector<HTMLElement>(`#f-${field}-error`);
  const done = Array.from(container.querySelectorAll('button')).find(button => button.textContent === 'Done')!;
  const clear = Array.from(container.querySelectorAll('button')).find(button => button.textContent === 'Clear all')!;
  expect(clear.disabled).toBe(true);
  setInput(input('maxAgeHours'), '-1');
  expect(clear.disabled).toBe(false);
  act(() => { clear.click(); });
  expect(input('maxAgeHours').value).toBe('');
  expect(error('maxAgeHours')).toBeNull();
  expect(clear.disabled).toBe(true);

  const cases: Array<[keyof Filters, string]> = [
    ['maxAgeHours', '-5'],
    ['maxAgeHours', '1e99'],
    ['minMcap', '-5'],
    ['minMcap', 'abc'],
    ['minMcap', '1e99'],
    ['minHolders', 'abc'],
    ['minHolders', '12.5'],
  ];
  for (const [field, text] of cases) {
    setInput(input(field), text);
    // The text stays as typed, the field is marked invalid with an inline message, and no filter is applied.
    expect(input(field).value, `${field} ${text}`).toBe(text);
    expect(input(field).getAttribute('aria-invalid'), `${field} ${text}`).toBe('true');
    expect(error(field)?.textContent?.trim(), `${field} ${text}`).toBeTruthy();
    expect(seen.at(-1)?.[field], `${field} ${text}`).toBeNull();
    expect(done.disabled).toBe(true);
    setInput(input(field), '');
    expect(done.disabled).toBe(false);
    expect(error(field)).toBeNull();
  }
  // Valid values still apply and show no error; holders take whole numbers.
  setInput(input('minHolders'), '12');
  expect(seen.at(-1)?.minHolders).toBe(12);
  expect(error('minHolders')).toBeNull();
  setInput(input('minMcap'), '1,250.5');
  expect(seen.at(-1)?.minMcap).toBe(1250.5);
  setInput(input('maxMcap'), '100');
  expect(error('maxMcap')?.textContent).toMatch(/minimum market cap/i);
  expect(done.disabled).toBe(true);
  setInput(input('maxMcap'), '1250.5');
  expect(done.disabled).toBe(false);
  expect(error('maxMcap')).toBeNull();
  expect(error('minMcap')).toBeNull();
  expect(error('minHolders')?.textContent ?? '').toBe('');
  setInput(input('minHolders'), '12.5');
  expect(error('minHolders')?.textContent ?? '').toMatch(/whole number/i);
}

async function r019ChangesUseOnePrecisionAcrossExploreSearchAndHome() {
  const row = sampleRow();
  const client = new QueryClient();
  const explore = renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <table><tbody><ExploreRow row={row} columns={{ ...defaultSettings.columns, graph: false }} density="default" starred={false} onToggleStar={() => {}} /></tbody></table>
    </QueryClientProvider>,
  );
  const search = renderToStaticMarkup(<SearchCoinRow id="s" active={false} name="Test" symbol="TEST" logo={null} mcapRaw="10000000000" change24h={row.change24h} address={pool} tokenAddress={token} kind="pool" onSelect={() => {}} />);
  const home = renderToStaticMarkup(<ol><TrendingRow row={toTrendingRow(row, '24h', null)} /></ol>);
  const decimals = [...percentDecimals(explore), ...percentDecimals(search), ...percentDecimals(home)];
  // Explore: the chosen period's change; search: one pill; home: one change.
  expect(percentDecimals(explore).length).toBeGreaterThanOrEqual(1);
  expect(percentDecimals(search)).toHaveLength(1);
  expect(percentDecimals(home)).toHaveLength(1);
  expect(new Set(decimals)).toEqual(new Set([2]));
}

describe('explore minors', () => {
  it(r016PhoneTableCuesColumnsPastTheRightEdge.name, r016PhoneTableCuesColumnsPastTheRightEdge);
  it(r017FiltersKeepInvalidTextAndSayWhatIsWrong.name, r017FiltersKeepInvalidTextAndSayWhatIsWrong);
  it(r019ChangesUseOnePrecisionAcrossExploreSearchAndHome.name, r019ChangesUseOnePrecisionAcrossExploreSearchAndHome);
});
