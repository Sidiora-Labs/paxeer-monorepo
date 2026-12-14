'use client';
import { useQueryClient } from '@tanstack/react-query';
import { marketCachePolicy } from '@/core/cache-policy';
import { allTimeHighRefreshMs, allTimeHighWindow, loadAllTimeHighHistory, type AllTimeHighHistory } from './all-time-high';
import { useMarketQuery } from './use-market-query';
import type { PoolIdentity } from './pool-resolver';

interface AllTimeHighRead { history: AllTimeHighHistory; readAt: number }

export function useAllTimeHigh(identity: PoolIdentity | undefined, createdAt: string | null | undefined, inView: boolean) {
  const client = useQueryClient();
  const pool = identity && /^0x[0-9a-fA-F]{40}$/.test(identity.poolAddress) ? identity.poolAddress.toLowerCase() : null;
  const covered = pool !== null && allTimeHighWindow(createdAt) !== null;
  const queryKey = ['production-market', 'all-time-high', pool, createdAt] as const;
  const query = useMarketQuery({
    queryKey,
    queryFn: async ({ signal }): Promise<AllTimeHighRead> => {
      const cached = client.getQueryData<AllTimeHighRead>(queryKey);
      if (cached && Date.now() - cached.readAt < allTimeHighRefreshMs) return cached;
      if (!pool) return { history: { status: 'not_covered' }, readAt: Date.now() };
      const history = await loadAllTimeHighHistory(pool, createdAt, { signal });
      return { history, readAt: Date.now() };
    },
    select: (read: AllTimeHighRead) => read.history,
    ...marketCachePolicy.candles,
    staleTime: allTimeHighRefreshMs,
    enabled: covered && inView,
    refetchInterval: query => Math.max(1, allTimeHighRefreshMs - (Date.now() - (query.state.data?.readAt ?? Date.now()))),
    refetchIntervalInBackground: false,
  });
  return { ...query, covered };
}
