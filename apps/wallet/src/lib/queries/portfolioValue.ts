'use client';

import {
  fetchPaxDayPrice,
  fetchPortfolioValueHistory,
  type PortfolioValueHistory,
  type PortfolioValueRange,
} from '@/lib/api';
import { queryKeys } from './keys';
import { scopedQueryKey, useScopedQuery } from './scope';

export function usePortfolioValueQuery(address: string | undefined, range: PortfolioValueRange) {
  return useScopedQuery<PortfolioValueHistory>({
    queryKey: queryKeys.portfolioChart(address ?? '', range),
    queryFn: () => fetchPortfolioValueHistory(address as string, range),
    enabled: Boolean(address),
    staleTime: 60_000,
  });
}

export function usePaxDayPriceQuery() {
  return useScopedQuery<number | null>({
    queryKey: scopedQueryKey(['paxDayPrice']),
    queryFn: fetchPaxDayPrice,
    staleTime: 60_000,
    refetchInterval: 60_000,
  });
}
