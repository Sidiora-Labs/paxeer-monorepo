import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import React, { act, createElement } from 'react';
import type { Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { SdkClient, decodeV2Contract } from '@kindle/sdk';
import { afterAll, afterEach, beforeEach, expect, test, vi } from 'vitest';
import { serveRecorded, v2Reads } from '@/core/test-fixtures/market-production/v2-reads';

// The coin header on a phone as two compact lines, and the side card's Stats and Audit labels kept whole.
vi.mock('next/image', async importOriginal => {
  const mod = await importOriginal<{ default: unknown }>();
  const cjs = mod.default as { default?: unknown } | undefined;
  return { ...mod, default: cjs && typeof cjs === 'object' && 'default' in cjs ? cjs.default : mod.default };
});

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
browserGlobals.Event = dom.window.Event;
browserGlobals.CustomEvent = dom.window.CustomEvent;
browserGlobals.window = dom.window;
browserGlobals.document = dom.window.document;
browserGlobals.IS_REACT_ACT_ENVIRONMENT = true;

const pool = v2Reads.pools.real;
const detail = decodeV2Contract('PoolDetailResponse', v2Reads.responses.poolDetailReal.body);
const creator = detail.data.pool.creator.toLowerCase();
const riskBody = {
  coverage: 'legacy_incomplete', ownershipSource: 'swap_sender_legacy', poolAddress: pool, riskRating: 30, riskLevel: 'low', riskFactors: ['low_holder_count'],
  details: { holderCount: 2, top10ConcentrationPct: null, creatorHoldingsPct: null, creatorAddress: creator, hasCreatorSold: false, isNew: false, ageSeconds: 86400 },
};
let riskServed = true;
const replay = await serveRecorded([v2Reads.responses.poolDetailReal], (_method, url) => {
  if (url.pathname === `/stats/${pool}/risk`) return riskServed ? { status: 200, body: riskBody } : { status: 404 };
  return { status: 404 };
});
const previousEnv = { ...process.env };
for (const name of ['DATA_API_URL', 'STATS_API_URL', 'GATEWAY_URL', 'USER_API_URL', 'METADATA_API_URL', 'PNL_API_URL', 'SOCIAL_API_URL', 'RPC_URL']) process.env[`NEXT_PUBLIC_${name}`] = replay.origin;
process.env.NEXT_PUBLIC_STREAM_ORIGIN = replay.origin.replace(/^http/, 'ws');

const { createRoot } = await import('react-dom/client');
const { MarketClientContext } = await import('@/core/market/client');
const StatsAuditPanel = (await import('./stats-audit-panel')).default;
const TokenHeader = (await import('./token-header')).default;
const AppProviders = (await import('@/ui/providers/app-providers')).default;

interface Mounted { root: Root; container: HTMLDivElement; cache: QueryClient }
const mounted = new Set<Mounted>();
function mount(...nodes: React.ReactElement[]): Mounted {
  const streamOrigin = replay.origin.replace(/^http/, 'ws');
  const client = new SdkClient({ apiOrigin: replay.origin, identityOrigin: replay.origin, mediaOrigin: replay.origin, streamOrigin, approvedStreamOrigins: [streamOrigin], production: false });
  const cache = new QueryClient();
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  const view = { root, container, cache };
  mounted.add(view);
  act(() => root.render(createElement(QueryClientProvider, { client: cache }, createElement(MarketClientContext.Provider, { value: client }, ...nodes))));
  return view;
}
async function waitFor(check: () => boolean) {
  const deadline = Date.now() + 4000;
  while (!check()) {
    if (Date.now() > deadline) throw new Error(`Condition not reached. DOM: ${document.body.innerHTML.slice(0, 2000)}`);
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
  }
}
const tokensOf = (element: Element | null | undefined) => (element?.getAttribute('class') ?? '').split(/\s+/).filter(Boolean);
const css = readFileSync(new URL('./coin-market.css', import.meta.url), 'utf8');
const tokensCss = readFileSync(new URL('../../app/tokens.css', import.meta.url), 'utf8');

/** The body of every `@media (max-width: …)` block of the stylesheet at that width, braces balanced. */
function mediaBlocks(source: string, width: string): string[] {
  const blocks: string[] = [];
  const opener = `@media (max-width: ${width})`;
  let from = source.indexOf(opener);
  while (from !== -1) {
    const open = source.indexOf('{', from);
    let depth = 0;
    let end = open;
    for (; end < source.length; end += 1) {
      if (source[end] === '{') depth += 1;
      if (source[end] === '}') { depth -= 1; if (depth === 0) break; }
    }
    blocks.push(source.slice(open + 1, end));
    from = source.indexOf(opener, end);
  }
  return blocks;
}

beforeEach(() => { replay.requests.length = 0; riskServed = true; });
afterEach(() => {
  for (const view of mounted) { act(() => view.root.unmount()); view.cache.clear(); view.container.remove(); }
  mounted.clear();
});
afterAll(async () => {
  await replay.close();
  for (const key of Object.keys(process.env)) if (!(key in previousEnv)) delete process.env[key];
  Object.assign(process.env, previousEnv);
  dom.window.close();
});

async function coinHeaderPhoneIdentityIsTwoLines() {
  const view = mount(createElement(AppProviders, null, createElement(TokenHeader, { poolAddress: pool, liveStats: null, livePrice: null, now: Date.parse('2026-10-13T07:15:00.000Z') })));
  await waitFor(() => view.container.querySelector('[data-coin-header="ready"]') !== null);
  const identity = view.container.querySelector('[data-coin-header-row="identity"]')!;
  // The avatar's row holds both lines, the avatar centred on them.
  expect(tokensOf(identity)).toEqual(expect.arrayContaining(['coin-header-identity', 'items-center']));
  const title = identity.querySelector('[data-coin-header-title]')!;
  const line = identity.querySelector('[data-coin-header-line]')!;
  expect(title).not.toBeNull();
  expect(line).not.toBeNull();
  expect(title.parentElement).toBe(line.parentElement);
  expect(title.parentElement!.parentElement).toBe(identity);
  expect(identity.firstElementChild).not.toBe(title.parentElement);
  // Line one: the name, then the page's actions as one group at the row's end (watch, share, more).
  expect(title.firstElementChild?.tagName).toBe('H1');
  const actions = title.querySelector(':scope > [data-coin-header-actions]')!;
  expect(actions).not.toBeNull();
  expect(title.lastElementChild).toBe(actions);
  const labels = [...actions.querySelectorAll('button')].map(button => button.getAttribute('aria-label'));
  expect(labels.slice(0, 2)).toEqual(['Add to watchlist', 'Share coin link']);
  expect(labels[2]).toMatch(/^More actions for /);
  expect(title.querySelectorAll('button').length).toBe(actions.querySelectorAll('button').length);
  // Share is shown at every width: no ancestor inside the header hides it below a breakpoint.
  const share = actions.querySelector('button[aria-label="Share coin link"]')!;
  for (let node: Element | null = share; node && node !== identity; node = node.parentElement) expect(tokensOf(node)).not.toContain('hidden');
  // Line two: ticker, short address with copy and explorer, age, creator chip.
  expect(line.querySelector('button[aria-label^="Copy address"]')).not.toBeNull();
  expect(line.querySelector('a[aria-label^="View on Paxeer explorer"]')).not.toBeNull();
  expect(line.querySelector('time')).not.toBeNull();
  expect(tokensOf(line)).toEqual(expect.arrayContaining(['text-sm', 'text-text-muted', 'flex-wrap', 'gap-y-1']));
  // No control inside the lines carries a minimum block size utility. The one exception is the more menu's trigger:
  // the menu primitive gives a custom trigger `min-h-control-height-sm` and the report menu passes no trigger class;
  // the phone rule below sets its minimum back to zero.
  const more = actions.querySelector('button[aria-label^="More actions for "]');
  const controls = [...identity.querySelectorAll('button, a[href], [role="button"], [tabindex="0"]')];
  expect(controls.length).toBeGreaterThanOrEqual(5);
  for (const control of controls) {
    for (const token of tokensOf(control)) {
      if (control === more && token === 'min-h-control-height-sm') continue;
      expect(token).not.toMatch(/(^|:)(min-h-|min-block|size-touch|h-touch)/);
    }
  }
  // The phone rule of tokens.css gives every control a 44 px minimum box; inside these lines the stylesheet takes it
  // back (unlayered, so it wins over the unlayered rule) and keeps a 44 px hit area as an overlay that adds no height.
  expect(tokensCss).toContain('@media (max-width: 834px)');
  const phone = mediaBlocks(css, '834px').join('\n');
  expect(css).not.toMatch(/@layer[^{]*\{[^}]*coin-header-identity/);
  expect(phone).toMatch(/\.coin-header-identity[^{]*button[^{]*\{[^}]*min-block-size:\s*0[^}]*min-inline-size:\s*0/);
  expect(phone).toMatch(/\.coin-header-identity[^{]*::after[^{]*\{[^}]*position:\s*absolute[^}]*var\(--sl-touch-target-min\)/);
  expect(phone).toMatch(/\.coin-header-actions\s*\{[^}]*margin-inline-start:\s*auto/);
}
test(coinHeaderPhoneIdentityIsTwoLines.name, coinHeaderPhoneIdentityIsTwoLines);

async function coinHeaderFiguresWrapOnPhones() {
  const view = mount(createElement(AppProviders, null, createElement(TokenHeader, { poolAddress: pool, liveStats: null, livePrice: null, now: Date.parse('2026-10-13T07:15:00.000Z') })));
  await waitFor(() => view.container.querySelector('[data-coin-header="ready"]') !== null);
  const figures = view.container.querySelector('[data-coin-header-row="value"]')!;
  // Price, volume and holders share the headline grid on phones.
  expect(figures.firstElementChild?.getAttribute('data-figure')).toBe('market-cap');
  expect(tokensOf(figures)).toEqual(expect.arrayContaining(['max-sm:grid', 'max-sm:grid-cols-3']));
  expect(tokensOf(figures.querySelector('dl')!)).toContain('max-sm:contents');
  // The explore table's edge cue: a fade from the card colour, outside the scroller, hidden once the end is in view.
  const cue = figures.parentElement!.querySelector(':scope > [data-scroll-cue]')!;
  expect(cue).not.toBeNull();
  expect(cue.getAttribute('aria-hidden')).toBe('true');
  expect(tokensOf(cue)).toEqual(expect.arrayContaining(['pointer-events-none', 'absolute', 'right-0', 'bg-linear-to-l', 'from-surface-1', 'to-transparent']));
  // The test document lays nothing out: nothing is off screen, so the cue is hidden.
  expect(cue.hasAttribute('hidden')).toBe(true);
}
test(coinHeaderFiguresWrapOnPhones.name, coinHeaderFiguresWrapOnPhones);

async function coinStatsLabelsAreNotCut() {
  const view = mount(createElement(StatsAuditPanel, { poolAddress: pool, liveStats: null }));
  await waitFor(() => view.container.querySelector('[data-stats-pairs] dd') !== null);
  const pairs = view.container.querySelector('[data-stats-pairs]')!;
  expect([...pairs.querySelectorAll('dt')].map(node => node.textContent)).toEqual(['Volume', 'Buys', 'Sells', 'Net volume']);
  // Two columns in the 360 px side card; four in a row only where the section is wide enough for whole labels.
  expect(tokensOf(pairs)).toContain('grid-cols-2');
  expect(tokensOf(pairs)).not.toContain('grid-cols-4');
  expect(tokensOf(pairs.parentElement)).toContain('@container');
  for (const label of pairs.querySelectorAll('dt')) {
    expect(tokensOf(label)).toContain('whitespace-nowrap');
    expect(tokensOf(label)).not.toContain('truncate');
  }
}
test(coinStatsLabelsAreNotCut.name, coinStatsLabelsAreNotCut);

async function coinAuditLabelsStayOnOneLine() {
  for (const served of [true, false]) {
    riskServed = served;
    const view = mount(createElement(StatsAuditPanel, { poolAddress: pool, liveStats: null }));
    await waitFor(() => view.container.querySelector('[data-coin-section="audit"] dd') !== null);
    const grid = view.container.querySelector('[data-coin-section="audit"] dl')!;
    // Three columns cannot hold "Creator holdings" and its help mark in the 360 px card: two columns.
    expect(tokensOf(grid)).toContain('grid-cols-2');
    expect(tokensOf(grid)).not.toContain('grid-cols-3');
    for (const pair of grid.children) expect(tokensOf(pair)).not.toContain('col-span-3');
    const labels = [...grid.querySelectorAll('dt')];
    expect(labels.map(label => label.textContent)).toEqual(expect.arrayContaining(['Top 10 holders', 'Creator holdings']));
    if (served) expect(labels.map(label => label.textContent)).toEqual(expect.arrayContaining(['Creator sold']));
    for (const label of labels) {
      // One line, the help mark directly after the words, never pushed to the column's edge.
      expect(tokensOf(label)).toEqual(expect.arrayContaining(['whitespace-nowrap', 'inline-flex', 'max-w-full']));
      expect(label.children).toHaveLength(2);
      expect(label.firstElementChild?.tagName).toBe('SPAN');
      const mark = label.querySelector('button[aria-label^="About "]');
      expect(mark).not.toBeNull();
      expect(label.lastElementChild?.contains(mark)).toBe(true);
    }
    act(() => { for (const mountedView of mounted) mountedView.root.unmount(); });
    for (const mountedView of mounted) { mountedView.cache.clear(); mountedView.container.remove(); }
    mounted.clear();
  }
}
test(coinAuditLabelsStayOnOneLine.name, coinAuditLabelsStayOnOneLine);
