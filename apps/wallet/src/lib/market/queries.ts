'use client';

import { useScopedQuery } from '../queries/scope';
import type { TimePeriod } from '../queries/tokenDetail';
import { resolveTokenPrice } from './price';
import { readTokenSeries } from './series';
import { marketIdentity, type MarketReadOptions } from './token';

export function tokenPriceQueryOptions(tokenId: string, options: MarketReadOptions = {}) {
  const { address, chainId } = marketIdentity(tokenId, options);
  return {
    queryKey: ['tokenPrice', chainId, address] as const,
    queryFn: () => resolveTokenPrice(address, { ...options, chainId }),
    enabled: Boolean(address),
    staleTime: 60_000,
    refetchInterval: 60_000,
    refetchIntervalInBackground: false,
  };
}

export function tokenSeriesQueryOptions(
  tokenId: string,
  period: TimePeriod,
  options: MarketReadOptions = {}
) {
  const { address, chainId } = marketIdentity(tokenId, options);
  return {
    queryKey: [
      'tokenSeries',
      chainId,
      address,
      period,
      options.poolAddress?.toLowerCase() ?? null,
    ] as const,
    queryFn: async () => {
      const result = await readTokenSeries(address, period, { ...options, chainId });
      return result.state === 'failed'
        ? readTokenSeries(address, period, { ...options, chainId })
        : result;
    },
    enabled: Boolean(address),
    staleTime: 30_000,
    retry: false,
  };
}

export function useTokenPriceQuery(tokenId: string, options: MarketReadOptions = {}) {
  return useScopedQuery(tokenPriceQueryOptions(tokenId, options));
}

export function useTokenSeriesQuery(
  tokenId: string,
  period: TimePeriod,
  options: MarketReadOptions = {}
) {
  return useScopedQuery(tokenSeriesQueryOptions(tokenId, period, options));
}
