'use client';

import type { RankingCategory } from '../api';
import { useScopedQuery } from '../queries/scope';
import { selectedWalletChainId } from '../wallet-read-contract';
import { readDiscoverList, type DiscoverList } from './list';

export function useDiscoverListQuery(category: RankingCategory) {
  return useScopedQuery<DiscoverList>({
    queryKey: ['discover', selectedWalletChainId(), category],
    queryFn: () => readDiscoverList(category),
    staleTime: 60_000,
    refetchInterval: 60_000,
    refetchIntervalInBackground: false,
  });
}
