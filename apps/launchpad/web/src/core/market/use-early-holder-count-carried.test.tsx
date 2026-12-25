import { createRequire } from 'node:module';
import React, { act } from 'react';
import type { Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { PoolStats } from './pool-resolver';
import type { Preview } from '@/page-modules/token/trade-preview';
import * as holdersRead from './use-holders';
import { queryKeys } from '@/core/query-keys';
import { useEarlyHolderCount } from './use-early-holder-count';

const { JSDOM } = createRequire(import.meta.url)('jsdom') as typeof import('jsdom');
const dom = new JSDOM('<!doctype html><body></body>', { url: 'https://launchpad.paxeer.app/', pretendToBeVisual: true });
vi.stubGlobal('window', dom.window); vi.stubGlobal('self', dom.window); vi.stubGlobal('document', dom.window.document);
for (const name of ['HTMLElement', 'Element', 'Node', 'Event', 'HTMLIFrameElement', 'MutationObserver'] as const) vi.stubGlobal(name, dom.window[name]);
const { createRoot } = await import('react-dom/client');
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const pool = '0xf75c73290060c73a321e7ec6b18c070fcf02fb55';
const other = '0xabababababababababababababababababababab';
const w = (n: number) => `0x${n.toString(16).padStart(40, '0')}`;
const stats = (height: number, holderCount: number, circulating = 1000, at = pool) => ({
  poolAddress: at, holderCount: String(holderCount), circulatingSupplyRaw: String(circulating), totalSupplyRaw: '1000000',
  circulationModel: 'supply_minus_pool_reserve_v1', watermark: { chainId: '125', height: String(height), projectionRevision: String(height), integrity: 'healthy' },
}) as unknown as PoolStats;
function trade(height: number, sender: string, side: 'buy' | 'sell', amount = 10, at = pool): Preview {
  return { provisional: true, sequence: String(height), priceWad: '1', ordinal: '0', globalIndex: '', poolAddress: at, sender, side,
    tokenAmountRaw: String(amount), usdlAmountRaw: '1', recipient: null, recipientAttribution: 'unavailable',
    position: { chainId: '125', transactionHash: `0x${height.toString(16).padStart(64, '0')}`, height: String(height), transactionIndex: '0', logIndex: '0' } } as Preview;
}
function page(height: string, rows: readonly [string, number][]): holdersRead.HoldersPage {
  const items = rows.map(([wallet, balance]) => ({ wallet, tokenAddress: '', balanceRaw: String(balance), share: { numerator: String(balance), denominator: '1000' } }));
  return { rows: items, canonical: null, legacyShare: null, legacySource: null, nextCursor: null,
    response: { data: { items, coverage: 'complete' }, watermark: { height, chainId: '125' }, revision: height, nextCursor: null } } as unknown as holdersRead.HoldersPage;
}

let root: Root, box: HTMLElement, client: QueryClient, seen: (number | null)[];
const key = (at = pool) => queryKeys.holders('', at, null);
beforeEach(() => {
  vi.useFakeTimers(); seen = [];
  client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: false } } });
  vi.spyOn(holdersRead, 'useHolders').mockReturnValue({ state: 'loading' } as ReturnType<typeof holdersRead.useHolders>);
  box = document.createElement('div'); document.body.append(box); root = createRoot(box);
});
afterEach(() => { act(() => root.unmount()); box.remove(); client.clear(); vi.restoreAllMocks(); vi.useRealTimers(); });

function Coin({ live, previews, at = pool }: { live: PoolStats; previews: readonly Preview[]; at?: string }) {
  const early = useEarlyHolderCount({ pool: at, liveStats: live, previews, enabled: true });
  if (seen.at(-1) !== early.count) seen.push(early.count);
  return null;
}
function show(live: PoolStats, previews: readonly Preview[] = [], at = pool) {
  act(() => root.render(<QueryClientProvider client={client}><Coin live={live} previews={previews} at={at} /></QueryClientProvider>));
}
function tick(ms: number) { act(() => { vi.advanceTimersByTime(ms); }); }
function seedList(count: number, extra: readonly [string, number][] = [], at = pool) {
  const rows = [...extra];
  const used = new Set(rows.map(([wallet]) => wallet.toLowerCase()));
  if (!used.has(at.toLowerCase())) rows.unshift([at, 1_000]);
  for (let index = 1; rows.length < count; index += 1) {
    const wallet = w(index + 10);
    if (used.has(wallet)) continue;
    used.add(wallet);
    rows.push([wallet, 100]);
  }
  client.setQueryData(key(at), page('100', rows.slice(0, count)));
}

test('k1 a carried buy frame keeps the early holder count', () => {
  seedList(7);
  const buy = trade(101, w(3), 'buy');
  show(stats(100, 7)); show(stats(100, 7), [buy]); show(stats(101, 8), [buy]); show(stats(101, 8, 1010), [buy]);
  expect(seen).toEqual([7, 8]);
});

test('k2 a carried full sale keeps the early holder count', () => {
  seedList(8, [[w(2), 10]]);
  const sale = trade(101, w(2), 'sell');
  show(stats(100, 8)); show(stats(100, 8), [sale]); show(stats(101, 7), [sale]); show(stats(101, 7, 990), [sale]);
  expect(seen).toEqual([8, 7]);
});

test('k3 two trades are taken over by supply prefixes in chain order', () => {
  seedList(7);
  const first = trade(101, w(3), 'buy');
  const second = trade(102, w(4), 'buy');
  show(stats(100, 7)); show(stats(100, 7), [first]); show(stats(101, 8, 1010), [first]); show(stats(102, 9, 1020), [first, second]);
  expect(seen).toEqual([7, 8, 9]);
});

test('k4 a carried frame falls back to the served figure after ten seconds', () => {
  seedList(7);
  const buy = trade(101, w(3), 'buy');
  show(stats(100, 7)); show(stats(100, 7), [buy]); show(stats(101, 7, 1000), [buy]);
  expect(seen.at(-1)).toBe(8); tick(10_000); expect(seen.at(-1)).toBe(7);
});

test('k5 a non-prefix supply movement accepts all trades at the height', () => {
  seedList(7, [[w(3), 10]]);
  const buy = trade(101, w(3), 'buy');
  show(stats(100, 7), [buy]); show(stats(101, 8, 1015), [buy]);
  expect(seen).toEqual([7, 8]);
});

test('k6 changing coins starts with a clean tracking set', () => {
  seedList(7, [[w(3), 10]]);
  const buy = trade(101, w(3), 'buy');
  seedList(4, [], other);
  show(stats(100, 7), [buy]); show(stats(100, 4, 1000, other), [], other); show(stats(101, 7, 1000), [buy]);
  expect(seen).toEqual([7, 4, 7]);
});

test('k7 an incomplete holder list leaves the served figure in charge', () => {
  seedList(7);
  const buy = trade(101, w(3), 'buy');
  show(stats(101, 8, 1000), [buy]);
  expect(seen).toEqual([8]);
});

test('k8 a trade arriving after its true frame does not change the count', () => {
  seedList(8);
  show(stats(101, 8, 1010)); show(stats(101, 8, 1010), [trade(101, w(3), 'buy')]);
  expect(seen).toEqual([8]);
});

test('k9 no list in the cache leaves the served count for a further buy', () => {
  client.removeQueries({ queryKey: key() });
  const buy = trade(101, w(1), 'buy');
  show(stats(100, 8)); show(stats(100, 8), [buy]);
  expect(seen).toEqual([8]);
});
