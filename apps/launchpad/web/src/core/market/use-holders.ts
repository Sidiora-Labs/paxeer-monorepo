'use client';
import { useEffect, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useMarketQuery } from './use-market-query';
import type { SdkClient } from '@kindle/sdk';
import { queryKeys } from '@/core/query-keys';
import { marketCachePolicy } from '@/core/cache-policy';
import { marketRetryPace, rateLimitDelay } from '@/core/retry-pace';
import { browserStatsClient } from './client';
import { loadable, type Loadable } from './unsupported';
import { holdersHostUnset, readHoldersPage, type HoldersPage } from './holders-reader';

export { fetchCanonicalHolders, fetchLegacyShare, holdersHostUnset } from './holders-reader';
export type { HoldersResponse, HolderEntry, LegacyHolderShare, HoldersPage } from './holders-reader';

export async function loadHoldersPage(poolAddress: string, cursor: string | null, signal?: AbortSignal, statsClient: SdkClient | null = browserStatsClient()): Promise<HoldersPage> {
  return readHoldersPage(poolAddress, cursor, signal, statsClient);
}

/**
 * Holders for a pool from the stats host only: transfer-coverage page plus
 * share rows. Unsupported (`holdersHostUnset`) when no stats host is
 * configured, and when the stats host answers neither read.
 */
const holderRereadDelays = [1_000, 2_000, 3_000, 5_000, 8_000] as const;

function holderHeight(value: unknown): bigint | null {
  if (typeof value !== 'string' || !/^\d+$/.test(value)) return null;
  try { return BigInt(value); } catch { return null; }
}

interface HolderRereadState {
  key: string;
  timer: ReturnType<typeof setTimeout> | null;
  reads: number;
  lastDataUpdatedAt: number;
  sawFetch: boolean;
  done: boolean;
}

export function useHolders(poolAddress: string | null | undefined, cursor: string | null = null, liveRevision?: string, liveHeight?: string, options?: { enabled?: boolean }): Loadable<HoldersPage> {
  const statsClient = browserStatsClient();
  const pool = poolAddress && /^0x[0-9a-fA-F]{40}$/.test(poolAddress) ? poolAddress.toLowerCase() : null;
  const cache = useQueryClient();
  const origin = statsClient?.config.apiOrigin;
  const reread = useRef<HolderRereadState | null>(null);
  const rereadKey = pool && cursor === null && liveRevision ? `${pool}|${liveRevision}|${liveHeight ?? ''}` : null;
  useEffect(() => {
    if (!origin || !pool || !liveRevision || options?.enabled === false) return;
    // An inactive (or server seeded) first page may predate this live fill.
    void cache.invalidateQueries({ queryKey: queryKeys.holders(origin, pool, null), exact: true }, { cancelRefetch: false });
  }, [cache, origin, pool, liveRevision, options?.enabled]);
  const query = useMarketQuery({
    queryKey: queryKeys.holders(statsClient?.config.apiOrigin ?? '', pool ?? '', cursor),
    queryFn: ({ signal }) => loadHoldersPage(pool as string, cursor, signal, statsClient),
    enabled: pool !== null && statsClient !== null && options?.enabled !== false,
    ...marketCachePolicy.holders,
    retryOnMount: false,
  });

  useEffect(() => {
    const previous = reread.current;
    if (previous?.timer) clearTimeout(previous.timer);
    if (!rereadKey || !origin || !pool || liveRevision === undefined) {
      reread.current = null;
      return;
    }
    reread.current = {
      key: rereadKey,
      timer: null,
      reads: 0,
      lastDataUpdatedAt: query.dataUpdatedAt,
      sawFetch: false,
      done: false,
    };
    return () => {
      const current = reread.current;
      if (current?.key === rereadKey) {
        current.done = true;
        if (current.timer) clearTimeout(current.timer);
        current.timer = null;
      }
    };
  }, [origin, pool, cursor, liveRevision, liveHeight, rereadKey]);

  useEffect(() => {
    const state = reread.current;
    if (!state || state.key !== rereadKey || state.done) return;
    if (query.isFetching) {
      state.sawFetch = true;
      return;
    }
    if (!state.sawFetch || (!query.data && !query.error && !query.failureReason)) return;
    state.sawFetch = false;
    state.lastDataUpdatedAt = query.dataUpdatedAt;
    state.reads++;
    const target = holderHeight(liveHeight);
    const answer = holderHeight(query.data?.response?.watermark?.height);
    if (target === null || answer === null || answer >= target || state.reads >= holderRereadDelays.length + 1) {
      state.done = true;
      if (state.timer) clearTimeout(state.timer);
      state.timer = null;
      return;
    }
    const schedule = (delay: number) => {
      if (state.done || state.key !== rereadKey || document.visibilityState !== 'visible') return;
      if (state.timer) clearTimeout(state.timer);
      state.timer = setTimeout(() => {
        state.timer = null;
        if (state.done || state.key !== rereadKey || document.visibilityState !== 'visible') return;
        const error = query.error ?? query.failureReason;
        const retryAfter = rateLimitDelay(error);
        const paceWait = Math.max(retryAfter ?? 0, marketRetryPace.waiting(error));
        if (query.isFetching || paceWait > 0) {
          schedule(Math.max(1, paceWait));
          return;
        }
        state.sawFetch = false;
        void query.refetch({ cancelRefetch: false });
      }, delay);
    };
    schedule(holderRereadDelays[state.reads - 1]);
  }, [query.data, query.dataUpdatedAt, query.error, query.failureReason, query.isFetching, query.refetch, rereadKey, liveHeight]);

  useEffect(() => {
    if (!rereadKey) return;
    const resume = () => {
      const state = reread.current;
      if (!state || state.key !== rereadKey || state.done || document.visibilityState !== 'visible') return;
      if (query.isFetching) return;
      if (state.timer) {
        clearTimeout(state.timer);
        state.timer = null;
      }
      const error = query.error ?? query.failureReason;
      const wait = Math.max(rateLimitDelay(error) ?? 0, marketRetryPace.waiting(error));
      state.timer = setTimeout(() => {
        state.timer = null;
        if (document.visibilityState !== 'visible' || state.done || state.key !== rereadKey) return;
        state.sawFetch = false;
        void query.refetch({ cancelRefetch: false });
      }, Math.max(1, wait));
    };
    document.addEventListener('visibilitychange', resume);
    return () => document.removeEventListener('visibilitychange', resume);
  }, [query.error, query.failureReason, query.refetch, rereadKey]);

  if (statsClient === null) return holdersHostUnset;
  return loadable(query, 'IF_HOLDERS');
}
