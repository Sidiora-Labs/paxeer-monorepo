import type { ReactNode } from 'react';
import { Operations, SdkClient } from '@kindle/sdk';
import { dehydrate, HydrationBoundary, QueryClient } from '@tanstack/react-query';
import { backendConfiguration } from '@/core/backend-origins';
import { queryKeys } from '@/core/query-keys';
import { appendRankingPage, marketLimits } from '@/page-modules/token/market-session';

/** Home streams the first rows under the route loading boundary. Explore streams the query. */
export async function TrendingBoundary({ children, renderRows = false }: { children: ReactNode; renderRows?: boolean }) {
  const { origins } = backendConfiguration();
  if (!origins) return children;
  const operations = new Operations(new SdkClient({
    apiOrigin: origins.data,
    identityOrigin: origins.gateway,
    mediaOrigin: origins.metadata,
    streamOrigin: origins.stream,
    approvedStreamOrigins: [origins.stream],
    production: process.env.NODE_ENV === 'production',
  }, (input, init) => fetch(input, { ...init, cache: 'no-store' })));
  const client = new QueryClient();
  const ranking = client.prefetchQuery({
    queryKey: queryKeys.rankings(origins.data, 'trending', null, marketLimits.rankingPage),
    queryFn: async () => {
      const response = await operations.call('IF_RANKINGS', { path: { category: 'trending' } },
        { signal: AbortSignal.timeout(2500) });
      if (response.data.snapshot.category !== 'trending') throw new Error('Ranking category disagreement');
      return appendRankingPage(null, response);
    },
    retry: false,
  });
  if (renderRows) await ranking;
  const state = dehydrate(client, { shouldDehydrateQuery: query => query.state.status !== 'error' });
  return <HydrationBoundary state={state}>{children}</HydrationBoundary>;
}
