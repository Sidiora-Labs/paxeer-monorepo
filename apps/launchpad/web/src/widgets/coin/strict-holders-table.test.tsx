// The real holders list with early trades: shown at once, kept until the answer holds the trade's block, never counted twice.
import { createRequire } from 'node:module';
import React, { act } from 'react';
import type { Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { decodeV2Contract } from '@kindle/sdk';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { PoolSnapshot } from '@/core/market/pool-resolver';
import type { Preview } from '@/page-modules/token/trade-preview';
import * as holdersRead from '@/core/market/use-holders';
import * as identitiesRead from '@/core/market/use-wallet-identities';
import { queryKeys } from '@/core/query-keys';
import { v2Reads } from '@/core/test-fixtures/market-production/v2-reads';
import HoldersTable from './holders-table';

const { JSDOM } = createRequire(import.meta.url)('jsdom') as typeof import('jsdom');
const dom = new JSDOM('<!doctype html><body></body>', { url: 'https://launchpad.paxeer.app/', pretendToBeVisual: true });
vi.stubGlobal('window', dom.window); vi.stubGlobal('self', dom.window); vi.stubGlobal('document', dom.window.document);
for (const name of ['HTMLElement', 'Element', 'Node', 'Event', 'HTMLIFrameElement', 'MutationObserver'] as const) vi.stubGlobal(name, dom.window[name]);
const { createRoot } = await import('react-dom/client');
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const response = decodeV2Contract('PoolDetailResponse', v2Reads.responses.poolDetailReal.body);
const detail = response.data;
const pool = detail.pool.poolAddress.toLowerCase();
const w = (n: number) => `0x${n.toString(16).padStart(40, '0')}`;
const snapshot = {
  pool: { chainId: '125', poolAddress: pool, tokenAddress: detail.token.address },
  token: { ...detail.token, decimals: 6, decimalsQuality: 'verified', totalSupplyRaw: '1000000000', supplyQuality: 'verified' },
  stats: { ...detail.stats, holderCount: '3', spotPriceWad: '1000000000000000000' },
  metadata: null, creator: null, createdAt: null, generatedAt: response.generatedAt, resolvedBy: 'detail',
  unavailable: { stats: null, metadata: null, registry: null },
} as unknown as PoolSnapshot;

function page(height: string, rows: [string, number][]): holdersRead.HoldersPage {
  const items = rows.map(([wallet, coins]) => ({ wallet, tokenAddress: detail.token.address, balanceRaw: String(coins * 1e6), share: { numerator: String(coins * 1e6), denominator: '1000000000' } }));
  return { rows: items, canonical: null, legacyShare: null, legacySource: null, nextCursor: null,
    response: { data: { items, coverage: 'complete' }, watermark: { height, chainId: '125' }, revision: height, nextCursor: null } } as unknown as holdersRead.HoldersPage;
}
function trade(height: number, sender: string, side: 'buy' | 'sell', coins: number): Preview {
  return { provisional: true, sequence: String(height), priceWad: '1', ordinal: '0', globalIndex: '', poolAddress: pool, sender, side, tokenAmountRaw: String(coins * 1e6), usdlAmountRaw: '1', recipient: null, recipientAttribution: 'unavailable',
    position: { chainId: '125', transactionHash: `0x${height.toString(16).padStart(64, '0')}`, height: String(height), transactionIndex: '0', logIndex: '0' } } as Preview;
}
const old = page('100', [[pool, 900], [w(1), 60], [w(2), 40]]);
const none: Preview[] = [];
let answer = old, root: Root, box: HTMLElement, client: QueryClient, counts: (number | null)[];

beforeEach(() => {
  vi.useFakeTimers();
  answer = old; counts = [];
  vi.spyOn(holdersRead, 'useHolders').mockImplementation(() => ({ state: 'ready', data: answer }) as ReturnType<typeof holdersRead.useHolders>);
  vi.spyOn(identitiesRead, 'useWalletIdentities').mockReturnValue({ identities: {}, isPending: false, label: () => '' });
  client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: false } } });
  client.setQueryData(queryKeys.poolSnapshot(pool), snapshot);
  box = document.createElement('div'); document.body.append(box); root = createRoot(box);
});
afterEach(() => { act(() => root.unmount()); box.remove(); client.clear(); vi.restoreAllMocks(); vi.useRealTimers(); });
const onCount = (n: number | null) => { counts.push(n); };
const show = (previews: readonly Preview[], early = true) => act(() => root.render(<QueryClientProvider client={client}><HoldersTable poolAddress={pool} previews={previews} earlyEnabled={early} onProjectedCount={onCount} /></QueryClientProvider>));
const wait = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
const held = () => [...box.querySelectorAll('tbody tr')].map(tr => [...tr.querySelectorAll('td[data-numeric]')].slice(0, 2).map(td => td.textContent).join(' '));
const start = ['900 90.00%', '60 6.00%', '40 4.00%'];

test('t1 a buy of a new wallet shows at once: row, curve and count', () => {
  show(none); expect(held()).toEqual(start);
  show([trade(101, w(3), 'buy', 10)]);
  expect(held()).toEqual(['890 89.00%', '60 6.00%', '40 4.00%', '10 1.00%']);
  expect(counts.at(-1)).toBe(4); expect(box.textContent).not.toContain('while balances catch up');
});
test('t2 the stream lets the trade go, the answer is still old: the list stays', () => {
  show([trade(101, w(1), 'buy', 10)]); show(none); wait(20_000);
  expect(held()).toEqual(['890 89.00%', '70 7.00%', '40 4.00%']);
});
test('t3 the answer with the block takes over, nothing counts twice, no step back in any frame', () => {
  const early = ['890 89.00%', '70 7.00%', '40 4.00%'], t = trade(101, w(1), 'buy', 10);
  show([t]); expect(held()).toEqual(early);
  answer = page('101', [[pool, 890], [w(1), 70], [w(2), 40]]);
  show([t]); expect(held()).toEqual(early);
  show(none); expect(held()).toEqual(early);
  wait(40_000); expect(held()).toEqual(early);
});
test('t4 two trades, the answer holds only the first: the second stays on top of it', () => {
  show([trade(101, w(1), 'buy', 10), trade(102, w(2), 'sell', 40)]);
  expect(held()).toEqual(['930 93.00%', '70 7.00%']); expect(counts.at(-1)).toBe(2);
  answer = page('101', [[pool, 890], [w(1), 70], [w(2), 40]]);
  show(none); expect(held()).toEqual(['930 93.00%', '70 7.00%']); expect(counts.at(-1)).toBe(2);
});
test('t5 a trade that never arrives leaves after 30 s, and the count goes back to the server', () => {
  show([trade(101, w(3), 'buy', 10)]); show(none); wait(29_000); expect(held()).toHaveLength(4);
  wait(1_500); expect(held()).toEqual(start); expect(counts.at(-1)).toBeNull();
});
test('t6 a repeated frame with new objects neither loops nor extends the 30 s of another trade', () => {
  const b = () => trade(102, w(2), 'buy', 5);
  show([trade(101, w(1), 'buy', 10), b()]); show([b()]);
  for (let i = 0; i < 31; i++) { wait(1_000); show([b()]); }
  expect(held()).toEqual(['895 89.50%', '60 6.00%', '45 4.50%']);
});
test('t7 switched off: the served list and no count', () => {
  show([trade(101, w(3), 'buy', 10)], false); expect(held()).toEqual(start); expect(counts.every(c => c === null)).toBe(true);
});
test('t8 a refused reread leaves the list as it is, the early trade included', () => {
  show([trade(101, w(1), 'buy', 10)]);
  vi.mocked(holdersRead.useHolders).mockImplementation(() => ({ state: 'error', error: new Error('bad gateway'), retry: () => {} }) as unknown as ReturnType<typeof holdersRead.useHolders>);
  show(none); expect(held()).toEqual(['890 89.00%', '70 7.00%', '40 4.00%']);
});
