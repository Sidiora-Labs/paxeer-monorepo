import type { CandleInterval } from '@/core/market/candle-reader';

export type StatsWindow = '5m' | '1h' | '6h' | '24h';
export const statsWindows: readonly StatsWindow[] = ['5m', '1h', '6h', '24h'];

interface WindowSpec { interval: CandleInterval; intervalMs: number; buckets: number }
const minute = 60_000;
export const windowSpecs: Record<StatsWindow, WindowSpec> = {
  '5m': { interval: '1m', intervalMs: minute, buckets: 5 },
  '1h': { interval: '5m', intervalMs: 5 * minute, buckets: 12 },
  '6h': { interval: '15m', intervalMs: 15 * minute, buckets: 24 },
  '24h': { interval: '1h', intervalMs: 60 * minute, buckets: 24 },
};

/** Bucket-aligned half-open range: the last `buckets` candle buckets including the current one. */
export function windowRange(window: StatsWindow, now: number): { from: number; to: number } {
  const spec = windowSpecs[window];
  const current = Math.floor(now / spec.intervalMs) * spec.intervalMs;
  return { from: current - (spec.buckets - 1) * spec.intervalMs, to: current + spec.intervalMs };
}
