'use client';
import { useParams } from 'next/navigation';
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useLaunchReceipt } from '@/widgets/create/receipt-market';
import { TokenMarketLoading } from '@/widgets/trading/token-market-layout';
import { dataApiUrl } from '@/core/sdk-config';
import { queryKeys } from '@/core/query-keys';
import { marketCachePolicy } from '@/core/cache-policy';
import type { StatsBatchResponse, PoolStats } from '@/core/market/use-stats-batch';

// Reuse the row the visitor just tapped. A token alias or a stale batch
// stays on the skeleton until the server resolves authoritative figures.
function recentStats(client: QueryClient, address: string) {
  const pool = address.toLowerCase();
  const batches = client.getQueryCache().findAll({ queryKey: queryKeys.statsBatch(dataApiUrl(''), []) });
  for (const batch of batches.sort((a, b) => b.state.dataUpdatedAt - a.state.dataUpdatedAt)) {
    if (!batch.queryKey.includes(pool) || batch.state.status !== 'success' ||
        batch.isStaleByTime(marketCachePolicy.statsBatch.staleTime)) continue;
    const response = batch.state.data as StatsBatchResponse;
    if (response.quality === 'stale' || response.quality === 'quarantined') continue;
    const row = response.data.items.find(item => item.poolAddress.toLowerCase() === pool);
    if (row) return row;
  }
}

export default function Loading({ stats }: { stats?: PoolStats | null } = {}) {
  const { address } = useParams<{ address: string }>();
  const launch = useLaunchReceipt(address ?? '');
  const client = useQueryClient();
  const figures = stats === undefined && address && !launch ? recentStats(client, address) : stats;
  return <TokenMarketLoading launch={launch} figures={figures} />;
}
