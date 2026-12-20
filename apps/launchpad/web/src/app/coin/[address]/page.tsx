import type { Metadata } from 'next';
import { cache, Suspense } from 'react';
import { ChartDocuments, ChartPricePreview } from '@/widgets/trading/tv-chart';
import { chartStream, readChartSeed } from './chart-seed';
import { readDailyPreview } from './price-preview';
import Loading from './loading';
import { FirstMarketPaint } from '@/widgets/trading/token-market-layout';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { shouldServeStreamingMetadata } from 'next/dist/server/lib/streaming-metadata';
import { Operations, SdkClient } from '@kindle/sdk';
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
import { PRODUCT_DESCRIPTION, PRODUCT_NAME } from '@/core/brand';
import { metadataApiUrl } from '@/core/sdk-config';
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
const readPoolSnapshot = cache(async (poolAddress: string, referrer: string): Promise<Pick<CoinInitialSnapshot, 'data' | 'failure'>> => {
  const origins = backendConfiguration().origins;
  if (!origins) return { data: null, failure: null };
  const operations = new Operations(coinClients(origins, referrer).client);
  const queries = new QueryClient();
  try {
    const data = await queries.fetchQuery({
      queryKey: queryKeys.poolSnapshot(poolAddress),
      queryFn: ({ signal }) => resolvePoolSnapshot(poolAddress, { operations }, signal, (pool, stats) => {
        chartStream(poolAddress).resolve(pool, stats);
        // Overlap these with metadata. The page awaits this same request-scoped promise.
        void readPanels(pool, referrer, true).catch(() => undefined);
      }),
      ...marketCachePolicy.poolSnapshot,
    });
    return { data, failure: null };
  } catch (error) {
    return { data: null, failure: snapshotFailure(error) };
  } finally {
    chartStream(poolAddress).resolve(null);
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
  const title = `${displayCoinText(token.name, tokenAddress)} (${displayCoinText(token.symbol, tokenAddress)})`;
  const description = data.metadata?.description?.trim() || PRODUCT_DESCRIPTION;
  // The public logo route serves the approved asset by token address.
  const logo = token.logoAssetId ? metadataApiUrl(`/logo/${tokenAddress.toLowerCase()}.png`) : null;
  return {
    title,
    description,
    ...(logo && {
      openGraph: { title, description, siteName: PRODUCT_NAME, type: 'website', images: [{ url: logo, alt: title }] },
    }),
  };
}

export default async function CoinPage({ params, searchParams }: Props) {
  const { address } = await params;
  if (!COIN_ADDRESS.test(address)) notFound();
  const poolAddress = address.toLowerCase();
  if (!backendConfiguration().origins) return null;
  return (
    <>
      <Suspense fallback={null}><Preview address={poolAddress} searchParams={searchParams} /></Suspense>
      <Suspense fallback={null}><Opening address={poolAddress} /></Suspense>
      <Suspense fallback={<Loading />}><Market poolAddress={poolAddress} searchParams={searchParams} /></Suspense>
    </>
  );
}

async function Preview({ address, searchParams }: { address: string; searchParams: Props['searchParams'] }) {
  const { data } = await readPoolSnapshot(address, await referringUrl(address, searchParams));
  if (!data || data.quality === 'stale') return null;
  const preview = await readDailyPreview(data.pool.poolAddress, data.createdAt);
  return preview ? <ChartPricePreview preview={preview} /> : null;
}

async function Opening({ address }: { address: string }) {
  const seed = await readChartSeed(address);
  return seed ? <ChartDocuments seed={seed} /> : null;
}

async function Market({ poolAddress, searchParams }: { poolAddress: string; searchParams: Props['searchParams'] }) {
  const referrer = await referringUrl(poolAddress, searchParams);
  // Validated detail already contains the figures. Keep metadata and the
  // three panels in flight while the route displays those figures.
  const read = readPoolSnapshot(poolAddress, referrer);
  let { stats } = await chartStream(poolAddress).identity;
  if (!stats) {
    const { data } = await read;
    stats = data && data.quality !== 'stale' ? data.stats : null;
  }
  const fallback = <Loading stats={stats} />;
  const panels = <Panels poolAddress={poolAddress} referrer={referrer} read={read} />;
  return (
    <Suspense fallback={fallback}>
      {stats ? <FirstMarketPaint fallback={fallback}>{panels}</FirstMarketPaint> : panels}
    </Suspense>
  );
}

async function Panels({ poolAddress, referrer, read: pending }: {
  poolAddress: string; referrer: string; read: ReturnType<typeof readPoolSnapshot>;
}) {
  const read = await pending;
  const extras = read.data
    ? await readPanels(read.data.pool.poolAddress, referrer, true)
    : read.failure?.kind !== 'not-found' ? await readPanels(poolAddress, referrer, false) : {};
  const initialSnapshot = { ...read, ...extras, updatedAt: Date.now() };
  return <TokenModule poolAddress={poolAddress} initialSnapshot={initialSnapshot} />;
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
