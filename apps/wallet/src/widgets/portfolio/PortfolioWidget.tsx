'use client';

/**
 * Wallet tab.
 *
 * Phone: the total with its day change, the action band of round controls, and the token
 * list as one row group with the "Manage tokens" entry under it.
 * Desktop: the overview row (total, change, Hide balances, action pills) above two columns:
 * the token table card, and at the side the value card and the recent activity card.
 *
 * Every region has its own states (loading, empty, partial, unavailable); a failing source
 * never replaces the page. Owns the data reads (portfolio and PAX prices), the optimistic
 * guard ref that `useApplyPendingSend` writes, and the token filters.
 */

import { useCallback, useContext, useMemo, useRef } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { useWallet, useWalletState } from '@/providers/WalletProvider';
import { formatBalance } from '@/lib/format';
import { SvgIcon } from '@/components/ui/SvgIcon';
import { useInterface } from '@/theme/interface';
import { usePortfolioQuery, usePaxPriceQuery } from '@/lib/queries';
import type { AppRoute } from '@/widgets/shell/useAppRoute';
import { TwoColumn } from '@/widgets/shell/desktop/TwoColumn';
import { useFrameInfo } from '@/widgets/shell/useShell';
import { HeroBalance } from './HeroBalance';
import { NewWalletCard } from './NewWalletCard';
import { ActionBand, BandIcon, type BandAction } from './ActionBand';
import { TokenList } from './TokenList';
import { TokenTable } from './TokenTable';
import { Collectibles } from './Collectibles';
import { RecentActivityCard, ValueChartCard } from './PortfolioSide';
import { TokenFiltersScope } from './TokenFiltersScope';
import { GhostPill, RegionMessage, RegionNote, SkeletonRows } from './states';
import { toggleBalanceMask, useBalanceMasked } from './balanceMask';
import { tokenAmount } from './figures';
import { buildTokenRows } from './tokenRows';
import type { PortfolioHolding } from './holdingTypes';
import { useApplyPendingSend } from './useApplyPendingSend';
import { usePaletteTokens } from './palette';
import { ShellCoreContext } from '@/widgets/shell/context';
import { usePaxDayPriceQuery } from '@/lib/queries/portfolioValue';
import { calculateWalletDailyChange } from '@/lib/data/facades/wallet';
import { TOKENS } from '@/lib/constants';
import { readTokenPrecision } from '@/widgets/send/useSendableTokens';
import { fill, usePortfolioWords, type PortfolioWords } from './words';

export interface PortfolioWidgetProps {
  onNavigate: (route: AppRoute) => void;
  onTokenDetail?: (tokenId: string, symbol?: string) => void;
  onTxDetail?: (hash: string) => void;
  /** Opens the manage-tokens sheet (phone). */
  onManageTokens?: () => void;
  onOpenPage?: (path: string) => void;
}

function hiddenFootnote(w: PortfolioWords, hidden: number, total: number): string | null {
  if (total > 0 && hidden === total) return fill(w.hiddenAll, { n: total });
  if (hidden === 1) return w.hiddenOne;
  if (hidden > 1) return fill(w.hiddenMany, { n: hidden });
  return null;
}

export function useWalletActions(
  onNavigate: (route: AppRoute) => void,
  empty = false,
  onOpenPage?: (path: string) => void
): BandAction[] {
  const w = usePortfolioWords();
  const shell = useContext(ShellCoreContext);
  return [
    {
      id: 'receive',
      label: w.receive,
      icon: <BandIcon name="qr-code" />,
      onPress: () => onNavigate('receive'),
      primary: empty,
    },
    {
      id: 'send',
      label: w.send,
      icon: <BandIcon name="send" />,
      onPress: () => onNavigate('send'),
      primary: !empty,
    },
    {
      id: 'swap',
      label: w.swap,
      icon: <BandIcon name="swap" />,
      onPress: () => onNavigate('swap'),
    },
    {
      id: 'bridge',
      label: w.bridge,
      icon: <BandIcon name="bridge" />,
      onPress: () => {
        if (onOpenPage) onOpenPage('/wallet/surfaces/bridge/');
        else if (shell) shell.openPage('/surfaces/bridge/');
        else window.location.assign('/wallet/surfaces/bridge/');
      },
    },
  ];
}

export function PortfolioWidget({
  onNavigate,
  onTokenDetail,
  onTxDetail,
  onManageTokens,
  onOpenPage,
}: PortfolioWidgetProps) {
  const { activeAccount } = useWalletState();
  const { chainId } = useWallet();
  const address = activeAccount?.address;
  const masked = useBalanceMasked();
  const w = usePortfolioWords();
  const desktop = useInterface() === 'desktop';

  // Only the shown page marks its actions; a kept page under a pushed one stays unmarked.
  const actionMark = (useFrameInfo()?.isTop ?? true) ? 'home-action' : undefined;

  // While a post-send mutation is in flight, background refetches must not
  // stomp the optimistic delta; `useApplyPendingSend` moves the ref forward.
  const optimisticBlockUntilRef = useRef(0);
  const isOptimisticActive = useCallback(() => Date.now() < optimisticBlockUntilRef.current, []);

  const portfolioQuery = usePortfolioQuery(address, {
    refetchOnWindowFocus: () => !isOptimisticActive(),
    refetchOnReconnect: () => !isOptimisticActive(),
  });
  const paxPriceQuery = usePaxPriceQuery();

  const portfolio = portfolioQuery.data ?? null;
  const dayPriceQuery = usePaxDayPriceQuery();
  const paxPrice = paxPriceQuery.isError ? null : (paxPriceQuery.data?.latest ?? null);
  const priceLoading = paxPriceQuery.isPending && !paxPriceQuery.data;
  const loading = portfolioQuery.isPending;
  const hasError = portfolioQuery.isError;

  useApplyPendingSend({ address, loading, optimisticBlockUntilRef });

  const nativeBalanceRaw = portfolio?.native_balance?.balance_raw || '0';
  const nativeValueUsd =
    paxPrice === null ? null : Number(formatBalance(nativeBalanceRaw, 18, 8)) * paxPrice;
  const allHoldings: PortfolioHolding[] = portfolio?.token_holdings || [];
  const tokenValueUsd = allHoldings.reduce(
    (sum, h) =>
      sum +
      (h.decimals_known !== false &&
      readTokenPrecision(h.decimals ?? null) !== null &&
      h.value_usd != null &&
      Number.isFinite(Number(h.value_usd))
        ? Number(h.value_usd)
        : 0),
    0
  );
  const totalUsd = nativeValueUsd === null ? null : nativeValueUsd + tokenValueUsd;
  const held = allHoldings.filter(
    (holding) => /^\d+$/.test(holding.balance_raw ?? '') && BigInt(holding.balance_raw!) > 0n
  );
  const empty =
    Boolean(portfolio) && !loading && Number(nativeBalanceRaw) === 0 && held.length === 0;
  const actions = useWalletActions(onNavigate, empty, onOpenPage);
  const unpriced = held.filter(
    (holding) =>
      holding.decimals_known !== false &&
      readTokenPrecision(holding.decimals ?? null) !== null &&
      (holding.value_usd == null || !Number.isFinite(Number(holding.value_usd)))
  ).length;
  const unknownPrecision = held.filter(
    (holding) =>
      holding.decimals_known === false || readTokenPrecision(holding.decimals ?? null) === null
  ).length;
  const previousPrice = dayPriceQuery.isError ? null : (dayPriceQuery.data ?? null);
  const change = calculateWalletDailyChange(
    nativeBalanceRaw,
    paxPrice,
    previousPrice,
    allHoldings,
    Object.values(TOKENS)
      .filter((token) => ['WPAX', 'WPAX9'].includes(token.symbol))
      .flatMap((token) => (token.address ? [token.address.toLowerCase()] : []))
  );
  const nativeChangePercent =
    paxPrice !== null && previousPrice !== null && previousPrice > 0
      ? ((paxPrice - previousPrice) / previousPrice) * 100
      : null;

  const paletteRows = useMemo(
    () =>
      buildTokenRows({
        address,
        amountUnavailable: w.amountUnavailable,
        nativeBalance: tokenAmount(nativeBalanceRaw, 18),
        nativeValueUsd,
        paxPrice,
        nativeChangePercent,
        nativePriceLoading: priceLoading,
        holdings: portfolio?.token_holdings ?? [],
      }),
    [
      address,
      nativeBalanceRaw,
      nativeValueUsd,
      paxPrice,
      nativeChangePercent,
      priceLoading,
      portfolio,
      w.amountUnavailable,
    ]
  );
  usePaletteTokens(paletteRows, w.paletteHint);

  const firstLoad = loading && !portfolio;
  const noData = !loading && hasError && !portfolio;
  const stale =
    (hasError && !loading && !noData) || (paxPriceQuery.isError && Boolean(paxPriceQuery.data));
  const retry = () => {
    void portfolioQuery.refetch();
    void paxPriceQuery.refetch();
  };
  const retryAction = { label: w.tryAgain, onPress: retry };

  const hero = (
    <HeroBalance
      totalUsd={totalUsd}
      loading={firstLoad || priceLoading}
      paxPrice={paxPrice}
      dailyPnlUsd={change.usd}
      dailyPnlPercent={change.percent}
      unpricedTokens={unpriced}
      unknownPrecisionTokens={unknownPrecision}
      changeExclusions={change.excluded}
      priceUnavailable={!priceLoading && paxPrice === null}
      onRetryPrice={() => void paxPriceQuery.refetch()}
      unavailable={noData}
      trailing={
        desktop ? (
          <button
            type="button"
            onClick={toggleBalanceMask}
            aria-pressed={masked}
            aria-label={masked ? w.showBalances : w.hideBalances}
            className="relative inline-flex size-control-sm items-center justify-center rounded-full text-pax-secondary outline-none before:absolute before:-inset-1.5 before:content-[''] hover:bg-pax-state-hover hover:text-pax-primary focus-visible:shadow-focus"
          >
            {masked ? (
              <EyeOff aria-hidden="true" className="size-icon-md" />
            ) : (
              <Eye aria-hidden="true" className="size-icon-md" />
            )}
          </button>
        ) : undefined
      }
    />
  );

  return (
    <TokenFiltersScope>
      {(filters) => {
        const holdings = filters.applyFilters(allHoldings);
        const filterActive = filters.hideDust || filters.hiddenTokens.size > 0;
        const footnote =
          allHoldings.length === 0
            ? null
            : hiddenFootnote(w, allHoldings.length - holdings.length, allHoldings.length);
        const region = firstLoad ? (
          <SkeletonRows count={4} icon={desktop ? 32 : 40} />
        ) : noData ? (
          <RegionMessage tone="unavailable" text={w.balancesFailed} action={retryAction} />
        ) : null;

        if (desktop) {
          const rows = buildTokenRows({
            address,
            amountUnavailable: w.amountUnavailable,
            nativeBalance: tokenAmount(nativeBalanceRaw, 18),
            nativeValueUsd,
            paxPrice,
            nativeChangePercent,
            nativePriceLoading: priceLoading,
            holdings,
          });
          return (
            <div className="flex flex-col gap-8">
              <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-4">
                <div className="min-w-0 flex-1 basis-80">{hero}</div>
                <ActionBand actions={actions} label={w.actions} mark={actionMark} />
              </div>
              <NewWalletCard />
              {stale && <RegionNote text={w.balancesStale} action={retryAction} />}
              <TwoColumn
                main={
                  <div className="flex flex-col gap-2">
                    <TokenTable
                      rows={rows}
                      masked={masked}
                      filterActive={filterActive}
                      onOpen={(row) => onTokenDetail?.(row.id, row.symbol)}
                      region={region ?? undefined}
                    />
                    {!region && allHoldings.length === 0 && (
                      <div className="flex justify-center">
                        <GhostPill className="min-h-hit" onClick={() => onNavigate('receive')}>
                          {w.receive}
                        </GhostPill>
                      </div>
                    )}
                    {footnote && (
                      <p className="px-4 text-footnote text-pax-secondary">{footnote}</p>
                    )}
                    <Collectibles address={address} chainId={chainId} />
                  </div>
                }
                side={
                  <div className="flex flex-col gap-4">
                    <ValueChartCard address={address} />
                    <RecentActivityCard
                      address={address}
                      masked={masked}
                      onViewAll={() => onNavigate('transactions')}
                      onTxDetail={onTxDetail}
                    />
                  </div>
                }
              />
            </div>
          );
        }

        return (
          <div className="flex flex-col">
            {hero}
            <ActionBand actions={actions} label={w.actions} className="mt-6" mark={actionMark} />
            <NewWalletCard className="mx-4 mt-6" />
            <div className="mt-8 flex flex-col gap-3">
              {stale && <RegionNote text={w.balancesStale} action={retryAction} className="px-5" />}
              {region ? (
                <section
                  aria-label={w.tokens}
                  className="mx-4 overflow-hidden rounded-card bg-pax-card"
                >
                  {region}
                </section>
              ) : (
                <TokenList
                  address={address}
                  nativeBalance={tokenAmount(nativeBalanceRaw, 18)}
                  nativeValueUsd={nativeValueUsd}
                  paxPrice={paxPrice}
                  nativePriceLoading={priceLoading}
                  holdings={holdings}
                  masked={masked}
                  onTokenDetail={onTokenDetail}
                  onHideToken={(token) => filters.toggleTokenVisibility(token.toLowerCase())}
                />
              )}
            </div>
            {!region && (
              <>
                {allHoldings.length === 0 && (
                  <div className="mt-2 flex justify-center">
                    <GhostPill className="min-h-hit" onClick={() => onNavigate('receive')}>
                      {w.receive}
                    </GhostPill>
                  </div>
                )}
                {footnote && (
                  <p className="mt-3 px-4 text-center text-footnote text-pax-secondary">
                    {footnote}
                  </p>
                )}
                <div className="mt-2 flex justify-center">
                  <GhostPill
                    onClick={onManageTokens}
                    leading={<SvgIcon name="sliders" className="size-icon-md" />}
                    className="h-hit"
                  >
                    {w.manageTokens}
                    {filterActive && (
                      <span
                        className="size-dot rounded-full bg-pax-fill"
                        role="img"
                        aria-label={w.filterActive}
                      />
                    )}
                  </GhostPill>
                </div>
              </>
            )}
            <div className="mx-4 mt-6">
              <Collectibles address={address} chainId={chainId} />
            </div>
          </div>
        );
      }}
    </TokenFiltersScope>
  );
}
