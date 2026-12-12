import type { OperationInput, V2ContractTypes } from '@kindle/sdk';
import { marketAddress } from '@/page-modules/token/market-session';

export type CandlesResponse = V2ContractTypes['CandlesResponse'];
export type Candle = V2ContractTypes['Candle'];
export type CandleInterval = OperationInput<'IF_CANDLES'>['query']['interval'];
export interface CandleRange { from: Date | string | number; to: Date | string | number; limit?: number }

export const maxCanonicalCandles = 2000;

/** Canonical UTC millisecond bound the handler requires (accounting_v2.go:210-215). */
export function canonicalBound(value: Date | string | number): string {
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime()) || date.getTime() < 0) throw new RangeError('Invalid candle bound');
  return date.toISOString();
}

export function validateCandles(response: CandlesResponse, pool: string, interval: CandleInterval): CandlesResponse {
  if (response.quality === 'quarantined' || response.watermark?.integrity === 'quarantined') throw new Error('Candle integrity quarantined');
  if (response.data.items.length > maxCanonicalCandles) throw new RangeError('Candle page exceeds contract bound');
  const starts = new Set<string>();
  for (const candle of response.data.items) {
    if (marketAddress(candle.poolAddress) !== pool || candle.interval !== interval || candle.seriesModelVersion !== response.data.seriesModelVersion) throw new Error('Candle identity disagreement');
    if (starts.has(candle.start)) throw new Error('Duplicate candle bucket');
    starts.add(candle.start);
  }
  return response;
}

export const sparklineHours = 24;

/** Half-open window of the last 24 whole hours, aligned to the hour so every row shares one cache key per hour. */
export function sparklineWindow(now: number = Date.now()): { from: string; to: string } {
  const hour = 3_600_000;
  const to = Math.ceil(now / hour) * hour;
  return { from: new Date(to - sparklineHours * hour).toISOString(), to: new Date(to).toISOString() };
}

