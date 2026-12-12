'use client';
import { useMarketQuery } from './use-market-query';
import { useEffect, useRef } from 'react';
import { queryKeys } from '@/core/query-keys';
import { marketCachePolicy } from '@/core/cache-policy';
import { useMarketClient } from './client';
import { loadable, type Loadable } from './unsupported';

import { leaderboardLimit, readLeaderboard, type LeaderboardsResponse, type LeaderboardWindow, type LeaderboardCategory } from './leaderboard-reader';
export * from './leaderboard-reader';

/**
 * IF_LEADERBOARDS shows the first unavailable answer while the cache retries
 * in the background. The cache owns retries so each attempt is one request.
 */
export function useLeaderboard(category: LeaderboardCategory, window: LeaderboardWindow, limit: number = leaderboardLimit, cursor?: string): Loadable<LeaderboardsResponse> {
  const client = useMarketClient();
  const queryKey = [...queryKeys.leaderboard(category, window, limit), ...(cursor ? [cursor] : [])];
  const key = JSON.stringify(queryKey);
  const settled = useRef<{ client: typeof client; key: string; value: Loadable<LeaderboardsResponse> } | null>(null);
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > leaderboardLimit) throw new RangeError('Invalid leaderboard page bound');
  const query = useMarketQuery({
    queryKey,
    queryFn: ({ signal }) => readLeaderboard(client, category, window, limit, cursor, signal),
    ...marketCachePolicy.leaderboard,
  });
  const previous = settled.current?.client === client && settled.current.key === key ? settled.current.value : null;
  const current = loadable(query, 'IF_LEADERBOARDS');
  const shown = current.state === 'loading' && previous ? previous : current;
  useEffect(() => {
    settled.current = shown.state === 'loading' ? null : { client, key, value: shown };
  }, [client, key, shown]);
  return shown;
}
