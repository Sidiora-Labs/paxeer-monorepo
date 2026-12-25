// The open Holders tab beside the shared count: the list is read again after every newer block, by one row of reads.
import { createRequire } from 'node:module';
import React, { act } from 'react';
import type { Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { decodeV2Contract } from '@kindle/sdk';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { PoolSnapshot, PoolStats } from '@/core/market/pool-resolver';
import type { Preview } from '@/page-modules/token/trade-preview';
import type * as holdersRead from '@/core/market/use-holders';
import * as identitiesRead from '@/core/market/use-wallet-identities';
import { useEarlyHolderCount } from '@/core/market/use-early-holder-count';
import { queryKeys } from '@/core/query-keys';
import { v2Reads } from '@/core/test-fixtures/market-production/v2-reads';
import HoldersTable, { HolderStatsContext } from './holders-table';

const fixture = vi.hoisted(() => ({ reads: 0, answers: [] as unknown[], last: null as unknown, client: { config: { apiOrigin: 'https://stats.test' } } }));
vi.mock('@/core/market/client', async original => ({ ...(await original<object>()), browserStatsClient: () => fixture.client }));
vi.mock('@/core/market/holders-reader', async original => ({ ...(await original<object>()), readHoldersPage: async () => {
  fixture.reads += 1;
  await new Promise(resolve => setTimeout(resolve, 80));
  if (fixture.answers.length) fixture.last = fixture.answers.shift();
  return fixture.last;
} }));

const { JSDOM } = createRequire(import.meta.url)('jsdom') as typeof import('jsdom');
const dom = new JSDOM('<!doctype html><body></body>', { url: 'https://launchpad.paxeer.app/', pretendToBeVisual: true });
vi.stubGlobal('window', dom.window); vi.stubGlobal('self', dom.window); vi.stubGlobal('document', dom.window.document);
for (const name of ['HTMLElement', 'Element', 'Node', 'Event', 'HTMLIFrameElement', 'MutationObserver'] as const) vi.stubGlobal(name, dom.window[name]);
const { createRoot } = await import('react-dom/client');
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const response = decodeV2Contract('PoolDetailResponse', v2Reads.responses.poolDetailReal.body);
const detail = response.data;
const pool = detail.pool.poolAddress.toLowerCase();
const other = `0x${'ab'.repeat(20)}`;
const w = (n: number) => `0x${n.toString(16).padStart(40, '0')}`;

function page(height: string, rows: [string, number][], nextCursor: string | null = null): holdersRead.HoldersPage {
  const items = rows.map(([wallet, coins]) => ({ wallet, tokenAddress: detail.token.address, balanceRaw: String(coins * 1e6), share: { numerator: String(coins * 1e6), denominator: '1000000000' } }));
  return { rows: items, canonical: null, legacyShare: null, legacySource: null, nextCursor,
    response: { data: { items, coverage: nextCursor ? 'partial' : 'complete' }, watermark: { height, chainId: '125' }, revision: height, nextCursor } } as unknown as holdersRead.HoldersPage;
}
function trade(height: number, sender: string, side: 'buy' | 'sell', coins: number, at = pool): Preview {
  return { provisional: true, sequence: String(height), priceWad: '1', ordinal: '0', globalIndex: '', poolAddress: at, sender, side, tokenAmountRaw: String(coins * 1e6), usdlAmountRaw: '1', recipient: null, recipientAttribution: 'unavailable',
    position: { chainId: '125', transactionHash: `0x${height.toString(16).padStart(64, '0')}`, height: String(height), transactionIndex: '0', logIndex: '0' } } as Preview;
}
const stats = (height: number, holderCount: number) => ({ ...detail.stats, holderCount: String(holderCount), spotPriceWad: '1000000000000000000', watermark: { ...detail.stats!.watermark, height: String(height), projectionRevision: String(height) } }) as unknown as PoolStats;
const none: Preview[] = [];
const rows3: [string, number][] = [[pool, 900], [w(1), 60], [w(2), 40]];
let root: Root, box: HTMLElement, client: QueryClient, seen: (number | null)[];
const key = queryKeys.holders('https://stats.test', pool, null);

beforeEach(() => {
  vi.useFakeTimers(); seen = []; fixture.reads = 0; fixture.answers = [];
  vi.spyOn(identitiesRead, 'useWalletIdentities').mockReturnValue({ identities: {}, isPending: false, label: () => '' });
  client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: false } } });
  client.setQueryData(queryKeys.poolSnapshot(pool), {
    pool: { chainId: '125', poolAddress: pool, tokenAddress: detail.token.address },
    token: { ...detail.token, decimals: 6, decimalsQuality: 'verified', totalSupplyRaw: '1000000000', supplyQuality: 'verified' },
    stats: stats(100, 3), metadata: null, creator: null, createdAt: null, generatedAt: response.generatedAt, resolvedBy: 'detail',
    unavailable: { stats: null, metadata: null, registry: null },
  } as unknown as PoolSnapshot);
  fixture.last = page('100', rows3);
  client.setQueryData(key, fixture.last);
  box = document.createElement('div'); document.body.append(box); root = createRoot(box);
});
afterEach(() => { act(() => root.unmount()); box.remove(); client.clear(); vi.restoreAllMocks(); vi.useRealTimers(); });

function Coin({ live, previews, table }: { live: PoolStats; previews: readonly Preview[]; table: boolean }) {
  const early = useEarlyHolderCount({ pool, liveStats: live, previews, enabled: true });
  if (seen.at(-1) !== early.count) seen.push(early.count);
  return table ? <HolderStatsContext.Provider value={live}><HoldersTable poolAddress={pool} previews={previews} earlyEnabled earlyHolder={early} /></HolderStatsContext.Provider> : null;
}
const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const show = async (live: PoolStats, previews: readonly Preview[], table = true) => {
  act(() => root.render(<QueryClientProvider client={client}><Coin live={live} previews={previews} table={table} /></QueryClientProvider>));
  await wait(1);
};
const held = () => [...box.querySelectorAll('tbody tr')].map(tr => tr.querySelector('td[data-numeric]')?.textContent);
const sale = trade(101, w(2), 'sell', 40);
const after = page('101', [[pool, 940], [w(1), 60]]);

test('o1 a trade without an early row: the open list is read again after its statistics', async () => {
  await show(stats(100, 3), none); await wait(1_000); fixture.reads = 0;
  fixture.answers = [after];
  await show(stats(101, 2), none); await wait(3_000);
  expect(fixture.reads).toBe(1); expect(held()).toEqual(['940', '60']);
});
test('o2 a sale of everything with its early row: moves at once, stays, and the served list takes over', async () => {
  await show(stats(100, 3), none); await wait(1_000);
  await show(stats(100, 3), [sale]); expect(held()).toEqual(['940', '60']); await wait(5_000);
  fixture.answers = [after]; fixture.reads = 0;
  await show(stats(101, 2), [sale]); await wait(500); await show(stats(101, 2), none);
  await wait(3_000); expect(fixture.reads).toBe(1);
  await wait(120_000); expect(held()).toEqual(['940', '60']); expect(seen).toEqual([3, 2]);
});
test('o3 the list answers late: one row of reads, ended by the first answer that has the block', async () => {
  await show(stats(100, 3), none); await wait(1_000); fixture.reads = 0;
  fixture.answers = [page('100', rows3), page('100', rows3), after];
  await show(stats(101, 2), none); await wait(60_000);
  expect(fixture.reads).toBe(3); expect(held()).toEqual(['940', '60']);
});
test('o4 an early row alone starts at most one read of the open list', async () => {
  await show(stats(100, 3), none); await wait(1_000); fixture.reads = 0;
  await show(stats(100, 3), [sale]); await wait(20_000);
  expect(fixture.reads).toBeLessThanOrEqual(1); expect(held()).toEqual(['940', '60']);
});
test('o5 closed tab: nothing is read without an early row, one read when the list is missing', async () => {
  client.removeQueries({ queryKey: key });
  await show(stats(100, 3), none, false); await show(stats(101, 3), none, false); await wait(20_000);
  expect(fixture.reads).toBe(0);
  fixture.last = page('101', rows3);
  await show(stats(101, 3), [trade(102, w(2), 'sell', 40)], false); await wait(20_000);
  expect(fixture.reads).toBe(1); expect(seen).toEqual([3, 2]);
});
test('o6 the tab opened after a trade shows the newer list', async () => {
  await show(stats(100, 3), none, false); await show(stats(101, 2), none, false); await wait(1_000);
  fixture.answers = [after];
  await show(stats(101, 2), none, true); await wait(3_000);
  expect(held()).toEqual(['940', '60']);
});
