// One holder count for the header, the tab and the audit: early trades move it, the served figure takes it over, it never steps back.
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
const stats = (height: number, holderCount: number) => ({ ...detail.stats, holderCount: String(holderCount), spotPriceWad: '1000000000000000000', watermark: { ...detail.stats!.watermark, height: String(height), projectionRevision: String(height) } }) as unknown as PoolStats;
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
  if (seen.at(-1) !== early.count) seen.push(early.count);
  return table ? <HolderStatsContext.Provider value={live}><HoldersTable poolAddress={at} previews={previews} earlyEnabled={enabled} earlyHolder={early} /></HolderStatsContext.Provider> : null;
}
const show = (live: PoolStats, previews: readonly Preview[], { at = pool, table = false, enabled = true } = {}) =>
  act(() => root.render(<QueryClientProvider client={client}><Coin at={at} live={live} previews={previews} table={table} enabled={enabled} /></QueryClientProvider>));
const wait = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
const held = () => [...box.querySelectorAll('tbody tr')].map(tr => tr.querySelector('td[data-numeric]')?.textContent);

test('c1 a sale of everything: 3, 2, and the served 2 takes over', () => {
  const sale = trade(101, w(2), 'sell', 40);
  show(stats(100, 3), none); show(stats(100, 3), [sale]);
  show(stats(101, 2), [sale]); show(stats(101, 2), none); wait(60_000);
  expect(seen).toEqual([3, 2]);
});
test('c2 a new wallet counts once, a further buy of a holder not at all', () => {
  show(stats(100, 3), none); show(stats(100, 3), [trade(101, w(3), 'buy', 5)]);
  show(stats(100, 3), [trade(101, w(3), 'buy', 5), trade(102, w(1), 'buy', 5)]);
  expect(seen).toEqual([3, 4]);
});
test('c3 an old answer never decides: the served figure stands until the list is read again', () => {
  client.setQueryData(key(), page('90', rows3));
  show(stats(100, 5), none); show(stats(100, 5), [trade(101, w(9), 'buy', 5)]);
  expect(seen).toEqual([5]);
  act(() => { client.setQueryData(key(), page('100', [...rows3, [w(4), 1], [w(5), 1]])); });
  wait(10);
  expect(seen).toEqual([5, 6]);
});
test('c4 the stream lets the trade go before it is served: it stays, and a trade that never arrives leaves after 30 s', () => {
  show(stats(100, 3), [trade(101, w(3), 'buy', 5)]); show(stats(100, 3), none);
  wait(29_000); expect(seen.at(-1)).toBe(4);
  wait(1_500); expect(seen.at(-1)).toBe(3);
});
test('c5 another coin starts clean, its trades never count here', () => {
  show(stats(100, 3), [trade(101, w(3), 'buy', 5), trade(101, w(7), 'buy', 5, other)]); expect(seen.at(-1)).toBe(4);
  client.setQueryData(key(other), page('100', [[other, 900], [w(1), 100]]));
  seen = []; show(stats(100, 2), none, { at: other }); wait(1_000);
  expect(seen).toEqual([2]);
  seen = []; show(stats(100, 3), none); wait(1_000);
  expect(seen).toEqual([3]);
});
test('c6 more pages than are loaded: the served figure', () => {
  client.setQueryData(key(), page('100', rows3, 'next'));
  show(stats(100, 300), none); show(stats(100, 300), [trade(101, w(9), 'sell', 5)]);
  expect(seen).toEqual([300]);
});
test('c7 switched off: the served figure', () => {
  show(stats(100, 3), [trade(101, w(3), 'buy', 5)], { enabled: false }); expect(seen).toEqual([3]);
});
test('c8 the statistics arrive before the list: the rows do not go back', () => {
  const sale = trade(101, w(2), 'sell', 40);
  show(stats(100, 3), none, { table: true }); expect(held()).toEqual(['900', '60', '40']);
  show(stats(100, 3), [sale], { table: true }); expect(held()).toEqual(['940', '60']);
  show(stats(101, 2), [sale], { table: true }); expect(held()).toEqual(['940', '60']);
  show(stats(101, 2), none, { table: true }); wait(5_000); expect(held()).toEqual(['940', '60']);
  act(() => { client.setQueryData(key(), page('101', [[pool, 940], [w(1), 60]])); });
  show(stats(101, 2), none, { table: true }); wait(60_000); expect(held()).toEqual(['940', '60']);
  expect(seen).toEqual([3, 2]);
});
test('c9 the early trade comes after its statistics: the rows still move at once', () => {
  show(stats(101, 2), none, { table: true });
  show(stats(101, 2), [trade(101, w(2), 'sell', 40)], { table: true });
  expect(held()).toEqual(['940', '60']); expect(seen).toEqual([2]);
});
test('c10 other reads of the page do not draw it again', () => {
  show(stats(100, 3), [trade(101, w(3), 'buy', 5)]); const before = renders;
  for (let i = 0; i < 20; i++) act(() => { client.setQueryData(['something', 'else'], i); });
  expect(renders - before).toBeLessThanOrEqual(1);
});
test('c11 without an early trade the holders are not asked for', () => {
  vi.mocked(holdersRead.useHolders).mockClear();
  show(stats(100, 3), none); show(stats(101, 3), none);
  expect(vi.mocked(holdersRead.useHolders).mock.calls.filter(call => (call[4] as { enabled?: boolean } | undefined)?.enabled !== false && call[0] !== null)).toEqual([]);
});
