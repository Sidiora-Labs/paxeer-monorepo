'use client';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useQuery, useQueryClient, type QueryClient, type QueryKey, type UseQueryOptions, type UseQueryResult } from '@tanstack/react-query';
import { marketRetryPace } from '@/core/retry-pace';
import { isNetworkClassError, retryHint } from '@/core/transient-retry';

const subscribe = () => () => {};
const mounted = () => false;
const hydrating = () => true;
const hydratedFamilies = new Set(['pool-snapshot', 'pool-price-snapshot', 'candles', 'leaderboard', 'feed', 'callouts', 'public-portfolio']);
const hydratedOriginFamilies = new Set(['pool', 'pool-detail-listings', 'pool-listings', 'rankings', 'stats-batch', 'holders', 'trades-v2']);

export function useMarketQuery<TQueryFnData = unknown, TError = Error, TData = TQueryFnData, TQueryKey extends QueryKey = QueryKey>(options: UseQueryOptions<TQueryFnData, TError, TData, TQueryKey>, client?: QueryClient): UseQueryResult<TData, TError> {
  // Slow JS startup can outlast the market stale window. Consume this document's
  // public snapshot once, preserving invalidations, subsequent mounts and focus.
  const initial = useSyncExternalStore(subscribe, mounted, hydrating);
  const [root, family, originFamily] = options.queryKey;
  const publicMarket = root === 'production-market' &&
    (hydratedFamilies.has(String(family)) || hydratedOriginFamilies.has(String(originFamily)));
  const query = useQuery({
    ...options,
    refetchOnMount: options.refetchOnMount ?? (entry =>
      !publicMarket || entry.state.isInvalidated || entry.state.status !== 'success' ||
      (!initial && entry.getObserversCount() <= 1)),
  }, client);
  const cache = useQueryClient(client);
  const key = JSON.stringify(options.queryKey);
  const retainedError = useRef<{ key: string; error: TError } | null>(null);
  const currentError = query.error ?? query.failureReason;
  if (currentError && marketRetryPace.state(currentError)) retainedError.current = { key, error: currentError };
  else if (query.isSuccess || retainedError.current?.key !== key) retainedError.current = null;
  const error = currentError ?? (query.isFetching ? retainedError.current?.error ?? null : null);
  const waiting = marketRetryPace.waiting(error);
  const [, refresh] = useState(0);
  useEffect(() => {
    if (!waiting) return;
    const timer = setTimeout(() => refresh(value => value + 1), waiting);
    return () => clearTimeout(timer);
  }, [error, waiting]);
  const refetch: typeof query.refetch = async refetchOptions => {
    await cache.cancelQueries({ queryKey: options.queryKey, exact: true });
    marketRetryPace.retryNow(error);
    return query.refetch(refetchOptions);
  };
  useEffect(() => {
    const visible = () => {
      if (document.visibilityState === 'visible' && options.enabled !== false && error) {
        void refetch({ cancelRefetch: false });
      }
    };
    document.addEventListener('visibilitychange', visible);
    return () => document.removeEventListener('visibilitychange', visible);
  }, [error, options.enabled, query.refetch]);
  const shortServerRetry = retryHint(error).owner === 'network' && !isNetworkClassError(error);
  if (query.data === undefined && error && marketRetryPace.state(error) && !shortServerRetry) {
    const pending = waiting > 0 || query.isPending && query.isFetching;
    return { ...query, refetch, status: pending ? 'pending' : 'error', isPending: pending, isError: !pending, isSuccess: false, isLoading: pending && query.isFetching, isInitialLoading: pending && query.isFetching, error: pending ? null : error } as UseQueryResult<TData, TError>;
  }
  return { ...query, refetch };
}
