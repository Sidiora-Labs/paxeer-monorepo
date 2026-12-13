import React, { act } from 'react';
import { createRequire } from 'node:module';
import { afterAll, afterEach, expect, test, vi } from 'vitest';
import { decodeV2Contract, type V2ContractTypes } from '@kindle/sdk';
import { v2Reads } from '@/core/test-fixtures/market-production/v2-reads';
import { dataAsOfTime } from '@/core/market/platform-metrics';
import type { PoolSnapshot } from '@/core/market/pool-resolver';

// Browser globals from a jsdom window on the node environment (recipe of trending-quality-notice.test.tsx), so
// the recorded fixtures keep reading their files through node's URL.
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

// vitest.config.ts sets `deps.interopDefault: false`; re-expose next/image's component as its default
// (same recipe as coin-units.render.test.tsx).
vi.mock('next/image', async importOriginal => {
  const mod = await importOriginal<{ default: unknown }>();
  const cjs = mod.default as { default?: unknown } | undefined;
  return { ...mod, default: cjs && typeof cjs === 'object' && 'default' in cjs ? cjs.default : mod.default };
});

const detail = decodeV2Contract('PoolDetailResponse', v2Reads.responses.poolDetailReal.body);
const sourceTime = '2026-10-12T15:00:00.000Z';
const watermark: V2ContractTypes['Watermark'] = { ...detail.data.stats.watermark, observedAt: sourceTime };
let snapshot: PoolSnapshot;

vi.mock('@/core/market/use-pool-snapshot', () => ({ usePoolSnapshot: () => ({ isPending: false, isError: false, data: snapshot, error: null, refetch: async () => {} }) }));
vi.mock('@/hooks/ui/use-watchlist', () => ({ useWatchlist: () => ({ check: () => false, toggle: () => {} }) }));
vi.mock('@/hooks/market/use-token-metadata', () => ({ useTokenMetadata: () => ({ data: null }) }));
vi.mock('@/widgets/social/report-menu', () => ({ ReportMenu: () => null }));
vi.mock('./mc-ath-card', () => ({ useMarketCapAllTimeHigh: () => ({ ath: null, athLabel: null, athLoading: false }) }));

const { default: TokenHeader } = await import('./token-header');

afterAll(() => dom.window.close());
const { createRoot } = await import('react-dom/client');
afterEach(() => { document.body.innerHTML = ''; });

function render(quality: PoolSnapshot['quality']): HTMLElement {
  const { pool, token, stats } = detail.data;
  snapshot = {
    pool: { chainId: '125', poolAddress: pool.poolAddress.toLowerCase(), tokenAddress: pool.tokenAddress.toLowerCase() },
    token, metadata: null, stats: { ...stats, watermark }, creator: null, createdAt: null, generatedAt: detail.generatedAt, resolvedBy: 'detail',
    unavailable: { stats: null, metadata: null, registry: null },
    quality, watermark,
  };
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => root.render(<TokenHeader poolAddress={pool.poolAddress} liveStats={null} livePrice={null} now={Date.now()} />));
  return container;
}

const volume = (container: HTMLElement) => Array.from(container.querySelectorAll('dl > div')).find(item => item.querySelector('dt')?.textContent === 'Volume 24h')?.querySelector('dd') ?? null;

function coinHeaderStaleShowsDataAsOf() {
  const container = render('stale');
  const asOf = container.querySelector('[data-as-of]');
  expect(asOf?.textContent).toBe(`Data as of ${dataAsOfTime(sourceTime)}`);
  expect(asOf?.querySelector('time')?.getAttribute('dateTime')).toBe(sourceTime);
  // The 24h figures carry the age instead of reading as current values.
  const value = volume(container);
  expect(value?.textContent).toBe('$147.28');
  expect(value?.getAttribute('data-stale')).toBe('');
  expect(value?.getAttribute('title')).toBe(`Data as of ${dataAsOfTime(sourceTime)}`);
  expect(value?.className).toContain('text-text-faint');
  expect(container.querySelector('[data-change="24h"]')?.getAttribute('title')).toBe(`Data as of ${dataAsOfTime(sourceTime)}`);
  // It sits in the valuation row, not in a new bar.
  expect(asOf?.closest('[data-coin-header-row="value"]')).not.toBeNull();
}

function coinHeaderCurrentHasNoDataAsOf() {
  for (const quality of ['partial', 'complete', null] as const) {
    const container = render(quality);
    expect(container.querySelector('[data-as-of]')).toBeNull();
    expect(container.textContent).not.toContain('Data as of');
    const value = volume(container);
    expect(value?.textContent).toBe('$147.28');
    expect(value?.hasAttribute('data-stale')).toBe(false);
    expect(value?.className.split(' ')).toContain('text-text');
    expect(value?.className.split(' ')).toContain('font-semibold');
    document.body.innerHTML = '';
  }
}

test(coinHeaderStaleShowsDataAsOf.name, coinHeaderStaleShowsDataAsOf);
test(coinHeaderCurrentHasNoDataAsOf.name, coinHeaderCurrentHasNoDataAsOf);

test('list header is immediate and only advances to a newer projection', () => {
  render('complete');
  const initial = snapshot;
  const stats = { ...detail.data.stats, supplyValuationQuality: 'verified' as const, totalSupplyValuationUsdlRaw: '15000000000',
    spotPriceWad: '15000000000000', watermark: { ...watermark, height: '222', projectionRevision: '4' } };
  const seed = { poolAddress: initial.pool.poolAddress, name: 'Coral', symbol: 'CRL', image: null, stats };
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  const paint = () => act(() => root.render(<TokenHeader seed={seed} poolAddress={seed.poolAddress} liveStats={null} livePrice={null} now={Date.now()} />));
  const headline = () => container.querySelector('[data-headline]')?.textContent;
  snapshot = undefined as unknown as PoolSnapshot;
  paint();
  expect(container.textContent).toContain('Coral');
  expect(container.textContent).toContain('CRL');
  expect(headline()).toBe('$15K');
  const update = (height: string, projectionRevision: string) => {
    snapshot = { ...initial, stats: { ...stats, totalSupplyValuationUsdlRaw: '18000000000', watermark: { ...watermark, height, projectionRevision } } };
    paint();
  };
  update('221', '99');
  expect(headline()).toBe('$15K');
  update('222', '3');
  expect(headline()).toBe('$15K');
  update('222', '5');
  expect(headline()).toBe('$18K');
  expect(container.textContent).toContain(initial.token!.name);
  act(() => root.unmount());
});
