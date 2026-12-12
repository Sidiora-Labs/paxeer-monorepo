import { compactRequest } from './public-viewport';
import type { ReactNode } from 'react';
import { PublicHydration } from '@/core/market/public-hydration';
import type { OperationInput } from '@kindle/sdk';
import { backendConfiguration } from '@/core/backend-origins';
import { queryKeys } from '@/core/query-keys';
import { appendRankingPage, marketLimits } from '@/page-modules/token/market-session';
import { seed, readSortedListings, fetchPoolListingsWithStatus, type PoolListSort } from '@/core/market/listing-reader';
import { fetchStatsBatch } from '@/core/market/stats-batch-reader';
import { sparklineHours, sparklineWindow, validateCandles } from '@/core/market/candle-reader';
import { fetchTokenMetadataBatch } from '@/core/clients/metadata';
import { sharedPublicRead } from './shared-public-read';
import { publicReads, publicState, startFeed, type PublicReads } from './public-reads';

type Category = OperationInput<'IF_RANKINGS'>['path']['category'];

const lists = sharedPublicRead<Awaited<ReturnType<typeof readSortedListings>>>();
const rankings = sharedPublicRead<ReturnType<typeof appendRankingPage>>();
const stats = sharedPublicRead<Awaited<ReturnType<typeof fetchStatsBatch>>>();

function startSparklines({ client, operations, readTime }: PublicReads, pools: string[]) {
  const { from, to } = sparklineWindow(readTime);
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
  const list = sort ? lists(JSON.stringify([origin, sort]), () => readSortedListings(operations, sort, signal))
    .catch(() => null) : null;
  const ranking = await client.fetchQuery({
    queryKey: queryKeys.rankings(origin, category, null, marketLimits.rankingPage),
    queryFn: () => rankings(JSON.stringify([origin, category]), async () => {
      const response = await operations.call('IF_RANKINGS', { path: { category } }, { signal });
      if (response.data.snapshot.category !== category) throw new Error('Ranking category disagreement');
      return appendRankingPage(null, response);
    }),
  }).catch(() => null);
  if (!ranking) return;
  const pools = ranking.data.snapshot.items.map(row => row.poolAddress.toLowerCase());
  if (!pools.length) return;
  if (sparklines) startSparklines(reads, pools);
  const sorted = [...pools].sort();
  void client.prefetchQuery({
    queryKey: queryKeys.statsBatch(origin, sorted),
    queryFn: () => stats(JSON.stringify([origin, sorted]), () => fetchStatsBatch(operations, sorted, AbortSignal.timeout(2500))),
    staleTime: 10_000,
  });
  const rows = await list;
  if (!rows) return;
  // Keep the per-pool cache request-local, even for a shared list.
  const wanted = new Set(sorted);
  for (const row of rows) if (wanted.has(row.poolAddress)) seed(client, origin, row);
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
  if (!terminal && !explore && !await compactRequest(1024)) startFeed(reads);
  const category = explore === 'new' || explore === 'movers' || explore === 'volume' || explore === 'breakout' || explore === 'unusual' ? explore : 'trending';
  await Promise.all([startRanking(reads, category, !!explore), terminal && startRanking(reads, 'new')]);
  return <PublicHydration readTime={reads.readTime} state={publicState(reads.client)}>{children}</PublicHydration>;
}
