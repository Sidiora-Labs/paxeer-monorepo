import type { Metadata } from 'next';
import { cache } from 'react';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { shouldServeStreamingMetadata } from 'next/dist/server/lib/streaming-metadata';
import { Operations, SdkClient } from '@kindle/sdk';
import { parseOperationStats } from '@/widgets/social/social-transport';
import { fetchRisk } from '@/widgets/coin/risk-reader';
import { publicReads, publicState, startFeed, startTrades, startCandles } from '../../public-reads';
import { fetchTokenMetadata } from '@/core/clients/metadata';
import { PublicHydration } from '@/core/market/public-hydration';
import { QueryClient } from '@tanstack/react-query';
import TokenModule, { type CoinInitialSnapshot } from '@/page-modules/token';
import { snapshotFailure } from '@/page-modules/token/snapshot-failure';
import { backendConfiguration } from '@/core/backend-origins';
import { marketCachePolicy } from '@/core/cache-policy';
import { resolvePoolSnapshot } from '@/core/market/pool-resolver';
import { queryKeys } from '@/core/query-keys';
import { readHoldersPage } from '@/core/market/holders-reader';
import { getPoolStreams } from '@/core/clients/livestream-api';
import { readChainRevenue } from '@/widgets/holder-rewards/chain-revenue-reader';
import { homeChainClient } from '@/widgets/trade/home-chain';
import { getPaxeerRpcUrl } from '@/core/rpc';
import { userFacingMessage } from '@/core/user-facing-error';
import { displayCoinText } from '@/utils/coin-text';
import type { Address } from 'viem';

interface Props { params: Promise<{ address: string }>; searchParams: Promise<SearchParams>; }

type SearchParams = Record<string, string | string[] | undefined>;

const COIN_ADDRESS = /^0x[0-9a-fA-F]{40}$/;
/** The title when the coin cannot be read. */
const FALLBACK_TITLE = 'Coin market';
/** The title when the page's read answers that no such coin exists, as the page then says. */
const NOT_FOUND_TITLE = 'Coin not found';

/** The page's clients; the referrer carries the coin URL the visitor opened, query included. */
function coinClients(origins: NonNullable<ReturnType<typeof backendConfiguration>['origins']>, referrer: string) {
  const fetcher: typeof fetch = (input, init) => fetch(input, {
    ...init, cache: 'no-store', referrer, referrerPolicy: 'strict-origin-when-cross-origin',
  });
  const client = new SdkClient({
    apiOrigin: origins.data, identityOrigin: origins.gateway, mediaOrigin: origins.metadata,
    streamOrigin: origins.stream, approvedStreamOrigins: [origins.stream], production: process.env.NODE_ENV === 'production',
  }, fetcher);
  return { fetcher, client };
}

async function referringUrl(poolAddress: string, searchParams: Promise<SearchParams>): Promise<string> {
  const url = new URL(`/coin/${poolAddress}`, process.env.NEXT_PUBLIC_CANONICAL_ORIGIN || 'https://sidiora.fun');
  for (const [name, value] of Object.entries(await searchParams)) {
    for (const item of Array.isArray(value) ? value : value === undefined ? [] : [value]) url.searchParams.append(name, item);
  }
  return url.href;
}

/**
 * The pool snapshot read, once per request: the title and the page share it, so naming the coin
 * adds no request. Both get the same result; the page extends its own snapshot object, not this one.
 */
const coinReads = cache(() => publicReads(backendConfiguration().origins!));

const readPoolSnapshot = cache(async (poolAddress: string, referrer: string): Promise<Pick<CoinInitialSnapshot, 'data' | 'failure'>> => {
  const origins = backendConfiguration().origins;
  if (!origins) return { data: null, failure: null };
  const operations = new Operations(coinClients(origins, referrer).client);
  const queries = new QueryClient();
  try {
    const data = await queries.fetchQuery({
      queryKey: queryKeys.poolSnapshot(poolAddress),
      queryFn: ({ signal }) => resolvePoolSnapshot(poolAddress, { operations }, signal, (pool, token, detail) => {
        const reads = coinReads();
        if (detail && detail.data.pool.quoteAssetDecimals === 6) reads.client.setQueryData(queryKeys.poolDetail(origins.data, pool), detail);
        const gateway = new Operations(new SdkClient({ ...reads.market.config, apiOrigin: origins.gateway, mediaOrigin: origins.gateway }));
        void reads.client.prefetchQuery({
          queryKey: queryKeys.poolCallouts(pool, null),
          queryFn: async () => {
            const result = await gateway.call('IF_CALLOUT_LIST', { path: { poolAddress: pool }, query: { limit: 50 } }, { signal: AbortSignal.timeout(2500) });
            if (result.quality === 'quarantined' || result.watermark?.integrity === 'quarantined' || result.data.items.some(item => item.poolAddress.toLowerCase() !== pool)) throw new Error('Callout identity disagreement or integrity quarantine');
            return result;
          },
        });
        if (detail) {
          const wallet = detail.data.pool.creator.toLowerCase();
          void reads.client.prefetchQuery({
            queryKey: [...queryKeys.followStats(wallet), 'anonymous'],
            queryFn: async () => parseOperationStats(await gateway.call('IF_FOLLOW_STATS', { path: { wallet } }, { signal: AbortSignal.timeout(2500) }), wallet),
          });
        }
        startTrades(reads, pool);
        const to = Math.ceil(reads.readTime / 60_000) * 60_000;
        startCandles(reads, pool, '1h', { from: to - 86_400_000, to }, 40);
        if (origins.stats) void reads.client.prefetchQuery({
          queryKey: queryKeys.tokenRisk(pool),
          queryFn: () => fetchRisk(pool, AbortSignal.timeout(2500)),
        });
        void reads.client.prefetchQuery({
          queryKey: queryKeys.tokenMetadata(token),
          queryFn: () => fetchTokenMetadata(token, AbortSignal.timeout(2500)),
        });
        // Overlap these with metadata. The page awaits this same request-scoped promise.
        void readPanels(pool, referrer, true).catch(() => undefined);
      }),
      ...marketCachePolicy.poolSnapshot,
    });
    return { data, failure: null };
  } catch (error) {
    return { data: null, failure: snapshotFailure(error) };
  } finally {
    queries.clear();
  }
});

/**
 * True when the framework writes this metadata into the document head before the body: by user agent,
 * for the crawlers it treats as HTML-limited (next.config names no `htmlLimitedBots`, so its default
 * list). Those crawlers run no script, so for them notFound() here is the only not-found answer: the
 * head carries the not-found title and noindex. The status stays as the root loading boundary sent it.
 * Every other client, browsers included, gets the page titled "Coin not found" (streamed metadata):
 * its not-found state, or the indexing state when the on-chain registry knows a coin the indexer has
 * not reached yet.
 */
async function metadataPrecedesTheStream(): Promise<boolean> {
  const userAgent = (await headers()).get('user-agent');
  return !!userAgent && !shouldServeStreamingMetadata(userAgent, undefined);
}

export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  const { address } = await params;
  if (!COIN_ADDRESS.test(address)) return { title: FALLBACK_TITLE };
  const poolAddress = address.toLowerCase();
  const { data, failure } = await readPoolSnapshot(poolAddress, await referringUrl(poolAddress, searchParams));
  // Pool detail and search both answer that no such coin exists; a read that failed is not that answer.
  if (failure?.kind === 'not-found') {
    if (await metadataPrecedesTheStream()) notFound();
    return { title: NOT_FOUND_TITLE };
  }
  const token = data?.token;
  if (!token) return { title: FALLBACK_TITLE };
  const tokenAddress = token.address ?? data.pool.tokenAddress;
  return { title: `${displayCoinText(token.name, tokenAddress)} (${displayCoinText(token.symbol, tokenAddress)})` };
}

export default async function CoinPage({ params, searchParams }: Props) {
  const { address } = await params;
  if (!COIN_ADDRESS.test(address)) notFound();
  const poolAddress = address.toLowerCase();
  const origins = backendConfiguration().origins;
  // The root layout renders the backend configuration state.
  if (!origins) return null;
  const reads = coinReads();
  startFeed(reads);
  const referrer = await referringUrl(poolAddress, searchParams);
  const read = await readPoolSnapshot(poolAddress, referrer);
  const extras = read.data
    ? await readPanels(read.data.pool.poolAddress, referrer, true)
    : read.failure?.kind !== 'not-found' ? await readPanels(poolAddress, referrer, false) : {};
  const initialSnapshot = { ...read, ...extras, updatedAt: Date.now() };
  return <PublicHydration readTime={reads.readTime} state={publicState(reads.client)}>
    <TokenModule poolAddress={poolAddress} initialSnapshot={initialSnapshot} />
  </PublicHydration>;
}

// Identity can be a token alias. Only start these reads once the canonical pool is known.
const readPanels = cache(async (resolvedPool: string, referrer: string, known: boolean) => {
  const origins = backendConfiguration().origins;
  if (!origins) return {};
  const { fetcher, client } = coinClients(origins, referrer);
  const initialSnapshot: Pick<CoinInitialSnapshot, 'holders' | 'streams' | 'revenue'> = {};
  const root = homeChainClient({ registryNumber: 0, chainId: 125, rpcUrl: getPaxeerRpcUrl(), walletNetwork: null });
  const statsOrigin = origins.stats;
  await Promise.all([
    readChainRevenue(root, resolvedPool as Address, undefined).then(
      revenue => { initialSnapshot.revenue = { poolAddress: resolvedPool, data: revenue, error: '' }; },
      error => { initialSnapshot.revenue = { poolAddress: resolvedPool, data: null, error: userFacingMessage(error, 'Revenue epochs could not be loaded.') }; },
    ),
    ...(known ? [
      getPoolStreams(resolvedPool).then(
        streams => { initialSnapshot.streams = { poolAddress: resolvedPool, streams }; },
        () => { initialSnapshot.streams = { poolAddress: resolvedPool, streams: null }; },
      ),
      ...(statsOrigin ? [(async () => {
        const statsClient = new SdkClient({ ...client.config, apiOrigin: statsOrigin }, fetcher);
        const queries = new QueryClient();
        try {
          const holders = await queries.fetchQuery({
            queryKey: queryKeys.holders(statsOrigin, resolvedPool, null),
            queryFn: ({ signal }) => readHoldersPage(resolvedPool, null, signal, statsClient, fetcher),
            ...marketCachePolicy.holders,
          });
          initialSnapshot.holders = { origin: statsOrigin, data: holders, failure: null };
        } catch (error) {
          initialSnapshot.holders = { origin: statsOrigin, data: null, failure: snapshotFailure(error) };
        } finally { queries.clear(); }
      })()] : []),
    ] : []),
  ]);
  return initialSnapshot;
});
