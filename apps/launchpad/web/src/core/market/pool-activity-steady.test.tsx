// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { PoolStats } from './use-stats-batch';
import type { Preview } from '@/page-modules/token/trade-preview';
import { usePoolActivity, windowActivity } from './use-pool-activity';
import type { PoolActivityProjection } from './use-pool-activity';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const pool = '0x' + '1'.repeat(40), token = '0x' + '2'.repeat(40);
const H = (n: number) => '0x' + String(n).padStart(64, '0');
const position = (height: number, hash = height) => ({ chainId: '125', height: String(height), blockHash: H(height), transactionHash: H(hash), transactionIndex: '0', logIndex: '0' });
const stats = (height: number, volume = 10): PoolStats => ({
  poolAddress: pool, windowStart: '2026-12-23T00:00:00Z', windowEnd: `2026-12-24T00:0${height}:00Z`, sourceUpperPosition: position(height),
  volume24hRaw: String(volume * 1_000_000), buys24h: '2', sells24h: '1', txCount24h: '3', realUsdlBalanceRaw: '1',
  spotPriceWad: '1', spotPriceUsdlRaw: '1', totalSupplyRaw: '1', circulatingSupplyRaw: '1', totalSupplyValuationUsdlRaw: '1', circulatingMarketCapUsdlRaw: '1',
  priceChangeBps24h: null, holderCount: null, watermark: { chainId: '125', height: String(height), blockHash: H(height), projectionRevision: String(height), integrity: 'verified' },
} as unknown as PoolStats);
const answer = (s: PoolStats) => ({ poolAddress: pool, windowEnd: s.windowEnd, sourceUpperPosition: s.sourceUpperPosition, usdlFeesRaw: '0', tokenFeesRaw: '0', windows: Object.fromEntries(['5m', '1h', '6h', '24h'].map(window => [window, { buys: '2', sells: '1', buyRaw: '6000000', sellRaw: '4000000' }])) });
const preview = (height: number, side: 'buy' | 'sell', hash = height): Preview => ({ provisional: true, sequence: String(height), ordinal: '1', globalIndex: '0', poolAddress: pool, side, sender: token, tokenAmountRaw: '1', usdlAmountRaw: '1000000', priceWad: '1', recipient: null, recipientAttribution: 'unavailable', position: position(height, hash) } as unknown as Preview);
const overlay = (row: Preview) => ({ row: { ...row, position: row.position }, price: { baseAsset: { address: token, decimals: 18, chainId: '125', currencyCode: null, kind: 'erc20' } }, spotWad: 1n } as never);
const data = (s: PoolStats) => answer(s) as never;

let client: QueryClient;
let root: ReturnType<typeof createRoot>;
beforeEach(() => { client = new QueryClient(); root = createRoot(document.createElement('div')); });
afterEach(() => { act(() => root.unmount()); client.clear(); vi.unstubAllGlobals(); });

test('an own receipt and its early row count once in every short window', () => {
  const served = stats(1, 10);
  const row = preview(2, 'sell');
  const projection: PoolActivityProjection = { servedStats: served, previews: [row], overlays: [overlay(row)] };
  for (const window of ['5m', '1h', '6h'] as const) {
    const result = windowActivity(served, data(served), window, projection);
    expect(result.sell).toBe(5_000_000n);
    expect(result.buy).toBe(6_000_000n);
  }
});

test('a failed answer retains the last checked result until a good frame arrives', async () => {
  const pending: Array<(value: Response) => void> = [];
  vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(resolve => pending.push(resolve))));
  let latestHeight: string | undefined;
  function Probe({ value }: { value: PoolStats }) { latestHeight = usePoolActivity(value).data?.sourceUpperPosition.height; return null; }
  await act(async () => { root.render(<QueryClientProvider client={client}><Probe value={stats(1)} /></QueryClientProvider>); });
  pending.shift()!(new Response(JSON.stringify(answer(stats(1))), { status: 200 }));
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 50)); });
  await act(async () => { root.render(<QueryClientProvider client={client}><Probe value={stats(2)} /></QueryClientProvider>); });
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
  pending.shift()!(new Response('', { status: 503 }));
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 50)); });
  expect(latestHeight).toBe('1');
  await act(async () => { root.render(<QueryClientProvider client={client}><Probe value={stats(3)} /></QueryClientProvider>); });
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
  pending.shift()!(new Response(JSON.stringify(answer(stats(3))), { status: 200 }));
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 50)); });
  expect(latestHeight).toBe('3');
});

test('equal inputs return the same activity object across repeated renders', () => {
  const served = stats(1);
  const projection: PoolActivityProjection = { servedStats: served, previews: [], overlays: [] };
  const activity = data(served);
  const values = Array.from({ length: 20 }, () => windowActivity(served, activity, '24h', projection));
  expect(new Set(values).size).toBe(1);
});
