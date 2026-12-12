import { sharedPublicRead } from './shared-public-read';
import { validateCandles, type CandleInterval } from '@/core/market/candle-reader';
import { dehydrate, QueryClient } from '@tanstack/react-query';
import { Operations, SdkClient } from '@kindle/sdk';
import type { BackendOrigins } from '@/core/backend-origins';
import { queryKeys } from '@/core/query-keys';
import { fetchPlatformMetricsV2 } from '@/core/market/platform-metrics';
import { leaderboardLimit, readLeaderboard } from '@/core/market/leaderboard-reader';
import { readTrades } from '@/core/market/trades-reader';

/** A request-local, anonymous cache. Never pass session cookies or a wallet client. */
export function publicReads(origins: BackendOrigins, mediaOrigin = origins.metadata) {
  const market = new SdkClient({
    apiOrigin: origins.data, identityOrigin: origins.gateway, mediaOrigin,
    streamOrigin: origins.stream, approvedStreamOrigins: [origins.stream],
    production: process.env.NODE_ENV === 'production',
  }, (input, init) => fetch(input, { ...init, cache: 'no-store', credentials: 'omit' }));
  return { readTime: Date.now(), client: new QueryClient(), market, operations: new Operations(market) };
}

export type PublicReads = ReturnType<typeof publicReads>;

/** Pending promises stream with the route. Failed prefetches fall back to the normal browser reader. */
export function publicState(client: QueryClient) {
  return dehydrate(client, { shouldDehydrateQuery: query => query.state.status !== 'error' });
}

const traders = sharedPublicRead<Awaited<ReturnType<typeof readLeaderboard>>>();
const metrics = sharedPublicRead<Awaited<ReturnType<typeof fetchPlatformMetricsV2>>>();
const trades = sharedPublicRead<Awaited<ReturnType<typeof readTrades>>>();

export function startTraders({ client, market }: PublicReads) {
  void client.prefetchQuery({
    queryKey: queryKeys.leaderboard('trader', '24h', leaderboardLimit),
    queryFn: () => traders(market.config.apiOrigin, () => readLeaderboard(market, 'trader', '24h', leaderboardLimit, undefined, AbortSignal.timeout(2500))),
  });
}

export function startMetrics({ client, market, operations }: PublicReads) {
  void client.prefetchQuery({
    queryKey: queryKeys.platformStats(),
    queryFn: () => metrics(market.config.apiOrigin, () => fetchPlatformMetricsV2(operations, AbortSignal.timeout(2500))),
  });
}

export function startFeed({ client, operations }: PublicReads) {
  void client.prefetchQuery({
    queryKey: queryKeys.feed('relevance', null, 50),
    queryFn: () => operations.call('IF_CONNECTED_FEED', { query: { order: 'relevance', limit: 50 } }, { signal: AbortSignal.timeout(2500) }),
  });
}

export function startTrades({ client, market }: PublicReads, pool: string) {
  void client.prefetchQuery({
    queryKey: queryKeys.trades(market.config.apiOrigin, pool, null),
    queryFn: () => trades(JSON.stringify([market.config.apiOrigin, pool]), () => readTrades(market, pool, null, AbortSignal.timeout(2500))),
  });
}

export function startCandles({ client, operations }: PublicReads, pool: string, interval: CandleInterval, range: { from: number; to: number }, limit: number) {
  const from = new Date(range.from).toISOString();
  const to = new Date(range.to).toISOString();
  void client.prefetchQuery({
    queryKey: queryKeys.candles(pool, interval, from, to, limit),
    queryFn: async () => validateCandles(await operations.call('IF_CANDLES', {
      path: { poolAddress: pool }, query: { interval, from, to, limit },
    }, { signal: AbortSignal.timeout(2500) }), pool, interval),
  });
}
