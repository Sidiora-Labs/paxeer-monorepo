'use client';
import { older, shareStatsBatch } from './stream-list';
import { marketTopics } from '@/core/realtime/data-stream';
import { useRefetchOnAnyEvent } from '@/hooks/market/use-stream-refetch';
import { useMarketQuery } from './use-market-query';
import { type UseQueryResult } from '@tanstack/react-query';
import type { Operations, V2ContractTypes } from '@kindle/sdk';
import { queryKeys } from '@/core/query-keys';
import { marketCachePolicy } from '@/core/cache-policy';
import { marketAddress, marketLimits } from '@/page-modules/token/market-session';
import { useMarketClient } from './client';
import { useOperations } from './operations';
import { replaceEqualDeep, useQueryClient, type QueryClient } from '@tanstack/react-query';

export type StatsBatchResponse = V2ContractTypes['StatsBatchResponse'];
/**
 * The v2 PoolStats row (interface 2.2.0). The 2.2.0 additions (window changes
 * with their baseline qualities, spotPriceWad, unique traders, transaction
 * count, supplies and holder shares) are optional in the contract; read them
 * through core/market/pool-stats-display, which states the per-field null
 * handling.
 */
export type PoolStats = V2ContractTypes['PoolStats'];

/** Index a batch response by lowercased pool address. */
export function statsByPool(response: StatsBatchResponse | undefined): ReadonlyMap<string, PoolStats> {
  return new Map(response?.data.items.map(row => [row.poolAddress.toLowerCase(), row]) ?? []);
}

/** Keep the newest valid projection for each currently requested pool. */
export function retainNewestCachedStats(cache: QueryClient, origin: string, response: StatsBatchResponse): StatsBatchResponse {
  const newest = new Map<string, PoolStats>();
  const currentPools = new Set(response.data.items.map(row => row.poolAddress.toLowerCase()));
  for (const [key, cached] of cache.getQueriesData<StatsBatchResponse>({ queryKey: ['production-market', origin, 'stats-batch'] })) {
    if (!cached || key.length < 4 || cached.quality === 'quarantined' || cached.watermark?.integrity === 'quarantined') continue;
    for (const row of cached.data.items) {
      const pool = row.poolAddress.toLowerCase();
      if (!currentPools.has(pool) || !key.slice(3).includes(pool) || row.watermark.chainId !== '125' || row.watermark.integrity === 'quarantined') continue;
      const previous = newest.get(pool);
      if (previous === row) continue;
      if (!previous || older(previous.watermark, row.watermark)) newest.set(pool, row);
    }
  }
  let changed = false;
  const items = response.data.items.map(row => {
    const candidate = newest.get(row.poolAddress.toLowerCase());
    if (candidate && !older(candidate.watermark, row.watermark) && candidate !== row) {
      changed = true;
      return candidate;
    }
    return row;
  });
  return changed ? replaceEqualDeep(response, { ...response, data: { ...response.data, items } }) : response;
}

/**
 * One IF_STATS_BATCH request for up to `marketLimits.rankingPage` pools with
 * the identity guards: a quarantined response, a row for a pool that was not
 * requested, a duplicate row or a quarantined row rejects the whole batch.
 */
export async function fetchStatsBatch(operations: Operations, addresses: readonly string[], signal?: AbortSignal): Promise<StatsBatchResponse> {
  const pools = [...new Set(addresses.map(marketAddress))];
  if (pools.length === 0 || pools.length > marketLimits.rankingPage) throw new RangeError('Stats batch bound exceeded');
  const response = await operations.call('IF_STATS_BATCH', { body: { poolAddresses: pools } }, { signal });
  if (response.quality === 'quarantined' || response.watermark?.integrity === 'quarantined') throw new Error('Statistics integrity quarantined');
  const seen = new Set<string>();
  for (const item of response.data.items) {
    const address = marketAddress(item.poolAddress);
    if (!pools.includes(address) || seen.has(address) || item.watermark.integrity === 'quarantined') throw new Error('Statistics batch identity disagreement');
    seen.add(address);
  }
  return response;
}

/**
 * IF_STATS_BATCH `POST /v2/pools/stats:batch`
 * (core/api/internal/rest/compatibility.go:91). The handler answers 503 when
 * any requested pool has no projection; that failure surfaces as the real
 * error, never as a partial synthetic batch.
 */
export function useStatsBatch(addresses: readonly string[], visiblePools: readonly string[] = []): UseQueryResult<StatsBatchResponse> {
  const client = useMarketClient();
  const queryClient = useQueryClient();
  const operations = useOperations();
  const pools = [...new Set(addresses.map(marketAddress))].sort();
  if (pools.length > marketLimits.rankingPage) throw new RangeError('Stats batch exceeds 50 pools');
  const queryKey = queryKeys.statsBatch(client.config.apiOrigin, pools);
  useRefetchOnAnyEvent({ queryKeys: [queryKey], topics: pools.map(marketTopics.stats), throttleMs: 150, enabled: pools.length > 0, visiblePools });
  return useMarketQuery({
    queryKey,
    queryFn: async ({ signal }) => retainNewestCachedStats(queryClient, client.config.apiOrigin, await fetchStatsBatch(operations, pools, signal)),
    enabled: pools.length > 0,
    ...marketCachePolicy.statsBatch,
    structuralSharing: shareStatsBatch,
    placeholderData: previous => previous ? retainNewestCachedStats(queryClient, client.config.apiOrigin, previous) : undefined,
    select: response => retainNewestCachedStats(queryClient, client.config.apiOrigin, response),
  });
}
