'use client';
import { useMarketQuery } from './use-market-query';
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import type { Operations } from '@kindle/sdk';
import { queryKeys } from '@/core/query-keys';
import { marketCachePolicy } from '@/core/cache-policy';
import { marketAddress } from '@/page-modules/token/market-session';
import { useMarketClient } from './client';
import { useOperations } from './operations';

import {
  classifyListings, fetchPoolDetailListing, detailListing, fetchPoolListingsWithStatus, isPool, seed,
  type PoolDetailListing, type PoolListingBatch, type PoolListingsQueryResult, type PoolListSort,
} from './listing-reader';
export * from './listing-reader';

/** React binding retaining omission status alongside the existing address-indexed data. */
export function usePoolListings(pools: readonly string[], sort?: PoolListSort): PoolListingsQueryResult {
  const client = useMarketClient();
  const operations = useOperations();
  const qc = useQueryClient();
  const wanted = [...new Set(pools.filter(isPool).map(value => value.toLowerCase()))].sort();
  const queryKey = queryKeys.poolListings(client.config.apiOrigin, wanted);
  const query = useMarketQuery({
    queryKey,
    queryFn: ({ signal }) => fetchPoolListingsWithStatus(qc, operations, client.config.apiOrigin, wanted, signal, sort),
    select: result => result.listings,
    enabled: wanted.length > 0,
    ...marketCachePolicy.statsBatch,
  });
  return Object.assign(query, { omissions: qc.getQueryData<PoolListingBatch>(queryKey)?.omissions ?? {} });
}

/** Fresh detail reads share the same error classification as session-cached listings. */
export async function fetchPoolDetailListings(qc: QueryClient, operations: Operations, origin: string, pools: readonly string[], signal?: AbortSignal): Promise<PoolListingBatch<PoolDetailListing>> {
  const wanted = [...new Set(pools.map(marketAddress))].sort();
  const settled = await Promise.allSettled(wanted.map(async pool => {
    const cached = qc.getQueryState<import('@kindle/sdk').V2ContractTypes['PoolDetailResponse']>(queryKeys.poolDetail(origin, pool));
    if (cached?.data && !cached.isInvalidated && Date.now() - cached.dataUpdatedAt < marketCachePolicy.poolDetail.staleTime) {
      return detailListing(cached.data, pool);
    }
    return fetchPoolDetailListing(operations, pool, signal);
  }));
  const result = classifyListings(wanted, settled, signal);
  for (const { spotPrice: _price, ...listing } of Object.values(result.listings)) seed(qc, origin, listing);
  return result;
}

/** Fresh IF_POOL_DETAIL reads for a short pool list, retaining declared omissions. */
export function usePoolDetailListings(pools: readonly string[]): PoolListingsQueryResult<PoolDetailListing> {
  const client = useMarketClient();
  const operations = useOperations();
  const qc = useQueryClient();
  const origin = client.config.apiOrigin;
  const wanted = [...new Set(pools.filter(isPool).map(value => value.toLowerCase()))].sort();
  const queryKey = queryKeys.poolDetailListings(origin, wanted);
  const query = useMarketQuery({
    queryKey,
    queryFn: ({ signal }) => fetchPoolDetailListings(qc, operations, origin, wanted, signal),
    select: result => result.listings,
    enabled: wanted.length > 0,
    ...marketCachePolicy.poolDetail,
  });
  return Object.assign(query, { omissions: qc.getQueryData<PoolListingBatch<PoolDetailListing>>(queryKey)?.omissions ?? {} });
}
