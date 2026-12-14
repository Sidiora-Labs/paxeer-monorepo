'use client';
import { useMarketQuery } from './use-market-query';
import { type UseQueryResult } from '@tanstack/react-query';
import { queryKeys } from '@/core/query-keys';
import { marketCachePolicy } from '@/core/cache-policy';
import { retryHint } from '@/core/transient-retry';
import { useOperations } from './operations';
import { resolvePoolSnapshot, type PoolSnapshot } from './pool-resolver';

export type { PoolSnapshot, PoolIdentity } from './pool-resolver';

// Only a verified creation receipt opts into this schedule. Use absolute times
// so renders and publication updates cannot renew the retry budget.
export function launchRetryDelay(launchedAt: number, failedAt: number, failures: number, error: unknown, now = Date.now()): number | false {
  const backoff = Math.min(8000, 310 * 2 ** Math.max(0, failures - 1));
  const delay = Math.max(1, failedAt + Math.max(backoff, retryHint(error).delayMs ?? 0) - now);
  return now + delay <= launchedAt + 30_000 ? delay : false;
}

/**
 * Resolve a pool or token address to the pool identity and its snapshot from
 * served v2 routes (`/v2/pools/{p}`, `/v2/search`, `/v2/pools/{p}/stats`,
 * `/v2/tokens/{t}/metadata`). Unknown addresses fail with PoolNotFoundError
 * (status 404) which `toUnsupported` classifies.
 */
export function usePoolSnapshot(address: string | null | undefined, launchedAt?: number): UseQueryResult<PoolSnapshot> {
  const operations = useOperations();
  const candidate = address && /^0x[0-9a-fA-F]{40}$/.test(address) ? address.toLowerCase() : null;
  return useMarketQuery({
    queryKey: queryKeys.poolSnapshot(candidate ?? ''),
    queryFn: ({ signal }) => resolvePoolSnapshot(candidate as string, { operations }, signal),
    enabled: candidate !== null,
    ...marketCachePolicy.poolSnapshot,
    retryOnMount: false,
    ...(launchedAt === undefined ? {} : {
      retry: false,
      refetchInterval: ({ state }) => state.data || state.status !== 'error' ? false
        : launchRetryDelay(launchedAt, state.errorUpdatedAt, state.errorUpdateCount, state.error),
    }),
  });
}
