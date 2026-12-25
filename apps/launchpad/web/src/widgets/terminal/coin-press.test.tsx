import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createRequire } from 'node:module';
import React, { act, useEffect, useState } from 'react';
import type { Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { SdkClient } from '@kindle/sdk';
import { v2Reads } from '@/core/test-fixtures/market-production/v2-reads';
import { applyBrowserSurface } from '@/core/app-foundation/browser-surface.test-support';

const route = vi.hoisted(() => ({ path: '/terminal' }));

vi.mock('next/link', () => ({
  default: ({ href, onClick, children, ...props }: { href: string; onClick?: React.MouseEventHandler<HTMLAnchorElement>; children?: React.ReactNode }) => <a href={href} onClick={onClick} {...props}>{children}</a>,
}));
vi.mock('next/navigation', () => ({
  usePathname: () => { const [, redraw] = useState(0); useEffect(() => { const listener = () => { route.path = window.location.pathname; redraw(value => value + 1); }; window.addEventListener('popstate', listener); window.addEventListener('pushstate', listener); window.addEventListener('replacestate', listener); return () => { window.removeEventListener('popstate', listener); window.removeEventListener('pushstate', listener); window.removeEventListener('replacestate', listener); }; }, []); return route.path; },
  useRouter: () => ({ push() {}, replace() {}, back() {}, forward() {}, refresh() {}, prefetch() {} }),
}));
vi.mock('./chart-card', () => ({ default: ({ poolAddress }: { poolAddress: string }) => <div data-chart={poolAddress} /> }));
vi.mock('./activity-tabs', () => ({ default: ({ poolAddress }: { poolAddress: string }) => <div data-activity={poolAddress} /> }));

interface BrowserDom { window: Window & typeof globalThis }
type JsdomModule = { JSDOM: new (html: string, options: { url: string; pretendToBeVisual: boolean }) => BrowserDom };
const { JSDOM } = createRequire(import.meta.url)('jsdom') as JsdomModule;
const dom = new JSDOM('<!DOCTYPE html><html><body></body></html>', { url: 'http://localhost:3000/terminal', pretendToBeVisual: true });
const globals = globalThis as unknown as Record<string, unknown>;
for (const key of Object.getOwnPropertyNames(dom.window)) {
  if (key in globalThis || key.startsWith('_')) continue;
  const value = (dom.window as unknown as Record<string, unknown>)[key];
  globals[key] = typeof value === 'function' && !/^[A-Z]/.test(key) ? value.bind(dom.window) : value;
}
globals.window = dom.window;
globals.document = dom.window.document;
globals.Event = dom.window.Event;
globals.CustomEvent = dom.window.CustomEvent;
globals.IS_REACT_ACT_ENVIRONMENT = true;
dom.window.matchMedia = ((query: string) => ({ matches: true, media: query, onchange: null, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false })) as unknown as typeof dom.window.matchMedia;
globals.matchMedia = dom.window.matchMedia;
globals.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} };
const closeBrowserSurface = applyBrowserSurface();

const originalPush = dom.window.history.pushState.bind(dom.window.history);
const originalReplace = dom.window.history.replaceState.bind(dom.window.history);
dom.window.history.pushState = ((state: unknown, title: string, url?: string | URL | null) => { originalPush(state, title, url); dom.window.dispatchEvent(new Event('pushstate')); }) as typeof dom.window.history.pushState;
dom.window.history.replaceState = ((state: unknown, title: string, url?: string | URL | null) => { originalReplace(state, title, url); dom.window.dispatchEvent(new Event('replacestate')); }) as typeof dom.window.history.replaceState;

const poolA = '0x1111111111111111111111111111111111111111';
const poolB = '0x2222222222222222222222222222222222222222';
const tokenA = '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const tokenB = '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
const detail = v2Reads.responses.poolDetailFirst.body as Record<string, unknown>;
const ranking = v2Reads.responses.rankingsTrending.body as Record<string, unknown>;
const rankingNew = v2Reads.responses.rankingsNew.body as Record<string, unknown>;
const statsA = v2Reads.responses.statsBatch.body;
const json = (value: unknown) => JSON.parse(JSON.stringify(value)) as Record<string, unknown>;

function detailFor(pool: string, token: string, name: string, symbol: string, price: string, mcap: string, liquidity: string) {
  const value = json(detail);
  const data = value.data as Record<string, unknown>;
  const poolRow = data.pool as Record<string, unknown>;
  const tokenRow = data.token as Record<string, unknown>;
  const stats = data.stats as Record<string, unknown>;
  poolRow.poolAddress = pool;
  poolRow.tokenAddress = token;
  poolRow.realUsdlBalanceRaw = liquidity;
  poolRow.effectivePricingUsdlReserveRaw = liquidity;
  tokenRow.address = token;
  tokenRow.name = name;
  tokenRow.symbol = symbol;
  stats.poolAddress = pool;
  stats.spotPriceUsdlRaw = price;
  stats.totalSupplyValuationUsdlRaw = mcap;
  stats.circulatingMarketCapUsdlRaw = mcap;
  stats.realUsdlBalanceRaw = liquidity;
  return value;
}

const detailA = detailFor(poolA, tokenA, 'Alpha Coin', 'ALPHA', '11', '11000000', '7000000');
const detailB = detailFor(poolB, tokenB, 'Beta Coin', 'BETA', '22', '22000000', '9000000');
const poolList = json(v2Reads.responses.poolListTrending.body);
const poolListForTest = replaceAddress(
  replaceAddress(
    replaceAddress(
      replaceAddress(poolList, v2Reads.pools.example, poolB),
      v2Reads.pools.real,
      poolA,
    ),
    '0x3333333333333333333333333333333333333333',
    tokenB,
  ),
  v2Reads.pools.realToken,
  tokenA,
);
const statsForSimilar = (() => {
  const value = json(statsA);
  const data = value.data as Record<string, unknown>;
  const items = Array.isArray(data.items) ? data.items : [];
  const source = json((items[0] ?? {}) as unknown) as Record<string, unknown>;
  source.poolAddress = poolB;
  source.realUsdlBalanceRaw = '9000000';
  source.circulatingMarketCapUsdlRaw = '22000000';
  source.totalSupplyValuationUsdlRaw = '22000000';
  source.volume24hRaw = '2200000';
  source.spotPriceWad = '5000000000000000000';
  data.items = [source];
  return value;
})();
let releaseB: (() => void) | undefined;
let holdB = false;
let server: Server;
let origin = '';

function replaceAddress(value: unknown, from: string, to: string): unknown {
  if (typeof value === 'string') return value === from ? to : value;
  if (Array.isArray(value)) return value.map(item => replaceAddress(item, from, to));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, replaceAddress(item, from, to)]));
  return value;
}

beforeAll(async () => {
  server = createServer((request, response) => {
    const path = request.url ?? '';
    request.resume();
    request.on('end', async () => {
      const match = /^\/v2\/pools\/(0x[0-9a-fA-F]{40})$/.exec(path);
      if (match?.[1].toLowerCase() === poolA) {
        response.setHeader('Content-Type', 'application/json');
        response.end(JSON.stringify(detailA));
        return;
      }
      if (match?.[1].toLowerCase() === poolB) {
        if (holdB) await new Promise<void>(resolve => { releaseB = resolve; });
        response.setHeader('Content-Type', 'application/json');
        response.end(JSON.stringify(detailB));
        return;
      }
      if (path === '/v2/rankings/trending' || path === '/v2/rankings/new') {
        const source = path.endsWith('/new') ? rankingNew : ranking;
        response.setHeader('Content-Type', 'application/json');
        response.end(JSON.stringify(replaceAddress(replaceAddress(source, v2Reads.pools.example, poolB), v2Reads.pools.real, poolA)));
        return;
      }
      if (path.startsWith('/v2/search?')) {
        const query = new URLSearchParams(path.split('?')[1]);
        const items = query.get('type') === 'pool'
          ? [{ id: `pool:${poolB}`, kind: 'pool', label: 'Beta Coin', poolAddress: poolB, score: '1', tokenAddress: tokenB, wallet: null }]
          : [];
        response.setHeader('Content-Type', 'application/json');
        response.end(JSON.stringify({ requestId: 'test', generatedAt: new Date().toISOString(), nextCursor: null, quality: 'complete', revision: null, watermark: null, data: { items } }));
        return;
      }
      if (path === '/v2/pools/stats:batch') {
        response.setHeader('Content-Type', 'application/json');
        response.end(JSON.stringify(statsForSimilar));
        return;
      }
      if (path.startsWith('/v2/pools?')) {
        response.setHeader('Content-Type', 'application/json');
        response.end(JSON.stringify(poolListForTest));
        return;
      }
      if (path.startsWith('/metadata/batch?')) {
        response.setHeader('Content-Type', 'application/json');
        response.end(JSON.stringify({
          [tokenA]: { token_address: tokenA, pool_address: poolA, name: 'Alpha Coin', symbol: 'ALPHA', images: { logo: null } },
          [tokenB]: { token_address: tokenB, pool_address: poolB, name: 'Beta Coin', symbol: 'BETA', images: { logo: null } },
        }));
        return;
      }
      response.statusCode = 404;
      response.end();
    });
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  for (const name of ['DATA_API_URL', 'GATEWAY_URL', 'USER_API_URL', 'METADATA_API_URL', 'PNL_API_URL', 'SOCIAL_API_URL', 'RPC_URL']) process.env[`NEXT_PUBLIC_${name}`] = origin;
  process.env.NEXT_PUBLIC_STREAM_ORIGIN = 'ws://127.0.0.1:1';
});

afterAll(() => { server.close(); closeBrowserSurface(); dom.window.close(); });

const { createRoot } = await import('react-dom/client');
const AppProviders = (await import('@/ui/providers/app-providers')).default;
const { MarketClientContext } = await import('@/core/market/client');
const TerminalModule = (await import('@/page-modules/terminal')).default;
const { recentPoolsStorageKey } = await import('./recent-pools');

interface Mounted { root: Root; container: HTMLDivElement }
function mount(path = `/terminal/${poolA}`): Mounted {
  route.path = path;
  history.replaceState(null, '', path);
  const client = new SdkClient({ apiOrigin: origin, identityOrigin: origin, mediaOrigin: origin, streamOrigin: 'ws://127.0.0.1:1', approvedStreamOrigins: ['ws://127.0.0.1:1'], production: false });
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => root.render(<AppProviders><MarketClientContext.Provider value={client}><TerminalModule /></MarketClientContext.Provider></AppProviders>));
  return { root, container };
}
function unmount(view: Mounted) { act(() => view.root.unmount()); view.container.remove(); }
async function settle(ms = 25) { await act(async () => { await new Promise(resolve => setTimeout(resolve, ms)); }); }
async function waitFor(check: () => boolean, timeoutMs = 8_000) { const deadline = Date.now() + timeoutMs; while (!check()) { if (Date.now() > deadline) throw new Error(`Condition not met in time: ${(document.body.textContent ?? '').slice(0, 600)}`); await settle(); } }
function click(link: HTMLAnchorElement) { act(() => link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }))); }
function clickButton(button: HTMLButtonElement) { act(() => button.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }))); }
function bLink(container: HTMLElement) { return container.querySelector<HTMLAnchorElement>(`a[href="/terminal/${poolB}"]`)!; }
function labelledValue(scope: ParentNode, label: string): string {
  const term = Array.from(scope.querySelectorAll<HTMLElement>('dt')).find(node => node.textContent?.trim() === label);
  return term?.parentElement?.querySelector('dd')?.textContent?.trim() ?? '';
}

describe('terminal coin presses', () => {
  let mounted: Mounted | null = null;
  beforeEach(() => {
    holdB = false;
    releaseB?.();
    releaseB = undefined;
    window.localStorage.clear();
    history.replaceState(null, '', `/terminal/${poolA}`);
  });

  afterEach(() => {
    if (mounted) {
      unmount(mounted);
      mounted = null;
    }
  });

  it('pressShowsNewCoinAtOnce', async () => {
    const view = mount();
    mounted = view;
    await waitFor(() => bLink(view.container) !== null && view.container.textContent?.includes('Alpha Coin') === true);
    const securityToggle = view.container.querySelector<HTMLButtonElement>('button[aria-label="Expand Coin info and safety"]');
    expect(securityToggle).not.toBeNull();
    clickButton(securityToggle!);
    await settle();
    const alphaStrip = view.container.querySelector<HTMLElement>('header[aria-label="ALPHA summary"]')!;
    const alphaRight = view.container.querySelector<HTMLElement>('section[aria-label="Trade"]')!.parentElement!;
    const alphaStripFigures = [
      labelledValue(alphaStrip, 'Price'),
      labelledValue(alphaStrip, 'Liquidity'),
    ].filter(value => value !== '');
    const alphaRightFigures = [labelledValue(alphaRight, 'Holders')].filter(value => value !== '');
    expect(alphaStripFigures.length).toBe(2);
    expect(alphaRightFigures.length).toBe(1);
    for (const value of alphaStripFigures) expect(alphaStrip.textContent).toContain(value);
    for (const value of alphaRightFigures) expect(alphaRight.textContent).toContain(value);
    holdB = true;
    click(bLink(view.container));
    await waitFor(() => window.location.pathname === `/terminal/${poolB}` && releaseB !== undefined && view.container.querySelector('[aria-busy="true"]') !== null);
    expect(view.container.textContent).toContain('Beta Coin');
    const betaStrip = view.container.querySelector<HTMLElement>('header[aria-label="BETA summary"]')!;
    const betaRight = view.container.querySelector<HTMLElement>('section[aria-label="Trade"]')!.parentElement!;
    // The first picture holds the age and price lines of the loaded header, so nothing below moves when the read arrives.
    const firstPrice = labelledValue(betaStrip, 'Price');
    expect(firstPrice).toContain('5.00');
    expect(betaStrip.querySelector('strong')?.textContent).toBe(firstPrice);
    expect(betaStrip.querySelector('strong')?.parentElement?.textContent).toContain('24h');
    expect(betaStrip.querySelector('time')?.textContent).toMatch(/\d/);
    for (const value of alphaStripFigures) {
      expect(betaStrip.textContent).not.toContain(value);
    }
    for (const value of alphaRightFigures) expect(betaRight.textContent).not.toContain(value);
    releaseB!();
    await waitFor(() => { const liquidity = labelledValue(view.container.querySelector('header[aria-label="BETA summary"]')!, 'Liquidity'); return liquidity !== '' && liquidity !== '—' && !alphaStripFigures.includes(liquidity); });
  }, 30_000);

  it('tradingFormFollowsThePress', async () => {
    const view = mount();
    mounted = view;
    await waitFor(() => bLink(view.container) !== null && view.container.querySelector('form[aria-label="Quick trade"]') !== null);
    const amount = view.container.querySelector<HTMLInputElement>('form[aria-label="Quick trade"] input')!;
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      setter.call(amount, '1');
      amount.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(amount.value).toBe('1');
    holdB = true;
    click(bLink(view.container));
    await waitFor(() => window.location.pathname === `/terminal/${poolB}` && releaseB !== undefined && view.container.textContent?.includes('BETA') === true);
    const nextAmount = view.container.querySelector<HTMLInputElement>('form[aria-label="Quick trade"] input');
    expect(nextAmount?.value ?? '').toBe('');
    expect(view.container.querySelector('form[aria-label="Quick trade"]')?.textContent).toContain('BETA');
    releaseB!();
    await waitFor(() => view.container.textContent?.includes('Beta Coin') === true);
  }, 30_000);

  it('backAndForward', async () => {
    const view = mount();
    mounted = view;
    await waitFor(() => bLink(view.container) !== null);
    holdB = true;
    click(bLink(view.container));
    await waitFor(() => window.location.pathname === `/terminal/${poolB}` && releaseB !== undefined && view.container.textContent?.includes('Beta Coin') === true);
    releaseB!();
    await waitFor(() => view.container.textContent?.includes('Beta Coin') === true);
    act(() => history.back());
    await waitFor(() => window.location.pathname === `/terminal/${poolA}` && view.container.textContent?.includes('Alpha Coin') === true);
    act(() => history.forward());
    await waitFor(() => window.location.pathname === `/terminal/${poolB}` && view.container.textContent?.includes('Beta Coin') === true);
  }, 30_000);
});
