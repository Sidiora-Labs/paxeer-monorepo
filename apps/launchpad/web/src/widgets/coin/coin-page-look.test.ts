import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import React, { act, createElement } from 'react';
import type { Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { SdkClient, decodeV2Contract, type V2ContractTypes } from '@kindle/sdk';
import { afterAll, afterEach, beforeEach, expect, test, vi } from 'vitest';
import { serveRecorded, v2Reads } from '@/core/test-fixtures/market-production/v2-reads';

// The coin page's header, side sections and holders tab: what is rendered, in which order, which control is present.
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
const token = v2Reads.pools.realToken;
const wire = JSON.parse(readFileSync(new URL('../../core/test-fixtures/market-production/core-api-wire.json', import.meta.url), 'utf8')) as { trades: { body: unknown } };
const allTrades = decodeV2Contract('TradesResponse', wire.trades.body);
const detail = decodeV2Contract('PoolDetailResponse', v2Reads.responses.poolDetailReal.body);
const creator = detail.data.pool.creator.toLowerCase();

function holderPage(items: Array<{ wallet: string; balanceRaw: string }>): V2ContractTypes['HoldersResponse'] {
  return decodeV2Contract('HoldersResponse', {
    ...allTrades,
    revision: '2',
    nextCursor: null,
    watermark: { ...allTrades.watermark, projectionRevision: '2' },
    data: {
      coverage: 'complete',
      excludedProtocolAddresses: [],
      exclusionPolicyVersion: 'inclusive_indexed_supply_v1',
      fromPosition: allTrades.data.items[1]!.position,
      toPosition: allTrades.data.items[0]!.position,
      items: items.map(item => ({ ...item, tokenAddress: token, share: { numerator: item.balanceRaw, denominator: '1000000000000000' } })),
    },
  });
}
const riskBody = {
  coverage: 'legacy_incomplete', ownershipSource: 'swap_sender_legacy', poolAddress: pool, riskRating: 30, riskLevel: 'low', riskFactors: [],
  details: { holderCount: 2, top10ConcentrationPct: null, creatorHoldingsPct: null, creatorAddress: creator, hasCreatorSold: false, isNew: false, ageSeconds: 86400 },
};
const holders = holderPage([{ wallet: pool, balanceRaw: '995196593047440' }, { wallet: creator, balanceRaw: '4803406952560' }]);

const replay = await serveRecorded([v2Reads.responses.poolDetailReal], (_method, url) => {
  if (url.pathname === `/v1/pools/${pool}/holders`) return { status: 200, body: holders };
  if (url.pathname === `/stats/${pool}/risk`) return { status: 200, body: riskBody };
  return { status: 404 };
});
const previousEnv = { ...process.env };
for (const name of ['DATA_API_URL', 'STATS_API_URL', 'GATEWAY_URL', 'USER_API_URL', 'METADATA_API_URL', 'PNL_API_URL', 'SOCIAL_API_URL', 'RPC_URL']) process.env[`NEXT_PUBLIC_${name}`] = replay.origin;
process.env.NEXT_PUBLIC_STREAM_ORIGIN = replay.origin.replace(/^http/, 'ws');

const { createRoot } = await import('react-dom/client');
const { MarketClientContext } = await import('@/core/market/client');
const { default: HoldersTable } = await import('./holders-table');
const { default: HoldersFilters } = await import('./holders-filters');
const StatsAuditPanel = (await import('./stats-audit-panel')).default;
const TokenHeader = (await import('./token-header')).default;
const PoolInfoCard = (await import('./pool-info-card')).default;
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
const terms = (scope: Element | null | undefined) => [...(scope?.querySelectorAll('dt') ?? [])].map(node => node.textContent);

beforeEach(() => { replay.requests.length = 0; });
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

async function headerIsOneRowWithIdentityAndFigures() {
  const view = mount(createElement(AppProviders, null, createElement(TokenHeader, { poolAddress: pool, liveStats: null, livePrice: null, now: Date.parse('2026-10-13T07:15:00.000Z') })));
  await waitFor(() => view.container.querySelector('[data-coin-header="ready"]') !== null);
  const header = view.container.querySelector('[data-coin-header="ready"]')!;
  // From lg up one row: identity at the left, the figures pushed to the right edge.
  expect(tokensOf(header)).toEqual(expect.arrayContaining(['lg:flex-row', 'lg:flex-wrap', 'lg:items-center', 'lg:justify-between']));
  const identity = header.querySelector('[data-coin-header-row="identity"]')!;
  const figures = header.querySelector('[data-coin-header-row="value"]')!;
  expect(identity.compareDocumentPosition(figures) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  // Too narrow for both: the figures wrap under the identity whole, capped at the card width, never squeezed.
  expect(tokensOf(figures)).toEqual(expect.arrayContaining(['lg:shrink-0', 'lg:max-w-full']));
  // The quiet actions follow the name on its own line: watch, share, report.
  const title = identity.querySelector('[data-coin-header-title]')!;
  expect(title.firstElementChild?.tagName).toBe('H1');
  const actions = [...title.querySelectorAll('button')].map(button => button.getAttribute('aria-label'));
  expect(actions.slice(0, 2)).toEqual(['Add to watchlist', 'Share coin link']);
  expect(actions.length).toBeGreaterThanOrEqual(3);
  // One muted line under the name: the short coin address with its copy control.
  const line = identity.querySelector('[data-coin-header-line]')!;
  expect(tokensOf(line)).toEqual(expect.arrayContaining(['text-sm', 'text-text-muted']));
  expect(line.querySelector('button[aria-label^="Copy address"]')).not.toBeNull();
  // Market cap first, 20 px bold, then sentence-case label-over-value pairs for the served figures only.
  expect(figures.firstElementChild?.getAttribute('data-figure')).toBe('market-cap');
  const headline = figures.querySelector('[data-headline="mcap"]');
  expect(tokensOf(headline)).toEqual(expect.arrayContaining(['text-lg', 'font-bold']));
  expect(terms(figures)).toEqual(['Price', 'Volume 24h', 'Holders', 'Supply']);
  for (const term of figures.querySelectorAll('dt')) expect(tokensOf(term)).toEqual(expect.arrayContaining(['text-xs', 'text-text-muted']));
  for (const value of figures.querySelectorAll('dd')) expect(value.textContent?.trim()).not.toBe('');
  // No uppercase tracked labels in the title, the muted line or the figures.
  for (const part of [title, line, figures]) expect(part.querySelector('.uppercase')).toBeNull();
}
test(headerIsOneRowWithIdentityAndFigures.name, headerIsOneRowWithIdentityAndFigures);

async function statsAndAuditAreBothSections() {
  const view = mount(createElement(StatsAuditPanel, { poolAddress: pool, liveStats: null }));
  await waitFor(() => view.container.querySelector('[data-coin-section="audit"] dd') !== null);
  // No tabs between them: two titled sections, Stats first.
  expect(view.container.querySelector('[role="tablist"]')).toBeNull();
  const titles = [...view.container.querySelectorAll('h2')].map(node => node.textContent);
  expect(titles).toEqual(['Stats', 'Audit']);
  const stats = view.container.querySelector('[data-coin-section="stats"]')!;
  // The period chips stay at the right of the "Stats" title.
  const heading = stats.querySelector('h2')!.parentElement!;
  expect(heading.querySelector('[role="radiogroup"]')).not.toBeNull();
  // One row of four label-over-value pairs, with a gain rule under the buys and a loss rule under the sells.
  const pairs = stats.querySelector('[data-stats-pairs]')!;
  expect(terms(pairs)).toEqual(['Volume', 'Buys', 'Sells', 'Net volume']);
  expect(pairs.querySelector('[data-rule="buys"]')?.className).toContain('bg-success');
  expect(pairs.querySelector('[data-rule="sells"]')?.className).toContain('bg-danger');
  // Audit: label-over-value pairs in three columns, each label with a help mark.
  const audit = view.container.querySelector('[data-coin-section="audit"]')!;
  const grid = audit.querySelector('dl')!;
  expect(tokensOf(grid)).toContain('grid-cols-3');
  const labels = [...grid.querySelectorAll('dt')];
  expect(labels.length).toBeGreaterThan(0);
  for (const label of labels) expect(label.querySelector('button[aria-label^="About "]')).not.toBeNull();
}
test(statsAndAuditAreBothSections.name, statsAndAuditAreBothSections);

async function holdersRowKeepsChipsLeftAndSearchRight() {
  const view = mount(createElement(HoldersFilters, { value: { query: '', filter: 'all' }, onChange: () => undefined, pnlReason: 'later' }));
  const row = view.container.querySelector('[data-holders-filters]')!;
  const group = row.querySelector('[role="group"]')!;
  const search = row.querySelector('input[type="search"]')!;
  expect(group.compareDocumentPosition(search) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(tokensOf(search.parentElement)).toEqual(expect.arrayContaining(['h-control-height-sm', 'ml-auto']));
  // The disabled profit filters and their note leave the row until they work.
  expect(row.querySelector('[aria-disabled="true"]')).toBeNull();
  expect(view.container.textContent).not.toContain('Profit filters are coming soon');
}
test(holdersRowKeepsChipsLeftAndSearchRight.name, holdersRowKeepsChipsLeftAndSearchRight);

async function holdersTableIsSentenceCaseWithCompactRows() {
  const view = mount(createElement(HoldersTable, { poolAddress: pool }));
  await waitFor(() => view.container.querySelectorAll('tbody tr').length === 2);
  for (const header of view.container.querySelectorAll('thead th')) {
    expect(tokensOf(header)).not.toContain('uppercase');
    expect(tokensOf(header)).toEqual(expect.arrayContaining(['text-sm', 'text-text-muted']));
  }
  for (const row of view.container.querySelectorAll('tbody tr')) {
    expect(tokensOf(row)).toContain('h-control-height-lg');
    const avatar = row.querySelector('[data-holder-avatar] > *');
    expect(avatar).not.toBeNull();
  }
}
test(holdersTableIsSentenceCaseWithCompactRows.name, holdersTableIsSentenceCaseWithCompactRows);

async function poolInformationIsASectionWithPairsThenRows() {
  const view = mount(createElement(PoolInfoCard, { poolAddress: pool, liveStats: null }, createElement('div', { 'data-probe': '' })));
  await waitFor(() => view.container.querySelector('[data-pool-pairs] dd') !== null);
  const section = view.container.querySelector('section[aria-labelledby="pool-info-title"]')!;
  // A section of the side card, not a card of its own.
  expect(tokensOf(section)).not.toContain('bg-surface-1');
  expect(terms(section.querySelector('[data-pool-pairs]'))).toEqual(['Market cap', 'Total liquidity']);
  const rows = section.querySelector('[data-pool-rows]')!;
  expect(section.querySelector('[data-pool-pairs]')!.compareDocumentPosition(rows) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  // The market cap to all-time high bar sits inside the section.
  expect(section.querySelector('[data-probe]')).not.toBeNull();
}
test(poolInformationIsASectionWithPairsThenRows.name, poolInformationIsASectionWithPairsThenRows);
