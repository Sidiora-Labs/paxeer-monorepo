'use client';
import { ReceiptMarket, FinishDetails, useLaunchReceipt } from '@/widgets/create/receipt-market';
import { statsMarketCap } from '@/core/market/pool-stats-display';
import type { PoolStats } from '@/core/market/pool-resolver';
import { formatCompactUsd, formatCount } from '@/utils/format';
import { surfaceSpacing } from '@/app/presentation-tokens';
import { Suspense, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import dynamic from 'next/dynamic';
import PremiumErrorBoundary from '@/ui/common/error-boundary';
import { Hourglass, SearchX } from 'lucide-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { queryKeys } from '@/core/query-keys';
import { Button, EmptyState, Skeleton } from '@/ui/primitives';
import { PoolNotFoundError, readPoolRegistry, registryFallback, type PoolRegistryReader } from '@/core/market/pool-resolver';
import { usePoolSnapshot } from '@/core/market/use-pool-snapshot';
import { useMarketLive } from '@/page-modules/token/market-session-context';
import { priceNumber } from '@/page-modules/token/market-presentation';
import { HotCalloutsPanel } from '@/widgets/social/hot-callouts-panel';
import TokenHeader from '@/widgets/coin/token-header';
import FreshnessNotice from '@/widgets/coin/freshness-notice';
import StatsAuditPanel from '@/widgets/coin/stats-audit-panel';
import PoolInfoCard from '@/widgets/coin/pool-info-card';
import CreatorCard from '@/widgets/coin/creator-card';
import McAthCard from '@/widgets/coin/mc-ath-card';
import CreatorRewardsCard from '@/widgets/coin/creator-rewards-card';
import ChainRevenue from '@/widgets/holder-rewards/chain-revenue';
import CoinTabs from '@/widgets/coin/coin-tabs';
import TokenDescription from './token-description';
import type { InitialPoolStreams } from '@/core/clients/livestream-api';
import type { InitialChainRevenue } from '@/widgets/holder-rewards/chain-revenue-reader';
import TradePanel from './trade-panel';
import LiveStream from './live-stream';
import TvChart, { ChartLoading, CoinChartHost } from './tv-chart';
import { CHART_DEFAULT_HEIGHT } from '@/widgets/coin/use-chart-settings';
import { projectPreviewStats } from '@/core/market/preview-stats';
import { tradePreviewStatsEnabled } from '@/page-modules/token/trade-preview';
import { useEarlyHolderCount } from '@/core/market/use-early-holder-count';
import type { PoolActivityProjection } from '@/core/market/use-pool-activity';

// Allow room for the wrapped valuation row and its reconnect action. Long
// names and translated controls can still expand the card.
const chartCardClass = 'flex min-w-0 flex-col overflow-hidden rounded-lg border border-surface-3 bg-surface-1';
const headerSpace = 'min-h-68 sm:min-h-44 lg:min-h-40';
const toolbarSpace = 'min-h-26 sm:min-h-16';

function PriceChartSkeleton() {
  return (
    <>
      <div aria-hidden className={toolbarSpace} />
      <div className="relative w-full" style={{ height: CHART_DEFAULT_HEIGHT }}>
        <ChartLoading />
      </div>
    </>
  );
}

function TradePanelSkeleton() {
  return <Skeleton variant="block" height={surfaceSpacing(80)} label="trade panel" />;
}

const MobileTradeDrawer = dynamic(() => import('./mobile-trade-drawer'), { ssr: false });

const gridClass = [
  'grid grid-cols-1 items-start gap-3',
  'lg:grid-cols-[minmax(0,1fr)_min(var(--spacing-right-rail-width),calc(var(--sl-shell-layout-space)*80))] lg:grid-rows-[auto_1fr]',
  'xl:grid-cols-[min(var(--spacing-callout-column-width),calc(var(--sl-shell-layout-space)*75))_minmax(0,1fr)_min(var(--spacing-right-rail-width),calc(var(--sl-shell-layout-space)*80))]',
  '2xl:grid-cols-[min(var(--spacing-callout-column-width-wide),calc(var(--sl-shell-layout-space)*85))_minmax(0,1fr)_min(var(--spacing-right-rail-width-wide),calc(var(--sl-shell-layout-space)*90))]',
].join(' ');
/**
 * The callouts feed scrolls inside a viewport-high column. It is deliberately not `position: sticky`:
 * the shell's `<main>` is the nearest scroll container, so a sticky offset there resolves against
 * main's top padding and pushes this column below the other two instead of keeping it flush.
 */
const calloutColumnClass = 'xl:flex xl:max-h-[calc(100dvh-var(--shell-top))] xl:flex-col xl:overflow-y-auto';

export function CoinChartLayout({ children }: { children: ReactNode }) {
  return <CoinChartHost grid={gridClass}>{children}</CoinChartHost>;
}

const subscribe = () => () => {};
const showDocument = () => true;
const showImmediately = () => !window.matchMedia('(max-width: 767px)').matches;

// Keep the streamed document on hydration. On a phone tap, commit the
// figures and chart before mounting the rest of the market in a second pass.
export function FirstMarketPaint({ fallback, children }: { fallback: ReactNode; children: ReactNode }) {
  const initial = useSyncExternalStore(subscribe, showImmediately, showDocument);
  const [ready, setReady] = useState(initial);
  useEffect(() => {
    if (ready) return;
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => setReady(true));
    });
    return () => cancelAnimationFrame(frame);
  }, [ready]);
  return ready ? children : fallback;
}

/** The coin route keeps its market sections in place while the server resolves the address. */
export function TokenMarketLoading({ launch, figures }: { launch?: ReturnType<typeof useLaunchReceipt>; figures?: PoolStats | null } = {}) {
  const cap = statsMarketCap(figures).value;
  return (
    <div aria-busy="true" aria-label="Loading coin market" className="@container/market flex w-full min-w-0 flex-col gap-2 p-2 pb-36 motion-reduce:[&_*]:animate-none motion-reduce:[&_*]:transition-none sm:p-3 lg:pb-3">
      {launch && <ReceiptMarket launch={launch}><FinishDetails launch={launch} /></ReceiptMarket>}
      <div className={gridClass}>
        <aside aria-label="Loading hot callouts" className={`hidden min-w-0 xl:col-start-1 xl:row-start-1 xl:row-span-2 ${calloutColumnClass}`}>
          <Skeleton variant="rows" rows={4} label="hot callouts" />
        </aside>
        <div className="flex min-w-0 flex-col gap-2 lg:col-start-1 lg:row-start-1 xl:col-start-2">
          <div className={chartCardClass}>
            <header className={`${headerSpace} flex flex-wrap content-start items-start gap-3 p-3`}>
              <Skeleton variant="block" width={surfaceSpacing(16)} height={surfaceSpacing(16)} label="coin image" />
              <div className="flex min-w-0 flex-1 flex-col gap-2 [&>*]:max-w-full"><Skeleton variant="text" width={surfaceSpacing(40)} /><Skeleton variant="text" width={surfaceSpacing(60)} /></div>
              {cap !== null && figures?.holderCount != null && (
                <dl className="flex w-full gap-6 text-xs text-text-muted">
                  <div><dt>Market cap</dt><dd className="text-xl font-bold text-text">{formatCompactUsd(cap, { raw: true, compact: true })}</dd></div>
                  <div><dt>Holders</dt><dd className="text-base font-semibold text-text">{formatCount(figures.holderCount)}</dd></div>
                </dl>
              )}
            </header>
            {launch ? <Skeleton variant="block" className="h-48 lg:h-[calc(var(--sl-space)*150)]" label="price chart" /> : <PriceChartSkeleton />}
          </div>
        </div>
        <aside aria-label="Loading trade and coin details" className="grid min-w-0 grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-1 lg:gap-4 lg:col-start-2 lg:row-start-1 lg:row-span-2 xl:col-start-3">
          <div className={launch ? "min-w-0" : "hidden min-w-0 lg:block"}><TradePanelSkeleton /></div>
          <Skeleton variant="rows" rows={4} label="coin details" />
        </aside>
        <div className="order-1 min-w-0 lg:order-none lg:col-start-1 lg:row-start-2 xl:col-start-2">
          <Skeleton variant="block" height={surfaceSpacing(60)} label="coin activity" />
        </div>
      </div>
    </div>
  );
}

/** Description section of the side card. */
function DescriptionCard({ poolAddress }: { poolAddress: string }) {
  return (
    <section data-coin-section="description" aria-labelledby="description-card-title" className="flex flex-col gap-2 p-4">
      <h2 id="description-card-title" className="text-base font-semibold text-text">Description</h2>
      <TokenDescription poolAddress={poolAddress} />
    </section>
  );
}

/**
 * Neutral state for an address no pool or token resolves to (the resolver answered 404). Not an
 * error: nothing failed, the coin simply does not exist, so there is no reconnect banner or retry.
 */
export function CoinNotFound({ poolAddress }: { poolAddress: string }) {
  return (
    <div data-market-pool={poolAddress.toLowerCase()} data-coin-state="not-found" className="flex w-full flex-col p-2 sm:p-3">
      <section aria-label="Coin not found" className="mx-auto w-full max-w-xl rounded-md bg-surface-1">
        <EmptyState
          icon={SearchX}
          headingLevel={2}
          title="Coin not found"
          body="No coin matches this address. Check the link, or browse the coins trading now."
          action={<Button variant="primary" size="md" href="/explore">Browse coins</Button>}
        />
      </section>
    </div>
  );
}

/** How often the coin page asks again for a pool that is still being indexed. */
const INDEXING_RECHECK_MS = 15000;

/**
 * A coin the on-chain registry knows while pool detail and search both miss: it was created and the
 * indexer has not reached it yet. Not "Coin not found": the chain-backed trade panel works already,
 * and the market sections appear once indexing finishes.
 */
export function CoinIndexing({ poolAddress, trading }: { poolAddress: string; trading: ReactNode }) {
  return (
    <div data-market-pool={poolAddress.toLowerCase()} data-coin-state="indexing" className="flex w-full flex-col gap-2 p-2 pb-36 sm:p-3 lg:pb-3">
      <div className="mx-auto grid w-full max-w-4xl grid-cols-1 items-start gap-2 lg:grid-cols-[minmax(0,1fr)_min(var(--spacing-right-rail-width),calc(var(--sl-shell-layout-space)*80))]">
        <section aria-label="Coin indexing" aria-live="polite" className="min-w-0 rounded-md bg-surface-1">
          <EmptyState
            icon={Hourglass}
            headingLevel={2}
            title="This coin is being indexed"
            body="It is live on chain and you can trade it now. Its chart, holders and details appear here once indexing finishes, usually within a few minutes."
          />
        </section>
        <aside aria-label="Trade this coin" className="min-w-0">{trading}</aside>
      </div>
    </div>
  );
}

/** Coin page: hot callouts column, main column (header, chart, tabs) and the right rail; stacks to a single column with the trade drawer on small screens. */
export default function TokenMarketLayout({ poolAddress, initialStreams, initialRevenue, registry = readPoolRegistry }: { poolAddress: string; initialStreams?: InitialPoolStreams; initialRevenue?: InitialChainRevenue; registry?: PoolRegistryReader }) {
  const launch = useLaunchReceipt(poolAddress);
  const cache = useQueryClient();
  const publishedToken = launch?.published ? launch.token : undefined;
  useEffect(() => {
    if (!publishedToken) return;
    // The header may have cached the empty logo while the worker was running.
    void cache.invalidateQueries({ queryKey: queryKeys.tokenMetadata(publishedToken) });
    void cache.invalidateQueries({ queryKey: queryKeys.poolSnapshot(poolAddress) });
  }, [cache, poolAddress, publishedToken]);
  const snapshot = usePoolSnapshot(poolAddress);
  const data = snapshot.data ?? null;
  const pool = data?.pool.poolAddress ?? null;
  const detailMiss = snapshot.isError && snapshot.error instanceof PoolNotFoundError;
  /**
   * Pool detail and search both missed. Before answering "Coin not found", ask the on-chain registry:
   * a pool it knows exists and is waiting for the indexer. A failed registry read counts as a miss.
   */
  const onChain = useQuery({
    queryKey: ['pool-registry', '125', poolAddress.toLowerCase()],
    queryFn: ({ signal }) => registryFallback(poolAddress, registry, signal),
    enabled: detailMiss && !launch,
    retry: false,
    staleTime: INDEXING_RECHECK_MS,
  });
  const indexing = detailMiss && !!onChain.data;
  const registryPending = detailMiss && onChain.isPending;
  const notFound = detailMiss && !indexing && !registryPending;
  // useMarketQuery returns a new wrapper on every render. Keep the timer
  // independent of live updates and publication progress.
  const refetch = useRef(snapshot.refetch);
  useEffect(() => { refetch.current = snapshot.refetch; }, [snapshot.refetch]);
  const launchedAt = launch?.launchedAt;
  useEffect(() => {
    if (launchedAt !== undefined && !pool) {
      if (snapshot.isFetching || document.hidden || !detailMiss) return;
      const delay = Date.now() - launchedAt < 60000 ? 310 : INDEXING_RECHECK_MS;
      const timer = setTimeout(() => { void refetch.current(); }, delay);
      return () => clearTimeout(timer);
    }
    if (!indexing) return;
    const timer = setInterval(() => { if (!document.hidden) void refetch.current(); }, INDEXING_RECHECK_MS);
    return () => clearInterval(timer);
  }, [indexing, launchedAt, pool, snapshot.isFetching, detailMiss]);
  /**
   * One live session per coin page, keyed by the resolved pool. It starts only once resolution has
   * settled and never for a coin the resolver answered 404 for: an unknown address must not poll
   * `/v2/snapshots` for topics that cannot exist. A transient resolver failure (not a 404) still
   * starts the session on the URL address so live data can recover.
   */
  /**
   * Resolution has settled at least once for this address. Sticky on purpose: React Query puts a
   * failed query with no data back to `pending` whenever a new observer mounts and refetches it, and
   * the frames below mount such observers. Gating them on `isPending` alone would unmount them on
   * that refetch and remount them on the next failure, a tight refetch loop.
   */
  const [settledFor, setSettledFor] = useState<string | null>(null);
  useEffect(() => { if (!snapshot.isPending) setSettledFor(poolAddress); }, [snapshot.isPending, poolAddress]);
  const settled = !snapshot.isPending || settledFor === poolAddress;
  const live = useMarketLive(pool ?? poolAddress, { enabled: settled && !detailMiss, poolDetail: data, chart: true });
  const price = priceNumber(live.state.price);
  const liveStats = useMemo(() => {
    if (!tradePreviewStatsEnabled() || !live.state.stats) return live.state.stats;
    const overlays = live.session.getProjectionOverlays();
    return projectPreviewStats(
      live.state.stats,
      live.allPreviews,
      data?.pool.tokenAddress,
      data?.token?.decimals,
      overlays.map(fill => ({ ...fill.row.position, spotWad: fill.spotWad })),
      overlays,
    );
  }, [data?.pool.tokenAddress, data?.token?.decimals, live.allPreviews, live.session, live.state.stats]);
  const activityProjection = useMemo<PoolActivityProjection>(() => ({
    servedStats: live.session.getStatsBase() ?? data?.stats ?? null,
    previews: tradePreviewStatsEnabled() ? live.allPreviews : [],
    overlays: live.session.getProjectionOverlays(),
  }), [data?.stats, live.allPreviews, live.session, live.state.stats]);
  const earlyHolder = useEarlyHolderCount({ pool: (pool ?? poolAddress).toLowerCase(), liveStats, previews: live.allPreviews, enabled: tradePreviewStatsEnabled() });
  if (launch && !pool) return <TokenMarketLoading launch={launch} />;
  if (notFound) return <CoinNotFound poolAddress={poolAddress} />;
  if (registryPending) return <TokenMarketLoading />;
  if (indexing && onChain.data) {
    const chainPool = onChain.data.poolAddress;
    return (
      <CoinIndexing
        poolAddress={poolAddress}
        trading={<>
          <div className="hidden min-w-0 lg:block">
            <PremiumErrorBoundary area="TradePanel">
              <Suspense fallback={<TradePanelSkeleton />}><TradePanel poolAddress={chainPool} /></Suspense>
            </PremiumErrorBoundary>
          </div>
          <MobileTradeDrawer poolAddress={chainPool} />
        </>}
      />
    );
  }
  /**
   * The pool the market frames render for. Once resolution settles without a 404 the URL already
   * names the pool, so a failed snapshot degrades values to dashes instead of removing the chart,
   * trade panel, tabs and trade drawer. While resolution is pending nothing that opens market
   * traffic mounts (an unknown address must not poll before its 404 arrives).
   */
  const marketPool = pool ?? (settled ? poolAddress : null);
  // The chart is not live only when the service says so: the pool envelope answers stale while the canonical
  // source is behind, and its watermark is the chain time it stands at (the time the coin header shows).
  const chartStale = data?.quality === 'stale';
  const chartSourceTime = data?.watermark?.observedAt ?? data?.stats?.watermark.observedAt ?? null;
  const trading = (
    <div className="coin-side-trade hidden min-w-0 lg:block">
      <PremiumErrorBoundary area="TradePanel">
        <Suspense fallback={<TradePanelSkeleton />}>
          {marketPool ? <TradePanel poolAddress={marketPool} presentation="section" /> : <TradePanelSkeleton />}
        </Suspense>
      </PremiumErrorBoundary>
    </div>
  );
  const notice = !settled ? null : <FreshnessNotice freshness={live.freshness} stream={live.state.stream} error={live.state.error} noTradesYet={live.state.noTradesYet} onReconnect={() => { void live.session.start(); }} />;
  return (
    <div
      data-market-pool={poolAddress.toLowerCase()}
      data-market-stream={live.state.stream}
      data-market-freshness={live.freshness}
      data-market-snapshot={pool ? 'ready' : settled ? 'failed' : 'pending'}
      className="@container/market flex w-full min-w-0 flex-col gap-2 p-2 pb-36 motion-reduce:[&_*]:animate-none motion-reduce:[&_*]:transition-none sm:p-3 lg:pb-3"
    >
      {launch && <FinishDetails launch={launch} preview />}
      <div className={gridClass}>
        <aside aria-label="Hot callouts" className={`hidden min-w-0 rounded-lg border border-surface-3 bg-surface-1 xl:col-start-1 xl:row-start-1 xl:row-span-2 ${calloutColumnClass}`}>
          <PremiumErrorBoundary area="Callouts">
            <HotCalloutsPanel poolAddress={pool} initialFeed={pool ? 'coin' : 'hot'} />
          </PremiumErrorBoundary>
        </aside>
        <div className="flex min-w-0 flex-col gap-2 lg:col-start-1 lg:row-start-1 xl:col-start-2">
          <div data-coin-chart-card className="flex min-w-0 flex-col overflow-hidden rounded-lg border border-surface-3 bg-surface-1">
            <PremiumErrorBoundary area="Token header">
              <div className={headerSpace}><TokenHeader poolAddress={poolAddress} liveStats={liveStats} livePrice={price} previewPrice={live.previews?.[0]?.priceWad} now={live.now} notice={notice} noTradesYet={live.state.noTradesYet} earlyHolderCount={earlyHolder.count} /></div>
            </PremiumErrorBoundary>
            <PremiumErrorBoundary area="TvChart">
              <Suspense fallback={<PriceChartSkeleton />}>
                {marketPool ? <TvChart poolAddress={marketPool} symbol={data?.token?.symbol} market={live.session} previews={live.allPreviews} stale={chartStale} staleSourceTime={chartSourceTime} /> : <PriceChartSkeleton />}
              </Suspense>
            </PremiumErrorBoundary>
          </div>
        </div>
        <aside aria-label="Trade and coin details" className="coin-side-card order-1 flex min-w-0 flex-col overflow-hidden rounded-lg border border-surface-3 bg-surface-1 lg:order-none lg:col-start-2 lg:row-start-1 lg:row-span-2 xl:col-start-3">
          {trading}
          {pool ? (
            <PremiumErrorBoundary area="LiveStream">
              <Suspense fallback={null}>
                <div className="min-w-0 empty:hidden"><LiveStream poolAddress={pool} initial={initialStreams} /></div>
              </Suspense>
            </PremiumErrorBoundary>
          ) : null}
          <PremiumErrorBoundary area="Stats"><StatsAuditPanel poolAddress={poolAddress} liveStats={liveStats} projection={activityProjection} earlyHolderCount={earlyHolder.count} /></PremiumErrorBoundary>
          <PremiumErrorBoundary area="Pool info"><PoolInfoCard poolAddress={poolAddress} liveStats={liveStats}><PremiumErrorBoundary area="Market cap"><McAthCard poolAddress={poolAddress} liveStats={liveStats} /></PremiumErrorBoundary></PoolInfoCard></PremiumErrorBoundary>
          <PremiumErrorBoundary area="Creator"><CreatorCard poolAddress={poolAddress} /></PremiumErrorBoundary>
          <PremiumErrorBoundary area="Description"><DescriptionCard poolAddress={poolAddress} /></PremiumErrorBoundary>
          <PremiumErrorBoundary area="Creator rewards"><CreatorRewardsCard poolAddress={poolAddress} /></PremiumErrorBoundary>
          <PremiumErrorBoundary area="Chain revenue"><ChainRevenue poolAddress={pool ?? poolAddress} initial={initialRevenue} /></PremiumErrorBoundary>
        </aside>
        {marketPool ? <MobileTradeDrawer poolAddress={marketPool} /> : null}
        <div className="order-2 min-w-0 lg:order-none lg:col-start-1 lg:row-start-2 xl:col-start-2">
          {marketPool ? (
            <PremiumErrorBoundary area="Coin tabs"><CoinTabs poolAddress={marketPool} live={live} price={price} ariaLabel={data ? 'Market activity' : 'Coin details'} earlyHolder={earlyHolder} /></PremiumErrorBoundary>
          ) : <Skeleton variant="block" height={surfaceSpacing(60)} label="coin details" />}
        </div>
      </div>
    </div>
  );
}
