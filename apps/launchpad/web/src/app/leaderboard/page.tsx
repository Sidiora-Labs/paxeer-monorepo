import { compactRequest } from '../public-viewport';
import { cupOperations, fetchCurrentCup } from '@/widgets/leaderboard/cups/cups-contract';
import { toUnsupported } from '@/core/market/unsupported';
import { queryKeys } from '@/core/query-keys';
import { PublicHydration } from '@/core/market/public-hydration';
import { backendConfiguration } from '@/core/backend-origins';
import { publicReads, publicState, startFeed, startTraders } from '../public-reads';
import type { Metadata } from 'next';
import LeaderboardModule from '@/page-modules/leaderboard';
import { PRODUCT_NAME } from '@/core/brand';

export const metadata: Metadata = { title: 'Leaderboard', description: `See the traders leading ${PRODUCT_NAME}.` };

export default async function LeaderboardPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const search = await searchParams;
  const page = <LeaderboardModule initialTab={typeof search.tab === 'string' ? search.tab : undefined} initialPeriod={typeof search.period === 'string' ? search.period : undefined} />;
  const { origins } = backendConfiguration();
  if (!origins) return page;
  const reads = publicReads(origins);
  startFeed(reads);
  if (await compactRequest(768)) startTraders(reads);
  void reads.client.prefetchQuery({
    queryKey: queryKeys.cupCurrent(),
    queryFn: () => fetchCurrentCup(reads.operations, AbortSignal.timeout(2500)).catch(error => {
      // Preserve an unserved route across the RSC boundary without serializing SDK errors.
      const marker = toUnsupported(cupOperations.current, error);
      if (marker?.status === 404 || marker?.status === 501) return marker;
      throw error;
    }),
  });
  return <PublicHydration state={publicState(reads.client)}>{page}</PublicHydration>;
}
