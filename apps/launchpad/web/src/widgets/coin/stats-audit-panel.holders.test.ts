import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import React, { act, createElement } from 'react';
import type { Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { SdkClient, decodeV2Contract, type V2ContractTypes } from '@kindle/sdk';
import { afterAll, afterEach, beforeEach, expect, test } from 'vitest';
import { serveRecorded, v2Reads } from '@/core/test-fixtures/market-production/v2-reads';
import { queryKeys } from '@/core/query-keys';
import type { PoolSnapshot } from '@/core/market/use-pool-snapshot';

// The audit tab and the holders tab read the same coin; their figures must agree.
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
const wallet = '0x0000000000000000000000000000000000000001';
const late = '0xffffffffffffffffffffffffffffffffffffffff';

// TransferHolders' envelope and HolderEntry shape (stats-workers/internal/httpapi/pool_holders.go).
function holderPage(items: Array<{ wallet: string; balanceRaw: string }>, withShares = false): V2ContractTypes['HoldersResponse'] {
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
      items: items.map(item => ({ ...item, tokenAddress: token, share: withShares ? { numerator: item.balanceRaw, denominator: '1000000000000000' } : null })),
    },
  });
}

// riskBreakdown's producer shape (stats-workers/internal/httpapi/pool_analytics.go): the legacy swap-sender ledger,
// which never holds the bonding curve, so its holder count is one below the v2 count (fixture holderCount "2").
const riskBase = {
  coverage: 'legacy_incomplete', ownershipSource: 'swap_sender_legacy', poolAddress: pool,
  riskRating: 30, riskLevel: 'low',
  details: { holderCount: 1, top10ConcentrationPct: null, creatorHoldingsPct: null, creatorAddress: creator, hasCreatorSold: false, isNew: false, ageSeconds: 86400 },
};
let riskBody: Record<string, unknown> = { ...riskBase, riskFactors: [] };
let holders = holderPage([]);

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
const StatsAuditPanel = (await import('./stats-audit-panel')).default;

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
    if (Date.now() > deadline) throw new Error(`Condition not reached. DOM: ${document.body.textContent}`);
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
  }
}
function auditValue(view: Mounted, label: string) {
  const term = [...view.container.querySelectorAll('dt')].find(node => node.textContent === label);
  return term?.parentElement?.querySelector('dd') ?? null;
}
/** Visible text of a holders-tab share chip, without its screen-reader prefix. */
function chipValue(view: Mounted, label: string): string | null {
  const numeric = view.container.querySelector(`[data-share-chip="${label}"] [data-numeric]`);
  if (!numeric) return null;
  const spoken = numeric.querySelector('.sr-only')?.textContent ?? '';
  return (numeric.textContent ?? '').slice(spoken.length);
}
async function openAudit(view: Mounted) {
  // Audit is a section beside Stats, visible without a tab.
  expect(view.container.querySelector('[data-coin-section="audit"]'), 'Expected the Audit section').not.toBeNull();
  await waitFor(() => auditValue(view, 'Risk rating') !== null);
}

beforeEach(() => {
  replay.requests.length = 0;
  riskBody = { ...riskBase, riskFactors: [] };
  holders = holderPage([{ wallet: pool, balanceRaw: '995196593047440' }, { wallet: creator, balanceRaw: '4803406952560' }]);
});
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

async function auditFactorsAreLabelled() {
  const keys = ['very_new', 'new', 'extreme_concentration', 'high_concentration', 'creator_heavy', 'creator_significant', 'low_activity', 'few_holders', 'creator_sold', 'whale_rotation_v2'];
  riskBody = { ...riskBase, riskFactors: keys };
  const view = mount(createElement(StatsAuditPanel, { poolAddress: pool, liveStats: null }));
  await openAudit(view);
  const factors = auditValue(view, 'Factors');
  expect(factors).not.toBeNull();
  const labels = [...factors!.querySelectorAll('li')].map(item => item.textContent);
  expect(labels).toEqual([
    'Under an hour old', 'Under a day old', 'Top 10 hold over 80%', 'Top 10 hold over 50%', 'Creator holds over 50%',
    'Creator holds over 20%', 'Low activity', 'Few holders', 'Creator sold', 'Whale rotation v2',
  ]);
  expect(factors!.querySelector('.font-mono')).toBeNull();
  for (const key of keys) expect(factors!.textContent).not.toContain(key);
}
test(auditFactorsAreLabelled, auditFactorsAreLabelled);

async function auditSharesFallBackToHoldersData() {
  // The holders tab's chips on their own.
  const tab = mount(createElement(HoldersTable, { poolAddress: pool }));
  await waitFor(() => chipValue(tab, 'Top 10') !== null && chipValue(tab, 'Creator') !== null);
  const top10 = chipValue(tab, 'Top 10')!, creatorShare = chipValue(tab, 'Creator')!;
  expect(top10).toBe('0.48%');
  replay.requests.length = 0;

  // The audit alone, with a risk payload that states neither share, shows the same figures without asking for holders.
  const view = mount(createElement(StatsAuditPanel, { poolAddress: pool, liveStats: null }));
  await openAudit(view);
  expect(auditValue(view, 'Top 10 holders')?.textContent).toBe(`pass: ${top10}`);
  expect(auditValue(view, 'Creator holdings')?.textContent).toBe(`pass: ${creatorShare}`);
  expect(replay.requests.filter(request => request.includes('/holders'))).toEqual([]);

  // A share the risk payload states wins; a share neither source states reads "Not provided", never a dash.
  riskBody = { ...riskBase, riskFactors: [], details: { ...riskBase.details, top10ConcentrationPct: 60 } };
  await act(async () => {
    await view.cache.refetchQueries({ queryKey: queryKeys.tokenRisk(pool), exact: true });
    view.cache.setQueryData<PoolSnapshot>(queryKeys.poolSnapshot(pool), snapshot => snapshot?.stats ? {
      ...snapshot, stats: { ...snapshot.stats, top10HolderShareBps: null, creatorHoldingShareBps: null },
    } : snapshot);
  });
  await waitFor(() => auditValue(view, 'Top 10 holders')?.textContent === 'flagged: 60%');
  expect(auditValue(view, 'Creator holdings')?.textContent).toContain('Not provided');
  expect(auditValue(view, 'Creator holdings')?.textContent).not.toContain('—');
  expect(replay.requests.filter(request => request.includes('/holders'))).toEqual([]);
}
test(auditSharesFallBackToHoldersData, auditSharesFallBackToHoldersData);

async function auditHolderCountAgreesOrExplains() {
  const view = mount(createElement(StatsAuditPanel, { poolAddress: pool, liveStats: null }), createElement(HoldersTable, { poolAddress: pool }));
  await openAudit(view);
  await waitFor(() => view.container.querySelector('h3 [data-numeric]') !== null);
  const pill = view.container.querySelector('h3 [data-numeric]')!;
  const tabCount = pill.textContent!.slice(0, pill.textContent!.length - (pill.querySelector('.sr-only')?.textContent?.length ?? 0));
  expect(tabCount).toBe('2');
  const row = auditValue(view, 'Holders')!;
  // The audit leads with the holders tab's count and says what the risk score counted instead.
  expect(row.querySelector('[data-holder-count]')?.textContent).toBe(tabCount);
  expect(row.textContent).toContain('Risk score counted 1 wallet that bought through the curve');

  // When both sources agree, the row is the bare count.
  riskBody = { ...riskBase, riskFactors: [], details: { ...riskBase.details, holderCount: 2 } };
  await act(async () => { await view.cache.refetchQueries({ queryKey: queryKeys.tokenRisk(pool), exact: true }); });
  await waitFor(() => !auditValue(view, 'Holders')!.textContent!.includes('Risk score'));
  expect(auditValue(view, 'Holders')?.textContent).toBe('flagged: 2');
}
test(auditHolderCountAgreesOrExplains, auditHolderCountAgreesOrExplains);

async function auditHoldersNoteNeverStartsWithASeparator() {
  // The holders tab counts 2, the risk score 1: the row explains the difference in a note of its own.
  const view = mount(createElement(StatsAuditPanel, { poolAddress: pool, liveStats: null }), createElement(HoldersTable, { poolAddress: pool }));
  await openAudit(view);
  await waitFor(() => auditValue(view, 'Holders')?.textContent?.includes('Risk score counted') === true);
  const row = auditValue(view, 'Holders')!;
  expect(row.querySelector('[data-holder-count]')?.textContent).toBe('2');
  const note = row.querySelector<HTMLElement>('[data-holder-note]');
  expect(note, 'Expected the holders note as its own element').not.toBeNull();
  expect(note!.textContent).toBe('Risk score counted 1 wallet that bought through the curve');
  // Its own line in the wrapping value (13 px, muted), so no line of the row can begin with a separator.
  expect(note!.classList.contains('basis-full')).toBe(true);
  expect(note!.classList.contains('text-sm')).toBe(true);
  expect(note!.classList.contains('text-text-muted')).toBe(true);
  expect(note!.parentElement?.classList.contains('flex-wrap')).toBe(true);
  expect(row.textContent).not.toMatch(/[·•|]/);
  const walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) expect(node.textContent!.trimStart()).not.toMatch(/^[·•|]/);
}
test(auditHoldersNoteNeverStartsWithASeparator, auditHoldersNoteNeverStartsWithASeparator);

async function holderRankDoesNotFollowTheSort() {
  // Supply 1e15 raw: the curve 30%, the creator 20%, two wallets tied at 10% (ties rank by address).
  holders = holderPage([
    { wallet: late, balanceRaw: '100000000000000' },
    { wallet: creator, balanceRaw: '200000000000000' },
    { wallet, balanceRaw: '100000000000000' },
    { wallet: pool, balanceRaw: '300000000000000' },
  ], true);
  const view = mount(createElement(HoldersTable, { poolAddress: pool }));
  await waitFor(() => view.container.querySelectorAll('tbody tr').length === 4);
  const ranks = () => Object.fromEntries([...view.container.querySelectorAll('tbody tr')].map(row => [
    row.querySelector('[data-pool-badge]') ? pool : row.querySelector('a')!.getAttribute('href')!.replace('/profile/', ''),
    row.querySelector('[data-holder-rank]')!.textContent,
  ]));
  const expected = { [pool]: '1', [creator]: '2', [wallet]: '3', [late]: '4' };
  const order = () => [...view.container.querySelectorAll('tbody [data-holder-rank]')].map(node => node.textContent);
  expect(ranks()).toEqual(expected);
  expect(order()).toEqual(['1', '2', '3', '4']);
  const supplyHeader = () => [...view.container.querySelectorAll<HTMLButtonElement>('thead button')].find(node => node.textContent?.includes('% supply'))!;
  act(() => supplyHeader().click()); // % supply, descending
  expect(ranks()).toEqual(expected);
  act(() => supplyHeader().click()); // % supply, ascending
  expect(order()[order().length - 1]).toBe('1');
  expect(ranks()).toEqual(expected);
  const heldHeader = [...view.container.querySelectorAll<HTMLButtonElement>('thead button')].find(node => node.textContent?.includes('Held'))!;
  act(() => heldHeader.click()); // Held, descending
  act(() => heldHeader.click()); // Held, ascending
  expect(order()[0]).not.toBe('1');
  expect(ranks()).toEqual(expected);
}
test(holderRankDoesNotFollowTheSort, holderRankDoesNotFollowTheSort);
