'use client';
import { useEffect, useRef } from 'react';
import type { RankingCategory } from '@/core/market/use-rankings';
import { useExploreRows } from './use-explore-rows';

export const newestCoinsNotice = 'Nothing is trending yet. Showing the newest coins.';
export const newestPairsNotice = 'Nothing is trending yet. Showing the newest pairs.';

/** `newestWhenEmpty: false` keeps an empty Trending ranking as it is (a preset that only re-sorts Trending). */
export function useTrendingOrNewest(category: RankingCategory, { newestWhenEmpty = true }: { newestWhenEmpty?: boolean } = {}) {
  const primary = useExploreRows(category);
  const needsNewest = newestWhenEmpty && category === 'trending' && !primary.loading && primary.ranking.state === 'ready' && primary.rows.length === 0;
  const newest = useExploreRows('new', needsNewest);
  const newestSettled = useRef(false);
  const newestWaiting = needsNewest && !newestSettled.current && newest.loading;

  useEffect(() => {
    if (needsNewest && !newest.loading) newestSettled.current = true;
  }, [needsNewest, newest.loading]);

  const showingNewest = needsNewest && newest.ranking.state === 'ready' && newest.rows.length > 0;
  return { explore: showingNewest ? newest : primary, showingNewest, newestWaiting };
}
