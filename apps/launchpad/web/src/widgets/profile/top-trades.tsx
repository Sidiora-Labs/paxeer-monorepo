'use client';
import { outageMessage } from './portfolio-availability';

import { useMemo } from 'react';
import Link from 'next/link';
import { cn } from '@/lib/utils';
import { Avatar, ErrorState, SectionHeader, Skeleton, UnavailableState } from '@/ui/primitives';
import { shortAddress, formatCompactUsd } from '@/utils/format';
import { useTokenMetadataBatch } from '@/hooks/market/use-token-metadata';
import { MaskedAmount } from './balance-visibility';
import { coinHref, tokenIdentity } from './positions-open-closed';
import { isOpenPosition, portfolioIssue, topTrades, usePortfolio, usePositionPages, type PortfolioPosition, type TopTrade } from './portfolio-transport';
import { PortfolioIssueState } from './portfolio-issue-state';
import { Dash, useProfileIssue } from './profile-issues';

export interface TopTradesProps {
  wallet: string;
  isOwner?: boolean;
  limit?: number;
  className?: string;
}

/**
 * Empty copy that agrees with the realized result beside it: the list ranks
 * fully closed positions only, so when the wallet has sold part of a coin it
 * still holds (or carries a realized result) the copy says no position is
 * fully closed yet instead of saying nothing was sold.
 */
export function topTradesEmptyCopy(positions: readonly PortfolioPosition[], realizedPnlRaw: string | null, morePages: boolean): { title: string; body: string } {
  const nonZero = (raw: string | null) => raw !== null && /^-?[0-9]+$/.test(raw) && BigInt(raw) !== 0n;
  if (nonZero(realizedPnlRaw) || positions.some(position => isOpenPosition(position) && nonZero(position.realizedPnlRaw))) {
    return { title: 'No fully closed positions yet.', body: 'Partial sales count toward the realized result. A coin is ranked here once it is sold in full.' };
  }
  return { title: 'No closed trades yet.', body: morePages ? 'None of the loaded trades are closed yet.' : "Trades show up here once they're sold." };
}

/** Static (not shimmering) row frames shown while the list could not load, so the rail keeps its shape. */
function PlaceholderRows({ rows }: { rows: number }) {
  return (
    <ol aria-hidden="true" data-top-trades-placeholder className="flex flex-col">
      {Array.from({ length: rows }).map((_, index) => (
        <li key={index} className="flex min-h-14 items-center gap-3 px-3 py-2">
          <span className="w-4 shrink-0 text-center text-xs text-text-faint">{index + 1}</span>
          <span className="size-avatar-lg shrink-0 rounded-sm bg-surface-2" />
          <span className="flex min-w-0 flex-1 flex-col gap-1.5">
            <span className="h-3 w-20 rounded-xs bg-surface-2" />
            <span className="h-2.5 w-12 rounded-xs bg-surface-2" />
          </span>
          <span className="shrink-0 text-sm text-text-faint">—</span>
        </li>
      ))}
    </ol>
  );
}

function TradeRow({ trade, name, symbol, logo, poolAddress }: { trade: TopTrade; name: string; symbol: string | null; logo: string | null; poolAddress: string | null }) {
  const tone = trade.realizedRaw > 0n ? 'text-success' : trade.realizedRaw < 0n ? 'text-danger' : 'text-text';
  return (
    <li>
      <Link prefetch={false} href={coinHref(trade.position.tokenAddress, poolAddress)} className={cn('sl-hairline flex min-h-14 min-w-0 items-center gap-3 px-3 py-2 transition-colors duration-fast hover:bg-surface-1', trade.realizedRaw > 0n && 'sl-row-wash-up', trade.realizedRaw < 0n && 'sl-row-wash-down')}>
        <Avatar src={logo} name={symbol ?? name} size="lg" shape="square" decorative />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-semibold text-text" title={`${name}${symbol ? ` ${symbol}` : ''}`}>{name}{symbol ? <span className="ml-1 font-semibold text-text-muted">{symbol}</span> : null}</span>
          <span className="block truncate font-mono-sl text-xs text-text-faint">{shortAddress(trade.position.tokenAddress, 6, 4)}</span>
        </span>
        <span className="flex shrink-0 flex-col items-end">
          <MaskedAmount className={cn('text-num-md font-bold tabular-nums', tone)}>{formatCompactUsd(trade.realizedRaw, { raw: true, signed: true })}</MaskedAmount>
          <span className="text-xs text-text-faint">realized</span>
        </span>
      </Link>
    </li>
  );
}

/**
 * Right-rail panel: the wallet's closed positions (zero balance) from the
 * production v3 portfolio snapshot, ranked by served realized PnL. The
 * snapshot carries no buy or sell totals, so no return multiple is shown.
 */
export function TopTrades({ wallet, isOwner, limit = 5, className }: TopTradesProps) {
  const portfolio = usePortfolio(wallet, isOwner);
  const first = portfolio.loadable.state === 'ready' ? portfolio.loadable.data : null;
  const page = first?.data;
  const pages = usePositionPages(first, wallet, portfolio.owner, true);
  const trades = useMemo(() => (page ? topTrades(pages.positions, limit) : []), [page, pages.positions, limit]);
  const empty = topTradesEmptyCopy(pages.positions, page?.summary.realizedPnlRaw ?? null, pages.hasMore);
  const tokens = useMemo(() => trades.map(trade => trade.position.tokenAddress.toLowerCase()), [trades]);
  const metadata = useTokenMetadataBatch(tokens);
  const state = portfolio.loadable;
  const issue = portfolioIssue(state, portfolio.owner);
  const collected = useProfileIssue('top-trades', !issue && state.state === 'error' ? { label: 'Top trades', error: state.error, retry: state.retry } : null);

  return (
    <section aria-labelledby="top-trades-title" className={cn('flex flex-col gap-2 rounded-lg bg-surface-1 p-3', className)}>
      <SectionHeader
        title={<span id="top-trades-title" title="Best closed trades by profit">Top trades</span>}
        level={2}
        count={state.state === 'ready' && trades.length > 0 ? trades.length : undefined}
        action={<span className="text-xs text-text-faint">Profit</span>}
        className="items-center px-1"
      />
      <div className="min-w-0">
        <div className="col-start-1 row-start-1 min-w-0">
          {pages.outage ? <p role="status" className="text-sm text-warning">{outageMessage}</p> : null}
          {state.state === 'loading' ? (
            <Skeleton variant="rows" rows={3} label="Loading top trades" className="[&_.h-table-row]:h-5 [&_.size-avatar-sm]:size-4" />
          ) : issue?.kind === 'outage' && collected ? (
            <Dash label="Top trades" />
          ) : issue ? (
            <PortfolioIssueState issue={issue} variant="inline" className="py-2" />
          ) : state.state === 'unsupported' ? (
            <UnavailableState variant="inline" title="Top trades" plural operation={state.operation} status={state.status} notServed={state.notServed} error={state.error} message="Check back in a bit" />
          ) : state.state === 'error' && collected ? (
            <PlaceholderRows rows={limit} />
          ) : state.state === 'error' ? (
            <ErrorState variant="inline" title="Can't load top trades right now" message="Can't load top trades right now" onRetry={state.retry} />
          ) : trades.length === 0 ? (
            <div data-top-trades-empty className="flex flex-col items-center gap-1 px-4 py-10 text-center">
              <p className="text-base font-semibold text-text">{empty.title}</p>
              <p className="max-w-72 text-sm text-text-muted">{empty.body}</p>
            </div>
          ) : (
            <>
              <ol aria-label="Top trades" className="flex flex-col">
                {trades.map(trade => {
                  const meta = metadata.data?.[trade.position.tokenAddress.toLowerCase()];
                  const identity = tokenIdentity(trade.position.tokenAddress, meta);
                  return <TradeRow key={trade.position.positionId} trade={trade} name={identity.name} symbol={identity.symbol} logo={identity.logo} poolAddress={meta?.pool_address ?? null} />;
                })}
              </ol>
              {page && pages.hasMore ? <p className="px-3 text-xs text-text-faint">Based on the first {pages.positions.length} of {page.summary.positionCount} positions.</p> : null}
            </>
          )}
        </div>
      </div>
    </section>
  );
}
