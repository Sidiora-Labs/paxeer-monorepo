'use client';

/**
 * Token page. Phone: the chart card (price 28, change 15, plot, range control below), the
 * action band, the balance card, the fact cards, links and the token's activity.
 * Desktop: back to the Wallet, the identity row, then two columns (chart card; balance card
 * with the band, fact cards) and the activity below both.
 *
 * All data routes through TanStack Query hooks (`@/lib/queries`) so caches
 * are shared with the Wallet tab.
 */

import { useEffect, useMemo, useRef, useState, useCallback } from 'react';
import { useWallet, useWalletState } from '@/providers/WalletProvider';
import { formatBalance, formatPrice } from '@/lib/format';
import {
  usePortfolioQuery,
  usePaxPriceQuery,
  useTokenMetaQuery,
  useTokenPoolDataQuery,
  useTokenCandlesQuery,
  useCrossversePriceQuery,
  TIME_PERIODS,
  type TimePeriod,
} from '@/lib/queries';
import { getCrossverseSymbol } from '@/lib/api';
import { PAXEER_CONFIG } from '@/lib/constants';
import { networkForChainId } from '@/lib/networks';
import { preferencesRepository } from '@/platform/storage/repositories';
import { useTokenMarketSupplyQuery } from '@/lib/queries/tokenDetail';
import { openExplorerPath } from '@/lib/security/navigation';
import { FOCUS } from '@/components/ui/kit-styles';
import { tokenExplorerPath, type TokenActionRoute } from './navigation';
import { useTokenDetailWords } from './words';
import { SegmentedControl } from '@/components/ui/primitives';
import { TokenLogo } from '@/components/ui/identity';
import { useInterface } from '@/theme/interface';
import { TwoColumn } from '@/widgets/shell/desktop/TwoColumn';
import { SkeletonRows } from '@/widgets/portfolio/states';
import { fill, usePortfolioWords } from '@/widgets/portfolio/words';
import type { AppRoute } from '@/widgets/shell/useAppRoute';
import { tokenAmount } from '@/widgets/portfolio/figures';
import { PriceHero, type PriceChangeInfo } from './PriceHero';
import { PriceChart, type ChartPoint } from './PriceChart';
import { TokenActions } from './TokenActions';
import { PositionCard } from './PositionCard';
import { PerformanceCard } from './PerformanceCard';
import { MarketStatsCard } from './MarketStatsCard';
import { SecurityCard } from './SecurityCard';
import { SocialLinks } from './SocialLinks';
import { InfoCard } from './InfoCard';
import { ActivityFeed } from './ActivityFeed';
import { DetailSection } from './Section';
import { CHAIN_ID, TOKENS } from '@/lib/swap/sdk/addresses';
import {
  supportedTokenDecimals,
  useMarketDayQuery,
  useTokenDetailHistoryQuery,
  type TokenDetailHistoryRow,
} from './detailQueries';

const WPAX_BY_CHAIN: Readonly<Partial<Record<number, string>>> = {
  [CHAIN_ID]: TOKENS.WPAX9.address.toLowerCase(),
};

export function resolveTokenDetailIdentity(routeTokenId: string, chainId: number | null) {
  const normalizedId = routeTokenId.trim().toLowerCase();
  const routeAlias = normalizedId === 'pax' || normalizedId === 'wpax' ? normalizedId : null;
  const wrappedAddress = chainId === null ? undefined : WPAX_BY_CHAIN[chainId];
  const tokenId = routeAlias === 'wpax' && wrappedAddress ? wrappedAddress : normalizedId;
  return {
    tokenId,
    isPax: routeAlias === 'pax',
    isWpax: wrappedAddress !== undefined && tokenId === wrappedAddress,
  };
}

export interface TokenDetailWidgetProps {
  tokenId: string;
  onNavigate: (route: AppRoute) => void;
  onTxDetail?: (hash: string) => void;
  onTokenNavigate?: (route: TokenActionRoute) => void;
  onSendToken?: (tokenAddress: string) => void;
  /** The resolved token name, for the header title. */
  onIdentity?: (name: string) => void;
}

export function TokenDetailWidget({
  tokenId: routeTokenId,
  onNavigate,
  onTxDetail,
  onSendToken,
  onTokenNavigate,
  onIdentity,
}: TokenDetailWidgetProps) {
  const words = useTokenDetailWords();
  const { activeAccount } = useWalletState();
  const { chainId } = useWallet();
  const network = networkForChainId(chainId, preferencesRepository.read().networks);
  const networkName = chainId !== null && network.chainId === chainId ? network.name : null;
  const { tokenId, isPax, isWpax } = resolveTokenDetailIdentity(routeTokenId, chainId);
  const w = usePortfolioWords();
  const desktop = useInterface() === 'desktop';
  const cvSymbol = !isPax && !isWpax ? getCrossverseSymbol(tokenId) : null;

  const [period, setPeriod] = useState<TimePeriod>('1D');

  // ── Data queries ─────────────────────────────────────────────────────
  const portfolioQuery = usePortfolioQuery(activeAccount?.address);
  const paxPriceQuery = usePaxPriceQuery();
  const marketSupplyQuery = useTokenMarketSupplyQuery(chainId, isPax || isWpax);
  const txHistoryQuery = useTokenDetailHistoryQuery(activeAccount?.address, chainId);
  const tokenMetaQuery = useTokenMetaQuery(tokenId, isPax, isWpax, {
    queryKey: ['tokenMeta', chainId, tokenId, isWpax],
  });
  const cvPriceQuery = useCrossversePriceQuery(cvSymbol);

  const publicMeta = tokenMetaQuery.data?.public ?? null;
  const chainMeta = tokenMetaQuery.data?.chain ?? null;
  const poolAddress = publicMeta?.pool_address ?? null;

  const poolDataQuery = useTokenPoolDataQuery(poolAddress);
  const candlesQuery = useTokenCandlesQuery(tokenId, period, poolAddress, isPax, isWpax, {
    queryKey: ['tokenCandles', chainId, tokenId, period, poolAddress, isPax, isWpax],
  });
  const marketDayQuery = useMarketDayQuery(
    tokenId,
    chainId,
    isPax ? 'PAX' : isWpax ? 'WPAX' : null
  );

  // ── Derived data ─────────────────────────────────────────────────────
  const portfolio = portfolioQuery.data ?? null;
  const paxPrice = paxPriceQuery.data?.latest ?? 0;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const ohlcData = candlesQuery.data ?? [];
  const poolStats = poolDataQuery.data?.stats ?? null;
  const holderDist = poolDataQuery.data?.holders ?? null;

  const loading = portfolioQuery.isPending || (!isPax && tokenMetaQuery.isPending);
  const chartLoading = candlesQuery.isFetching;

  const holding = useMemo(() => {
    if (isPax) return null;
    return (portfolio?.token_holdings || []).find(
      (h: any) => h.contract_address?.toLowerCase() === tokenId.toLowerCase()
    );
  }, [portfolio, tokenId, isPax]);

  const tokenSymbol = isPax
    ? 'PAX'
    : isWpax
      ? 'WPAX'
      : publicMeta?.symbol || holding?.symbol || chainMeta?.symbol || '???';
  const tokenName = isPax
    ? 'Paxeer'
    : isWpax
      ? words.wrappedPax
      : publicMeta?.name || holding?.name || chainMeta?.name || words.tokenFallback;
  const tokenDecimals = isPax
    ? 18
    : supportedTokenDecimals(
        publicMeta?.decimals ??
          (holding?.decimals_known ? holding.decimals : null) ??
          chainMeta?.decimals
      );

  const balanceRaw = isPax
    ? portfolio?.native_balance?.balance_raw || '0'
    : holding?.balance_raw || '0';
  const balanceNum =
    tokenDecimals === null ? null : Number(formatBalance(balanceRaw, tokenDecimals, 8));

  // Price routing: PAX price > crossverse price > pool stats (WAD) > holding price > fallback.
  const poolPriceUsd = poolStats ? parseFloat(poolStats.price) / 1e18 : 0;
  const cvPrice = cvPriceQuery.data?.latest ?? 0;
  const apiPrice =
    isPax || isWpax
      ? paxPrice
      : cvPrice > 0
        ? cvPrice
        : poolPriceUsd > 0
          ? poolPriceUsd
          : Number(holding?.price_usd || '0');
  const fallbackPrice =
    !isPax && holding?.value_usd && holding?.balance && Number(holding.balance) > 0
      ? Number(holding.value_usd) / Number(holding.balance)
      : 0;
  const priceUsd = apiPrice > 0 ? apiPrice : fallbackPrice;
  const valueUsd = balanceNum === null || priceUsd <= 0 ? null : balanceNum * priceUsd;

  const chartPoints = useMemo<ChartPoint[]>(() => {
    return ohlcData.map((c) => ({ time: c.timestamp, price: c.close }));
  }, [ohlcData]);

  const periodChange = useMemo<PriceChangeInfo | null>(() => {
    if (chartPoints.length < 2) return null;
    const first = chartPoints[0].price;
    const last = chartPoints[chartPoints.length - 1].price;
    const pct = first > 0 ? ((last - first) / first) * 100 : 0;
    return { pct, dollar: last - first, positive: pct >= 0 };
  }, [chartPoints]);

  // ── Token-scoped activity (filter the global tx history) ─────────────
  const tokenActivity = useMemo<TokenDetailHistoryRow[]>(() => {
    const rows = isPax
      ? (txHistoryQuery.data?.transactions ?? [])
      : (txHistoryQuery.data?.transfers ?? []);
    return rows
      .filter(
        (row) =>
          row.chainId === chainId &&
          (isPax ? row.tokenAddress === null : row.tokenAddress?.toLowerCase() === tokenId)
      )
      .slice(0, 30);
  }, [isPax, txHistoryQuery.data, tokenId, chainId]);

  // ── Pool / public metadata derived values ────────────────────────────
  const marketCap = poolStats?.marketCap ? parseFloat(poolStats.marketCap) / 1e6 : 0;
  const holderCount = poolStats?.holderCount || holderDist?.totalHolders || 0;
  const top10Pct = holderDist?.top10Pct
    ? parseFloat(holderDist.top10Pct) / 100
    : poolStats?.top10Concentration
      ? parseFloat(poolStats.top10Concentration) / 100
      : 0;
  const riskRating = poolStats?.riskRating ?? null;
  const createdAt = publicMeta?.created_at || poolStats?.createdAt || null;
  const totalSupply =
    publicMeta?.total_supply != null
      ? Number(publicMeta.total_supply)
      : chainMeta?.total_supply != null
        ? Number(chainMeta.total_supply)
        : null;
  const isSidioraToken = Boolean(poolAddress);

  // ── Scrub state (drives PriceHero + PriceChart cursor) ───────────────
  const [scrubPoint, setScrubPoint] = useState<ChartPoint | null>(null);
  const isScrubbing = scrubPoint !== null;

  const scrubChange = useMemo<PriceChangeInfo | null>(() => {
    if (!scrubPoint || chartPoints.length < 2) return null;
    const first = chartPoints[0].price;
    const diff = scrubPoint.price - first;
    const pct = first > 0 ? (diff / first) * 100 : 0;
    return { pct, dollar: diff, positive: diff >= 0 };
  }, [scrubPoint, chartPoints]);

  const handleScrub = useCallback((p: ChartPoint | null) => setScrubPoint(p), []);

  const displayPrice = isScrubbing ? scrubPoint!.price : priceUsd;
  const heroChange = isScrubbing ? scrubChange : periodChange;

  // The range's line stays drawn (tertiary) while the next range loads.
  const previousPoints = useRef<ChartPoint[]>([]);
  useEffect(() => {
    if (chartPoints.length > 1) previousPoints.current = chartPoints;
  }, [chartPoints]);

  useEffect(() => {
    if (!loading) onIdentity?.(tokenName);
  }, [loading, tokenName, onIdentity]);

  const rangeLabels: Record<TimePeriod, string> = {
    '1H': words.rangeHour,
    '1D': words.rangeDay,
    '1W': words.rangeWeek,
    '1M': words.rangeMonth,
    ALL: words.rangeAll,
  };
  const rangeLabel = rangeLabels[period];
  const changeLabel = periodChange
    ? `${periodChange.dollar < 0 ? '−' : '+'}${formatPrice(Math.abs(periodChange.dollar))}`
    : w.noChange;
  const precisionKnown = tokenDecimals !== null;
  const tokenIcon = {
    native: isPax,
    address: isPax ? null : tokenId,
    icon_url: holding?.icon_url ?? publicMeta?.images?.logo ?? chainMeta?.icon_url,
  };
  const explorerPath = tokenExplorerPath(tokenId, chainId);

  const chartCard = (
    <section
      aria-label={tokenName}
      className="mx-4 flex min-w-0 flex-col gap-2 rounded-card bg-pax-card p-4 desktop:mx-0"
    >
      <PriceHero
        loading={loading}
        displayPrice={displayPrice}
        change={displayPrice > 0 ? heroChange : null}
        periodLabel={rangeLabel}
      />
      <PriceChart
        points={displayPrice > 0 || isScrubbing ? chartPoints : []}
        loading={loading}
        refetching={!loading && chartLoading}
        previous={previousPoints.current}
        error={!loading && !chartLoading && candlesQuery.isError}
        onRetry={() => void candlesQuery.refetch()}
        positive={periodChange?.positive ?? true}
        label={fill(w.priceChart, { range: rangeLabel, change: changeLabel })}
        onScrub={handleScrub}
        className="h-plot desktop:h-plot-desktop-narrow lg:h-plot-desktop"
      />
      <SegmentedControl
        label={w.priceRange}
        value={period}
        options={TIME_PERIODS.map((item) => ({ value: item.id, label: rangeLabels[item.id] }))}
        onChange={(next) => {
          setScrubPoint(null);
          setPeriod(next);
        }}
      />
    </section>
  );

  const actions = (
    <TokenActions
      tokenId={tokenId}
      onNavigate={onNavigate}
      onSendToken={onSendToken}
      onTokenNavigate={onTokenNavigate}
      precisionKnown={precisionKnown}
      stretch={desktop}
    />
  );

  const balance = loading ? (
    <PositionCard
      loading
      name=""
      symbol=""
      amount=""
      valueUsd={0}
      changeUsd={null}
      actions={desktop ? actions : undefined}
    />
  ) : (
    <PositionCard
      name={tokenName}
      symbol={tokenSymbol}
      token={tokenIcon}
      amount={tokenDecimals === null ? '' : tokenAmount(balanceRaw, tokenDecimals)}
      valueUsd={valueUsd ?? 0}
      precisionKnown={precisionKnown}
      priceKnown={priceUsd > 0}
      changeUsd={balanceNum !== null && periodChange ? balanceNum * periodChange.dollar : null}
      actions={desktop ? actions : undefined}
    />
  );

  const facts = loading ? (
    <DetailSection title="">
      <div className="-mx-4">
        <SkeletonRows count={3} />
      </div>
    </DetailSection>
  ) : (
    <>
      {(isPax || isWpax) && (
        <MarketStatsCard
          paxPrice={paxPrice}
          circulatingSupply={marketSupplyQuery.data ?? null}
          ohlcData={marketDayQuery.data?.candles ?? []}
          window={marketDayQuery.data?.window ?? null}
        />
      )}
      {isSidioraToken && (
        <PerformanceCard
          stats={poolStats}
          unavailable={poolDataQuery.isError}
          onRetry={() => void poolDataQuery.refetch()}
        />
      )}
      <SecurityCard top10Pct={top10Pct} riskRating={riskRating} />
      <InfoCard
        isPax={isPax}
        tokenId={tokenId}
        tokenName={tokenName}
        tokenSymbol={tokenSymbol}
        networkName={networkName}
        tokenDecimals={tokenDecimals}
        totalSupply={totalSupply}
        marketCap={marketCap}
        holderCount={holderCount}
        createdAt={createdAt}
      />
      <SocialLinks
        website={publicMeta?.socials?.website ?? null}
        twitter={publicMeta?.socials?.twitter ?? null}
        telegram={publicMeta?.socials?.telegram ?? null}
      />
    </>
  );

  const activity = loading ? null : (
    <ActivityFeed
      rows={tokenActivity}
      walletAddress={activeAccount?.address ?? ''}
      loading={txHistoryQuery.isPending}
      unavailable={chainId !== PAXEER_CONFIG.chainId || txHistoryQuery.isError}
      onTxDetail={onTxDetail}
    />
  );

  if (desktop) {
    return (
      <div className="flex min-w-0 flex-col gap-6">
        <div className="flex flex-col items-stretch gap-2">
          {/* Back to the Wallet is the shell's page bar. */}
          <div className="flex min-h-control-md w-full min-w-0 flex-wrap items-center gap-3">
            <TokenLogo symbol={tokenSymbol} token={tokenIcon} size={40} />
            <p className="min-w-0 flex-1 break-words text-title font-semibold text-pax-strong">
              {loading ? w.tokenFallback : tokenName}
            </p>
            {!loading && (
              <span className="break-words text-subhead text-pax-secondary">{tokenSymbol}</span>
            )}
            {explorerPath !== null && (
              <button
                type="button"
                className={`ms-auto min-h-hit rounded-control px-3 text-subhead text-pax-action-text ${FOCUS}`}
                onClick={() => openExplorerPath(explorerPath)}
              >
                {words.explorer} <span aria-hidden="true">↗</span>
              </button>
            )}
          </div>
        </div>
        <TwoColumn
          sideWidth={396}
          main={chartCard}
          side={
            <div className="flex min-w-0 flex-col gap-6">
              {balance}
              {facts}
            </div>
          }
        />
        {activity}
      </div>
    );
  }

  return (
    <div className="flex min-w-0 flex-col gap-6 pb-4">
      <div className="mt-2">{chartCard}</div>
      <div className="py-2">{actions}</div>
      {balance}
      {facts}
      {activity}
    </div>
  );
}
