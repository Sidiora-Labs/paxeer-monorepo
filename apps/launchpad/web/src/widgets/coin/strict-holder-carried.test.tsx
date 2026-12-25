// A statistics frame may carry the holder fields of the frame before it: the count must not go back until the true set comes.
import { createRequire } from 'node:module';
import React, { act } from 'react';
import type { Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { decodeV2Contract } from '@kindle/sdk';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { PoolSnapshot, PoolStats } from '@/core/market/pool-resolver';
import type { Preview } from '@/page-modules/token/trade-preview';
import * as holdersRead from '@/core/market/use-holders';
import * as identitiesRead from '@/core/market/use-wallet-identities';
import { useEarlyHolderCount } from '@/core/market/use-early-holder-count';
import { queryKeys } from '@/core/query-keys';
import { v2Reads } from '@/core/test-fixtures/market-production/v2-reads';
import HoldersTable, { HolderStatsContext } from './holders-table';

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
const stats = (height: number, holderCount: number, coins = 1000, revision = String(height)) => ({ ...detail.stats, holderCount: String(holderCount), circulatingSupplyRaw: String(coins * 1e6), spotPriceWad: '1000000000000000000', watermark: { ...detail.stats!.watermark, height: String(height), projectionRevision: revision } }) as unknown as PoolStats;
const none: Preview[] = [];
const rows3: [string, number][] = [[pool, 900], [w(1), 60], [w(2), 40]];
let root: Root, box: HTMLElement, client: QueryClient, seen: (number | null)[], renders = 0;
const key = (at = pool) => queryKeys.holders('', at, null);

beforeEach(() => {
  vi.useFakeTimers(); seen = []; renders = 0;
  vi.spyOn(holdersRead, 'useHolders').mockImplementation(((at: string) => {
    const data = client.getQueryData(key(at.toLowerCase()));
    return data ? { state: 'ready', data } : { state: 'loading' };
  }) as unknown as typeof holdersRead.useHolders);
  vi.spyOn(identitiesRead, 'useWalletIdentities').mockReturnValue({ identities: {}, isPending: false, label: () => '' });
  client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: false } } });
  client.setQueryData(queryKeys.poolSnapshot(pool), {
    pool: { chainId: '125', poolAddress: pool, tokenAddress: detail.token.address },
    token: { ...detail.token, decimals: 6, decimalsQuality: 'verified', totalSupplyRaw: '1000000000', supplyQuality: 'verified' },
    stats: stats(100, 3), metadata: null, creator: null, createdAt: null, generatedAt: response.generatedAt, resolvedBy: 'detail',
    unavailable: { stats: null, metadata: null, registry: null },
  } as unknown as PoolSnapshot);
  client.setQueryData(key(), page('100', rows3));
  box = document.createElement('div'); document.body.append(box); root = createRoot(box);
});
afterEach(() => { act(() => root.unmount()); box.remove(); client.clear(); vi.restoreAllMocks(); vi.useRealTimers(); });

function Coin({ at, live, previews, table, enabled }: { at: string; live: PoolStats; previews: readonly Preview[]; table: boolean; enabled: boolean }) {
  const early = useEarlyHolderCount({ pool: at, liveStats: live, previews, enabled });
  renders += 1;
  // What was drawn, not what a pass of the function returned: a pass React throws away is never seen.
  React.useLayoutEffect(() => { if (seen.at(-1) !== early.count) seen.push(early.count); });
  return table ? <HolderStatsContext.Provider value={live}><HoldersTable poolAddress={at} previews={previews} earlyEnabled={enabled} earlyHolder={early} /></HolderStatsContext.Provider> : null;
}
const show = (live: PoolStats, previews: readonly Preview[], { at = pool, table = false, enabled = true } = {}) =>
  act(() => root.render(<QueryClientProvider client={client}><Coin at={at} live={live} previews={previews} table={table} enabled={enabled} /></QueryClientProvider>));
const wait = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
const held = () => [...box.querySelectorAll('tbody tr')].map(tr => tr.querySelector('td[data-numeric]')?.textContent);

const buy = (height: number, n: number, coins = 5) => trade(height, w(n), 'buy', coins);
const list = (height: string, rows: [string, number][], next: string | null = null) => { act(() => { client.setQueryData(key(), page(height, rows, next)); }); wait(10); };

test('k1 a buy by a new holder: the carried frame does not take it back', () => {
  const t = buy(101, 3);
  show(stats(100, 3), none); show(stats(100, 3), [t]);
  show(stats(101, 3, 1000, '101a'), [t]); show(stats(101, 3, 1000, '101a'), none); wait(1_000);
  show(stats(101, 4, 1005, '101b'), none); wait(60_000);
  expect(seen).toEqual([3, 4]);
});
test('k2 a sale of everything: the same', () => {
  const t = trade(101, w(2), 'sell', 40);
  show(stats(100, 3), none); show(stats(100, 3), [t]);
  show(stats(101, 3, 1000, '101a'), [t]); show(stats(101, 3, 1000, '101a'), none); wait(1_000);
  show(stats(101, 2, 960, '101b'), none); wait(60_000);
  expect(seen).toEqual([3, 2]);
});
test('k3 two new holders, a frame at the second block holds the first only', () => {
  const a = buy(101, 3), b = buy(102, 4, 7);
  show(stats(100, 3), none); show(stats(100, 3), [a]); show(stats(100, 3), [a, b]);
  show(stats(102, 4, 1005, '102a'), [a, b]); wait(1_000);
  show(stats(102, 5, 1012, '102b'), [a, b]); wait(60_000);
  expect(seen).toEqual([3, 4, 5]);
});
test('k3b two new holders, frame by frame, each carried first', () => {
  const a = buy(101, 3), b = buy(102, 4, 7);
  show(stats(100, 3), none); show(stats(100, 3), [a]); show(stats(100, 3), [a, b]);
  show(stats(101, 3, 1000, '101a'), [a, b]); wait(500); show(stats(101, 4, 1005, '101b'), [a, b]); wait(500);
  show(stats(102, 4, 1005, '102a'), [a, b]); wait(500); show(stats(102, 5, 1012, '102b'), none); wait(60_000);
  expect(seen).toEqual([3, 4, 5]);
});
test('k3c two sales of everything, a frame at the second block holds the first only', () => {
  const a = trade(101, w(2), 'sell', 40), b = trade(102, w(1), 'sell', 60);
  show(stats(100, 3), none); show(stats(100, 3), [a, b]);
  show(stats(102, 2, 960, '102a'), [a, b]); wait(1_000);
  show(stats(102, 1, 900, '102b'), none); wait(60_000);
  expect(seen).toEqual([3, 1]);
});
test('k4 no second frame: after ten seconds the served figure', () => {
  const t = buy(101, 3);
  show(stats(100, 3), none); show(stats(100, 3), [t]); show(stats(101, 3, 1000, '101a'), [t]);
  wait(9_000); expect(seen).toEqual([3, 4]);
  wait(1_500); expect(seen).toEqual([3, 4, 3]);
});
test('k5 a trade without an early row makes the sum another one: the served figure at once', () => {
  const t = buy(101, 3);
  show(stats(100, 3), none); show(stats(100, 3), [t]); show(stats(101, 6, 1100, '101a'), [t]); wait(100);
  expect(seen).toEqual([3, 4, 6]);
});
test('k6 another coin in between: clean', () => {
  const t = buy(101, 3);
  show(stats(100, 3), none); show(stats(100, 3), [t]); show(stats(101, 3, 1000, '101a'), [t]);
  client.setQueryData(key(other), page('100', [[other, 900], [w(1), 100]]));
  seen = []; show(stats(101, 2, 500), none, { at: other }); wait(1_000); expect(seen).toEqual([2]);
  seen = []; show(stats(102, 4, 1005), none); wait(60_000); expect(seen).toEqual([4]);
});
test('k7 a list with more pages: the served figure, before and after', () => {
  list('100', rows3, 'next');
  const t = buy(101, 9);
  show(stats(100, 300), none); show(stats(100, 300), [t]);
  show(stats(101, 300, 1000, '101a'), [t]); show(stats(101, 301, 1005, '101b'), [t]); wait(60_000);
  expect(seen).toEqual([300, 301]);
});
test('k8 the early trade comes after its true frame, or between the two', () => {
  show(stats(100, 3), none); show(stats(101, 4, 1005), none); show(stats(101, 4, 1005), [buy(101, 3)]); wait(60_000);
  expect(seen).toEqual([3, 4]);
  seen = []; show(stats(102, 4, 1005, '102a'), none); show(stats(102, 4, 1005, '102a'), [buy(102, 4, 7)]);
  show(stats(102, 5, 1012, '102b'), none); wait(60_000);
  expect([[4, 5]]).toContainEqual(seen);
});
test('k9 the list is read again between the two frames, at the new block and at the old one', () => {
  const t = buy(101, 3);
  show(stats(100, 3), none); show(stats(100, 3), [t]); show(stats(101, 3, 1000, '101a'), [t]);
  list('100', rows3); list('101', [...rows3, [w(3), 5]]);
  show(stats(101, 4, 1005, '101b'), none); wait(60_000);
  expect(seen).toEqual([3, 4]);
});
test('k10 blocks without a trade carry the old set on: it holds until the true one', () => {
  const t = buy(101, 3);
  show(stats(100, 3), none); show(stats(100, 3), [t]);
  for (let h = 101; h < 110; h++) { show(stats(h, 3), none); wait(300); }
  show(stats(110, 4, 1005), none); wait(60_000);
  expect(seen).toEqual([3, 4]);
});
test('k11 the next trade after a finished one starts from the new set', () => {
  const a = buy(101, 3), b = trade(140, w(2), 'sell', 40);
  show(stats(100, 3), none); show(stats(100, 3), [a]); show(stats(101, 3, 1000, '101a'), [a]); show(stats(101, 4, 1005, '101b'), none);
  list('101', [...rows3, [w(3), 5]]); wait(12_000);
  show(stats(139, 4, 1005), none); show(stats(139, 4, 1005), [b]); show(stats(140, 4, 1005, '140a'), [b]); wait(800);
  show(stats(140, 3, 965, '140b'), none); wait(60_000);
  expect(seen).toEqual([3, 4, 3]);
});
test('k12 the rows of the table do not go back either', () => {
  const t = trade(101, w(2), 'sell', 40);
  show(stats(100, 3), none, { table: true }); show(stats(100, 3), [t], { table: true }); expect(held()).toEqual(['940', '60']);
  show(stats(101, 3, 1000, '101a'), [t], { table: true }); expect(held()).toEqual(['940', '60']);
  show(stats(101, 3, 1000, '101a'), none, { table: true }); wait(900); expect(held()).toEqual(['940', '60']);
  show(stats(101, 2, 960, '101b'), none, { table: true }); wait(900); expect(held()).toEqual(['940', '60']);
  expect(seen).toEqual([3, 2]);
});
test('k13 no list yet: a further buy and a part sale of a holder never move the count', () => {
  client.removeQueries({ queryKey: key() });
  const a = buy(101, 1), b = trade(102, w(2), 'sell', 10);
  show(stats(100, 3), none); show(stats(100, 3), [a]); show(stats(100, 3), [a, b]); wait(300);
  list('100', rows3); show(stats(102, 3, 1000, '102a'), [a, b]); wait(800);
  show(stats(102, 3, 995, '102b'), none); wait(60_000);
  expect(seen).toEqual([3]);
});
test('k14 no list yet: a new holder counts when the list is there, and stays', () => {
  client.removeQueries({ queryKey: key() });
  const t = buy(101, 3);
  show(stats(100, 3), none); show(stats(100, 3), [t]); wait(300); expect(seen).toEqual([3]);
  list('100', rows3); expect(seen).toEqual([3, 4]);
  show(stats(101, 3, 1000, '101a'), [t]); wait(800); show(stats(101, 4, 1005, '101b'), none); wait(60_000);
  expect(seen).toEqual([3, 4]);
});
test('k15 frames without a circulating supply, no list: the served figure', () => {
  client.removeQueries({ queryKey: key() });
  const bare = (height: number, count: number) => ({ ...stats(height, count), circulatingSupplyRaw: null }) as unknown as PoolStats;
  const t = buy(101, 3);
  show(bare(100, 3), none); show(bare(100, 3), [t]); show(bare(101, 4), [t]); wait(60_000);
  expect(seen).toEqual([3, 4]);
});
test('k16 frames without a circulating supply, with the list: once up, not above', () => {
  const bare = (height: number, count: number) => ({ ...stats(height, count), circulatingSupplyRaw: null }) as unknown as PoolStats;
  const t = buy(101, 3);
  show(bare(100, 3), none); show(bare(100, 3), [t]); show(bare(101, 4), [t]); wait(60_000);
  expect(seen).toEqual([3, 4]);
});
test('k17 no list at all, the frames pass by: the served figure and never a guess', () => {
  client.removeQueries({ queryKey: key() });
  const a = buy(101, 1), b = trade(102, w(2), 'sell', 10);
  show(stats(100, 3), none); show(stats(100, 3), [a]); show(stats(101, 3, 1000, '101a'), [a]); wait(500); show(stats(101, 3, 1005, '101b'), [a]);
  show(stats(101, 3, 1005, '101b'), [a, b]); show(stats(102, 3, 1005, '102a'), [a, b]); wait(500); show(stats(102, 3, 995, '102b'), none); wait(60_000);
  expect(seen).toEqual([3]);
});
