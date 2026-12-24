// @vitest-environment jsdom
// mgr3's own check of panel-steady-1: the whole rendered sequence of all four windows, "volume=buy+sell" in short form.
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { PoolStats } from './use-stats-batch';
import type { Preview } from '@/page-modules/token/trade-preview';
import { projectPreviewStats } from './preview-stats';
import { usePoolActivity, windowActivity } from './use-pool-activity';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const P1 = '0x' + '1'.repeat(40), P2 = '0x' + '9'.repeat(40), token = '0x' + '2'.repeat(40), H = (n: number) => '0x' + String(n).padStart(64, '0');
const M = 1_000_000;
const pos = (h: number) => ({ chainId: '125', height: String(h), blockHash: H(h), transactionHash: H(1000 + h), transactionIndex: '0', logIndex: '3' });
type Day = { h: number; b: number; s: number; nb: number; ns: number; pool?: string };
const served = ({ h, b, s, nb, ns, pool = P1 }: Day) => ({
  poolAddress: pool, windowEnd: `2026-12-24T00:${String(h % 60).padStart(2, '0')}:00Z`, windowStart: '2026-12-23T00:00:00Z', sourceUpperPosition: pos(h),
  volume24hRaw: String((b + s) * M), buys24h: String(nb), sells24h: String(ns), txCount24h: String(nb + ns), realUsdlBalanceRaw: String(500 * M),
  spotPriceWad: '13860000000000', spotPriceUsdlRaw: '13860000', totalSupplyRaw: String(10n ** 27n), circulatingSupplyRaw: String(10n ** 26n),
  totalSupplyValuationUsdlRaw: '1', circulatingMarketCapUsdlRaw: '1', priceChangeBps24h: null, holderCount: null,
  watermark: { chainId: '125', height: String(h), blockHash: H(h), projectionRevision: String(h), integrity: 'verified' },
} as unknown as PoolStats);
// The short windows hold 5 less on the buy side than the day.
const answer = (d: Day) => ({ poolAddress: d.pool ?? P1, windowEnd: served(d).windowEnd, sourceUpperPosition: pos(d.h), usdlFeesRaw: '0', tokenFeesRaw: '0',
  windows: Object.fromEntries(['5m', '1h', '6h', '24h'].map(w => [w, { buys: String(d.nb), sells: String(d.ns), buyRaw: String((w === '24h' ? d.b : d.b - 5) * M), sellRaw: String(d.s * M) }])) });
const early = (h: number, side: 'buy' | 'sell', usdl = 1): Preview => ({ provisional: true, sequence: String(h), ordinal: '1', globalIndex: '3', poolAddress: P1, side, sender: token,
  tokenAmountRaw: '70000000000000000000000', usdlAmountRaw: String(usdl * M), priceWad: '13870000000000', recipient: null, recipientAttribution: 'unavailable', position: pos(h) } as unknown as Preview);

const n = (v: bigint | null) => v === null ? '-' : String(Number(v) / M);
let log: string[] = [];
function Panel({ base, previews }: { base: PoolStats; previews: Preview[] }) {
  const stats = projectPreviewStats(base, previews, token, 18, []);
  const projection = { servedStats: base, previews, overlays: [] };
  const q = usePoolActivity(stats, projection);
  const f = (w: '5m' | '24h') => { const r = windowActivity(stats, q.data, w, projection); return `${n(r.volume)}=${n(r.buy)}+${n(r.sell)}`; };
  const line = `${f('24h')} ${f('5m')}`;
  if (log.at(-1) !== line) log.push(line);
  return null;
}
let pending: { url: string; go: (d: unknown, status?: number) => void }[] = [];
let root: ReturnType<typeof createRoot>, client: QueryClient;
beforeEach(() => {
  log = []; pending = [];
  vi.stubGlobal('fetch', vi.fn((url: string) => new Promise<Response>(resolve => { pending.push({ url: String(url), go: (d, status = 200) => resolve(new Response(JSON.stringify(d), { status })) }); })));
  client = new QueryClient(); root = createRoot(document.createElement('div'));
});
afterEach(() => { act(() => root.unmount()); client.clear(); vi.unstubAllGlobals(); vi.useRealTimers(); });
const show = (base: PoolStats, previews: Preview[] = []) => act(async () => { root.render(<QueryClientProvider client={client}><Panel base={base} previews={previews} /></QueryClientProvider>); });
const reply = (d: unknown, status?: number) => act(async () => { pending.at(-1)!.go(d, status); await new Promise(r => setTimeout(r, 60)); });

const D1: Day = { h: 1, b: 20, s: 4, nb: 9, ns: 2 }, D2: Day = { h: 2, b: 21, s: 4, nb: 10, ns: 2 }, D3: Day = { h: 3, b: 21, s: 5, nb: 10, ns: 3 };
const L1 = '24=20+4 19=15+4', L2 = '25=21+4 20=16+4', L3 = '26=21+5 21=16+5', NONE = '24=-+- -=-+-';

test('s1 early buy, then served, then its answer: one step in both windows, no dash', async () => {
  await show(served(D1)); await reply(answer(D1));
  await show(served(D1), [early(2, 'buy')]);
  await show(served(D2), [early(2, 'buy')]);
  await reply(answer(D2));
  await show(served(D2), []);
  expect(log).toEqual([NONE, L1, L2]);
});
test('s2 a second early trade (sell) is projected when the answer arrives: accepted, counted once in both windows', async () => {
  await show(served(D1)); await reply(answer(D1));
  await show(served(D1), [early(2, 'buy')]);
  await show(served(D2), [early(2, 'buy')]);
  await show(served(D2), [early(2, 'buy'), early(3, 'sell')]);
  await reply(answer(D2));
  await show(served(D3), [early(2, 'buy'), early(3, 'sell')]);
  await reply(answer(D3));
  expect(log).toEqual([NONE, L1, L2, L3]);
});
test('s3 an early trade is on the page before the FIRST answer: counted once when it arrives', async () => {
  await show(served(D1), [early(2, 'buy')]); await reply(answer(D1));
  expect(log).toEqual(['25=-+- -=-+-', L2]);
});
test('s4 an early trade goes away again: back to the served figures', async () => {
  await show(served(D1)); await reply(answer(D1));
  await show(served(D1), [early(2, 'buy')]); await show(served(D1), []);
  expect(log).toEqual([NONE, L1, L2, L1]);
});
test('s5 a served trade that no early trade announced: buy and sell stay the last exact set until the answer', async () => {
  await show(served(D1)); await reply(answer(D1));
  await show(served(D2), []);
  await reply(answer(D2));
  // Volume may move at once; buy and sell stay the last exact set (24) until the answer is there. Never a dash.
  expect([[NONE, L1, L2], [NONE, L1, '25=20+4 19=15+4', L2]]).toContainEqual(log);
  expect(log.at(-1)).toBe(L2);
});
test('s6 another pool: nothing of the first one, and its own answer asked for', async () => {
  await show(served(D1)); await reply(answer(D1));
  const D9: Day = { h: 5, b: 50, s: 7, nb: 3, ns: 1, pool: P2 };
  await show(served(D9));
  await reply(answer(D9));
  expect(pending.map(p => p.url.includes(P2))).toEqual([false, true]);
  expect(log).toEqual([NONE, L1, '57=-+- -=-+-', '57=50+7 52=45+7']);
});
test('s7 the first pool\'s answer arrives after the change of pool: never shown', async () => {
  await show(served(D1));
  const D9: Day = { h: 5, b: 50, s: 7, nb: 3, ns: 1, pool: P2 };
  await show(served(D9));
  await act(async () => { pending[0].go(answer(D1)); await new Promise(r => setTimeout(r, 60)); });
  await reply(answer(D9));
  expect(log.at(-1)).toBe('57=50+7 52=45+7');
  expect(log.filter(l => l.includes('20+4'))).toEqual([]);
});
test('s8 two frames in quick succession: the last frame gets its own answer', async () => {
  await show(served(D1)); await reply(answer(D1));
  await show(served(D2)); await show(served(D3));
  for (const p of pending.slice(1)) await act(async () => { p.go(p === pending.at(-1) ? answer(D3) : answer(D2)); await new Promise(r => setTimeout(r, 60)); });
  expect(pending.length).toBeLessThanOrEqual(3);
  expect(log.at(-1)).toBe(L3);
});
test('s9 two places show the same pool: one request per frame', async () => {
  const two = (base: PoolStats) => act(async () => { root.render(<QueryClientProvider client={client}><Panel base={base} previews={[]} /><Panel base={base} previews={[]} /></QueryClientProvider>); });
  await two(served(D1)); await reply(answer(D1));
  await two(served(D2)); await reply(answer(D2));
  expect(pending.length).toBe(2);
  expect(log.at(-1)).toBe(L2);
});
test('s10 an answer that does not fit its served row is refused: the last checked set stays, after one minute the dash', async () => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
  const step = async (d: unknown) => { await act(async () => { pending.at(-1)!.go(d); await vi.advanceTimersByTimeAsync(20); }); };
  await show(served(D1)); await act(async () => { await vi.advanceTimersByTimeAsync(20); }); await step(answer(D1));
  await show(served(D1), [early(2, 'buy')]); await show(served(D2), [early(2, 'buy')]);
  await act(async () => { await vi.advanceTimersByTimeAsync(20); });
  await step({ ...answer(D2), windows: { ...answer(D2).windows, '24h': { buys: '10', sells: '2', buyRaw: String(22 * M), sellRaw: String(4 * M) } } });
  await act(async () => { await vi.advanceTimersByTimeAsync(40_000); });
  expect(log).toEqual([NONE, L1, L2]);
  await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
  expect(log).toEqual([NONE, L1, L2, '25=-+- -=-+-']);
});
test('s11 the early row is dropped when the served frame counts it, before the answer: nothing moves back', async () => {
  await show(served(D1)); await reply(answer(D1));
  await show(served(D1), [early(2, 'buy')]);
  await show(served(D2), []);
  expect(log).toEqual([NONE, L1, L2]);
  await reply(answer(D2));
  expect(log).toEqual([NONE, L1, L2]);
});
