import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import React, { act, createElement } from 'react';
import type { Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { SdkClient, decodeV2Contract, type V2ContractTypes } from '@kindle/sdk';
import { afterAll, afterEach, beforeEach, expect, test } from 'vitest';
import type { PoolStats } from '@/core/market/pool-resolver';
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
let riskFails = false;

const replay = await serveRecorded([v2Reads.responses.poolDetailReal], (_method, url) => {
  if (url.pathname === `/v1/pools/${pool}/holders`) return { status: 200, body: holders };
  if (url.pathname === `/stats/${pool}/risk`) return riskFails ? { status: 503 } : { status: 200, body: riskBody };
  return { status: 404 };
});
const previousEnv = { ...process.env };
for (const name of ['DATA_API_URL', 'STATS_API_URL', 'GATEWAY_URL', 'USER_API_URL', 'METADATA_API_URL', 'PNL_API_URL', 'SOCIAL_API_URL', 'RPC_URL']) process.env[`NEXT_PUBLIC_${name}`] = replay.origin;
process.env.NEXT_PUBLIC_STREAM_ORIGIN = replay.origin.replace(/^http/, 'ws');

const { createRoot } = await import('react-dom/client');
const { MarketClientContext } = await import('@/core/market/client');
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
async function openAudit(view: Mounted) {
  // Audit is a section beside Stats, visible without a tab.
  expect(view.container.querySelector('[data-coin-section="audit"]'), 'Expected the Audit section').not.toBeNull();
  await waitFor(() => auditValue(view, 'Risk rating') !== null);
}

beforeEach(() => {
  replay.requests.length = 0;
  riskFails = false;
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


const riskReads = () => replay.requests.filter(request => request.includes('/risk')).length;
const pause = (ms: number) => act(async () => { await new Promise(resolve => setTimeout(resolve, ms)); });
const holdersShown = (view: Mounted) => auditValue(view, 'Holders')?.querySelector('[data-holder-count]')?.textContent;
function frame(view: Mounted, step: number, holderCount: string, top10: string): PoolStats {
  const served = view.cache.getQueryData<PoolSnapshot>(queryKeys.poolSnapshot(pool))!.stats!;
  return { ...served, holderCount, top10HolderShareBps: Number(top10), circulationModel: 'supply_minus_pool_reserve_v1', totalSupplyRaw: '1000', circulatingSupplyRaw: '1000', watermark: { ...served.watermark, height: String(BigInt(served.watermark.height) + BigInt(step)) } } as PoolStats;
}
function show(view: Mounted, liveStats: PoolStats | null) {
  const streamOrigin = replay.origin.replace(/^http/, 'ws');
  const client = clients.get(view) ?? new SdkClient({ apiOrigin: replay.origin, identityOrigin: replay.origin, mediaOrigin: replay.origin, streamOrigin, approvedStreamOrigins: [streamOrigin], production: false });
  clients.set(view, client);
  act(() => view.root.render(createElement(QueryClientProvider, { client: view.cache }, createElement(MarketClientContext.Provider, { value: client }, createElement(StatsAuditPanel, { poolAddress: pool, liveStats })))));
}
const clients = new Map<Mounted, SdkClient>();
async function opened() {
  const view = mount(createElement(StatsAuditPanel, { poolAddress: pool, liveStats: null }));
  await openAudit(view);
  await waitFor(() => holdersShown(view) === '2');
  return view;
}
const withHolders = (count: number) => ({ ...riskBase, riskFactors: [], details: { ...riskBase.details, holderCount: count } });

test('a1 the live figures show at once', async () => {
  const view = await opened();
  show(view, frame(view, 10, '7', '1500'));
  expect(holdersShown(view)).toBe('7');
  expect(auditValue(view, 'Top 10 holders')?.textContent).toBe('pass: 15%');
}, 30_000);

test('a2 the risk answer is read again after a newer block, the old one stays meanwhile', async () => {
  const view = await opened();
  riskBody = withHolders(6);
  show(view, frame(view, 10, '7', '1500'));
  const deadline = Date.now() + 14_000;
  while (!auditValue(view, 'Holders')?.textContent?.includes('counted 6 wallets')) {
    expect(auditValue(view, 'Risk rating'), 'the old answer stays').not.toBeNull();
    if (Date.now() > deadline) throw new Error(`risk not read again: ${auditValue(view, 'Holders')?.textContent}`);
    await pause(20);
  }
}, 30_000);

test('a3 twenty frames: few reads, the last change not lost', async () => {
  const view = await opened();
  const before = riskReads();
  for (let step = 1; step <= 20; step += 1) {
    riskBody = withHolders(step + 1);
    show(view, frame(view, step, String(step + 2), '1500'));
    await pause(50);
  }
  await pause(13_000);
  expect(auditValue(view, 'Holders')?.textContent).toContain('counted 21 wallets');
  expect(riskReads() - before).toBeLessThanOrEqual(3);
  expect(riskReads() - before).toBeGreaterThanOrEqual(1);
}, 40_000);

test('a4 the same block again asks nothing', async () => {
  const view = await opened();
  show(view, frame(view, 0, '2', '48'));
  await pause(200);
  const before = riskReads();
  for (let turn = 0; turn < 5; turn += 1) { show(view, frame(view, 0, '2', '48')); await pause(50); }
  await pause(11_000);
  expect(riskReads()).toBe(before);
}, 30_000);

test('a5 a failed reread keeps the answer', async () => {
  const view = await opened();
  riskFails = true;
  const before = riskReads();
  show(view, frame(view, 10, '7', '1500'));
  await pause(12_500);
  expect(riskReads()).toBeGreaterThan(before);
  expect(auditValue(view, 'Risk rating')?.textContent).toContain('30');
  expect(holdersShown(view)).toBe('7');
}, 30_000);

test('a6 nothing is read after the page is left', async () => {
  const view = await opened();
  show(view, frame(view, 10, '7', '1500'));
  await pause(100);
  act(() => view.root.unmount());
  mounted.delete(view); view.container.remove();
  const before = riskReads();
  await pause(12_000);
  expect(riskReads()).toBe(before);
}, 30_000);
