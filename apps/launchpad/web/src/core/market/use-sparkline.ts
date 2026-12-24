'use client';
import { useMarketQuery } from './use-market-query';
import { type UseQueryResult } from '@tanstack/react-query';
import type { Operations } from '@kindle/sdk';
import { queryKeys } from '@/core/query-keys';
import { marketCachePolicy } from '@/core/cache-policy';
import { marketAddress } from '@/page-modules/token/market-session';
import { priceNumber } from '@/page-modules/token/market-presentation';
import { useOperations } from './operations';
import { validateCandles, type Candle, type CandlesResponse } from './use-candles';

export const sparklineHours = 24;

/** Small concurrency gate so a table of rows does not fan out unbounded candle requests. */
class Gate {
  private active = 0;
  private readonly queue: Array<() => void> = [];
  constructor(private readonly limit: number) {}
  async run<T>(task: () => Promise<T>): Promise<T> {
    if (this.active >= this.limit) await new Promise<void>(resolve => this.queue.push(resolve));
    this.active++;
    try { return await task(); }
    finally { this.active--; this.queue.shift()?.(); }
  }
}
const gate = new Gate(4);

/** Half-open window of the last 24 whole hours, aligned to the hour so every row shares one cache key per hour. */
export function sparklineWindow(now: number = Date.now()): { from: string; to: string } {
  const hour = 3_600_000;
  const to = Math.ceil(now / hour) * hour;
  return { from: new Date(to - sparklineHours * hour).toISOString(), to: new Date(to).toISOString() };
}

export interface Sparkline { startPrice: number | null; closes: number[]; starts: string[]; generatedAt: string; coverage: 'complete' | 'partial' | 'empty' }

/** Build the points used by every explore sparkline from one candle answer. */
export function sparklinePoints(line: Pick<Sparkline, 'startPrice' | 'closes'>, change: number | null): number[] | null {
  if (line.closes.length === 0) return [];
  if (line.startPrice !== null) {
    const points = [line.startPrice, ...line.closes];
    return change !== null && Math.sign(points[points.length - 1] - points[0]) !== Math.sign(change) ? null : points;
  }
  if (change === null) return line.closes;

  // A young pool's change is measured from its launch mark, which the first
  // candle cannot carry because its first swap is the launch event itself.
  const last = line.closes[line.closes.length - 1];
  const factor = 1 + change / 100;
  if (!Number.isFinite(last) || !Number.isFinite(factor) || factor <= 0) return line.closes;
  const launch = last / factor;
  const points = Number.isFinite(launch) && launch > 0 ? [launch, ...line.closes] : line.closes;
  if (points.length > 1 && change !== null && Math.sign(points[points.length - 1] - points[0]) !== Math.sign(change)) return null;
  return points;
}

/** Closes ordered by bucket start; buckets with an unrepresentable price are dropped. */
export function sparklineFromCandles(items: readonly Candle[], generatedAt: string): Sparkline {
  const ordered = [...items].sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
  const closes: number[] = [], starts: string[] = [];
  for (const candle of ordered) {
    const close = priceNumber(candle.close);
    if (close === null) continue;
    closes.push(close); starts.push(candle.start);
  }
  // v3 carries the prior close across gaps. The very first swap is not the launch price.
  const first = ordered[0];
  const source = first?.open.source.position;
  const startPrice = first?.seriesModelVersion === 'qualified-mark-v3' && source &&
    (source.transactionHash !== first.firstPosition.transactionHash || source.logIndex !== first.firstPosition.logIndex)
    ? priceNumber(first.open) : null;
  return { startPrice, closes, starts, generatedAt, coverage: closes.length === 0 ? 'empty' : closes.length >= sparklineHours && ordered.every(c => c.coverage === 'complete') ? 'complete' : 'partial' };
}

export async function loadSparkline(operations: Operations, pool: string, window: { from: string; to: string }, signal?: AbortSignal): Promise<Sparkline> {
  pool = marketAddress(pool);
  const response = await gate.run(() => operations.call('IF_CANDLES', { path: { poolAddress: pool }, query: { interval: '1h', from: window.from, to: window.to, limit: sparklineHours } }, { signal }));
  validateCandles(response, pool, '1h');
  return sparklineFromCandles(response.data.items, response.generatedAt);
}

/** 24 x 1h closes for one pool via IF_CANDLES, batched through a small concurrency gate and cached per hour. */
export function useSparkline(poolAddress: string | null | undefined): UseQueryResult<Sparkline> {
  const operations = useOperations();
  const pool = poolAddress && /^0x[0-9a-fA-F]{40}$/.test(poolAddress) ? poolAddress.toLowerCase() : null;
  const window = sparklineWindow();
  return useMarketQuery({
    queryKey: queryKeys.candles(pool ?? '', '1h', window.from, window.to, sparklineHours),
    queryFn: ({ signal }) => gate.run(() => operations.call('IF_CANDLES', { path: { poolAddress: pool as string }, query: { interval: '1h', from: window.from, to: window.to, limit: sparklineHours } }, { signal })).then(response => validateCandles(response, pool as string, '1h')),
    select: (response: CandlesResponse) => sparklineFromCandles(response.data.items, response.generatedAt),
    enabled: pool !== null,
    ...marketCachePolicy.sparkline,
  });
}
