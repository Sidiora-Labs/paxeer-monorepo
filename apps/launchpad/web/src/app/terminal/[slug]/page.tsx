import { compactRequest } from '../../public-viewport';
import { detailListing } from '@/core/market/listing-reader';
import { notFound } from 'next/navigation';
import { startRanking } from '../../trending-boundary';
import { statsWindows, windowSpecs, windowRange } from '@/widgets/terminal/right-rail/window-range';
import { publicReads, publicState, startTrades, startCandles } from '../../public-reads';
import { fetchTokenMetadata } from '@/core/clients/metadata';
import { PublicHydration } from '@/core/market/public-hydration';
import { decodeV2Contract } from '@kindle/sdk';
import { backendOrigins } from '@/core/backend-origins';
import { marketCachePolicy } from '@/core/cache-policy';
import { resolvePoolSnapshot } from '@/core/market/pool-resolver';
import { queryKeys } from '@/core/query-keys';
import TerminalModule from '@/page-modules/terminal';
import { parseTerminalSlug } from '@/widgets/terminal/sub-nav';

interface Props { params: Promise<{ slug: string }>; }

export const metadata = { title: 'Terminal' };

export default async function TerminalSlugPage({ params }: Props) {
  const { slug } = await params;
  const target = parseTerminalSlug(slug);
  if (target.kind === 'invalid') notFound();
  if (target.kind === 'pool') {
    const origins = backendOrigins();
    const reads = publicReads(origins);
    const { market, client, operations } = reads;
    // On phones the pair lists are mounted only when the visitor opens the sheet.
    const compact = await compactRequest(1024);
    const trending = !compact && startRanking(reads, 'trending');
    const newest = !compact && startRanking(reads, 'new');
    const snapshot = client.prefetchQuery({
      queryKey: queryKeys.poolSnapshot(target.pool),
      queryFn: async ({ signal }) => {
        const data = await resolvePoolSnapshot(target.pool, { operations }, signal, (pool, token, detail) => {
          if (detail && detail.data.pool.quoteAssetDecimals === 6) {
            client.setQueryData(queryKeys.poolDetail(origins.data, pool), detail);
            client.setQueryData(queryKeys.poolDetailListings(origins.data, [pool]), {
              listings: { [pool]: detailListing(detail, pool) }, omissions: {},
            });
          }
          startTrades(reads, pool);
          const now = reads.readTime;
          for (const window of statsWindows) {
            const spec = windowSpecs[window];
            startCandles(reads, pool, spec.interval, windowRange(window, now), spec.buckets + 1);
          }
          void client.prefetchQuery({
            queryKey: queryKeys.tokenMetadata(token),
            queryFn: () => fetchTokenMetadata(token, AbortSignal.timeout(2500)),
          });
        });
        const { poolAddress, tokenAddress } = data.pool;
        if (poolAddress !== target.pool) client.setQueryData(queryKeys.poolSnapshot(poolAddress), data);
        if (data.metadata) client.setQueryData(['metadata-v2', 125, tokenAddress], data.metadata);
        const q = data.token?.symbol?.trim();
        if (q) void client.prefetchQuery({
          queryKey: queryKeys.similarPools(origins.data, q),
          queryFn: async () => {
            const result = await operations.call('IF_SEARCH', { query: { q, type: 'pool', limit: 10 } }, { signal: AbortSignal.timeout(2500) });
            if (result.quality === 'quarantined') throw new Error('Search integrity quarantined');
            return result.data.items;
          },
        });
        return data;
      },
      ...marketCachePolicy.poolSnapshot,
    });
    const price = client.prefetchQuery({
      queryKey: queryKeys.poolPriceSnapshot(target.pool),
      queryFn: async ({ signal }) => {
        const topic = `market.price.${target.pool}`;
        const response = await market.requestV2(`/v2/snapshots?topics=${encodeURIComponent(topic)}`, 'TopicSnapshotReadResponse', { signal, authenticated: false, idempotentRead: true });
        if (response.quality === 'quarantined' || response.watermark?.integrity === 'quarantined') throw new Error('Market integrity quarantined');
        const entry = response.data.snapshot.topics.find(item => item.topic === topic);
        if (entry?.watermark?.integrity === 'quarantined') throw new Error('Market integrity quarantined');
        return entry ? decodeV2Contract('Price', entry.payload) : null;
      },
      ...marketCachePolicy.poolSnapshot,
    });
    await Promise.all([snapshot, price, trending, newest]);
    return <PublicHydration readTime={reads.readTime} state={publicState(client)}><TerminalModule slug={target.pool} /></PublicHydration>;
  }
  return <TerminalModule slug={target.view} />;
}
