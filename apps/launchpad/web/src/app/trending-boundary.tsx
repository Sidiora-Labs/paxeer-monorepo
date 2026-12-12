import type { ReactNode } from 'react';
import { HydrationBoundary } from '@tanstack/react-query';
import type { OperationInput } from '@kindle/sdk';
import { backendConfiguration } from '@/core/backend-origins';
import { queryKeys } from '@/core/query-keys';
import { appendRankingPage, marketLimits } from '@/page-modules/token/market-session';
import { readSortedListings, fetchPoolListingsWithStatus, type PoolListSort } from '@/core/market/listing-reader';
import { fetchStatsBatch } from '@/core/market/stats-batch-reader';
import { sparklineHours, sparklineWindow, validateCandles } from '@/core/market/candle-reader';
import { fetchTokenMetadataBatch } from '@/core/clients/metadata';
import { publicReads, publicState, startFeed, type PublicReads } from './public-reads';

type Category = OperationInput<'IF_RANKINGS'>['path']['category'];

function startSparklines({ client, operations }: PublicReads, pools: string[]) {
  const { from, to } = sparklineWindow();
  // One visible batch only. The observer and the browser gate still bound the rest.
  for (const pool of pools.slice(0, 4)) {
    void client.prefetchQuery({
      queryKey: queryKeys.candles(pool, '1h', from, to, sparklineHours),
      queryFn: async () => validateCandles(await operations.call('IF_CANDLES', {
        path: { poolAddress: pool }, query: { interval: '1h', from, to, limit: sparklineHours },
      }, { signal: AbortSignal.timeout(2500) }), pool, '1h'),
    });
  }
}

export async function startRanking(reads: PublicReads, category: Category, sparklines = false) {
  const { client, market, operations } = reads;
  const origin = market.config.apiOrigin;
  const sort: PoolListSort | undefined = category === 'new' || category === 'trending' || category === 'volume' ? category : undefined;
  const signal = AbortSignal.timeout(2500);
  const list = sort ? readSortedListings(client, operations, origin, sort, signal).catch(() => null) : null;
  const ranking = await client.fetchQuery({
    queryKey: queryKeys.rankings(origin, category, null, marketLimits.rankingPage),
    queryFn: async () => {
      const response = await operations.call('IF_RANKINGS', { path: { category } }, { signal });
      if (response.data.snapshot.category !== category) throw new Error('Ranking category disagreement');
      return appendRankingPage(null, response);
    },
  }).catch(() => null);
  if (!ranking) return;
  const pools = ranking.data.snapshot.items.map(row => row.poolAddress.toLowerCase());
  if (!pools.length) return;
  if (sparklines) startSparklines(reads, pools);
  const sorted = [...pools].sort();
  void client.prefetchQuery({
    queryKey: queryKeys.statsBatch(origin, sorted),
    queryFn: () => fetchStatsBatch(operations, sorted, AbortSignal.timeout(2500)),
    staleTime: 10_000,
  });
  if (!list || !await list) return;
  // Only the intersection is needed. Allow the browser to fill genuine list misses.
  const listings = await client.fetchQuery({
    queryKey: queryKeys.poolListings(origin, sorted),
    queryFn: () => fetchPoolListingsWithStatus(client, operations, origin, sorted, signal),
    staleTime: 10_000,
  }).catch(() => null);
  if (!listings) return;
  const tokens = [...new Set(pools.flatMap(pool => listings.listings[pool]?.tokenAddress ?? []))];
  if (tokens.length) void client.prefetchQuery({
    queryKey: queryKeys.tokenMetadataBatch(tokens),
    queryFn: () => fetchTokenMetadataBatch(tokens, AbortSignal.timeout(2500)),
    staleTime: 60_000,
  });
}

export async function TrendingBoundary({ children, explore, terminal }: { children: ReactNode; explore?: string; terminal?: boolean }) {
  const { origins } = backendConfiguration();
  if (!origins) return children;
  const reads = publicReads(origins);
  if (!terminal && !explore) startFeed(reads);
  const category = explore === 'new' || explore === 'movers' || explore === 'volume' || explore === 'breakout' || explore === 'unusual' ? explore : 'trending';
  await Promise.all([startRanking(reads, category, !!explore), terminal && startRanking(reads, 'new')]);
  return <HydrationBoundary state={publicState(reads.client)}>{children}</HydrationBoundary>;
}
