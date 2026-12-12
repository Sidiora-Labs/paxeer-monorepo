'use client';
import { useMarketQuery } from './use-market-query';
import { type UseQueryResult } from '@tanstack/react-query';
import { queryKeys } from '@/core/query-keys';
import { marketCachePolicy } from '@/core/cache-policy';
import { useOperations } from './operations';

import { canonicalBound, validateCandles, type CandleInterval, type CandleRange, type CandlesResponse, maxCanonicalCandles } from './candle-reader';
export * from './candle-reader';

/** IF_CANDLES `GET /v2/pools/{p}/candles` (core/api/internal/rest/accounting_v2.go:33,47). */
export function useCandles(poolAddress: string | null | undefined, interval: CandleInterval, range: CandleRange): UseQueryResult<CandlesResponse> {
  const operations = useOperations();
  const pool = poolAddress && /^0x[0-9a-fA-F]{40}$/.test(poolAddress) ? poolAddress.toLowerCase() : null;
  const from = canonicalBound(range.from), to = canonicalBound(range.to);
  const limit = range.limit ?? 500;
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > maxCanonicalCandles) throw new RangeError('Invalid candle limit');
  if (Date.parse(to) <= Date.parse(from)) throw new RangeError('Candle range must be half-open and non-empty');
  return useMarketQuery({
    queryKey: queryKeys.candles(pool ?? '', interval, from, to, limit),
    queryFn: async ({ signal }) => validateCandles(await operations.call('IF_CANDLES', { path: { poolAddress: pool as string }, query: { interval, from, to, limit } }, { signal }), pool as string, interval),
    enabled: pool !== null,
    ...marketCachePolicy.candles,
  });
}
