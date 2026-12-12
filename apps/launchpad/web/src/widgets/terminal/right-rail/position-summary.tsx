'use client';
import { useEffect, type ReactNode } from 'react';
import { Button, Tooltip } from '@/ui/primitives';
import { isSignedOutError, type Loadable } from '@/core/market/unsupported';
import { openAuthModal } from '@/shell/auth-modal-store';
import { useAccountSession } from '@/widgets/profile/use-account-session';
import { portfolioIssue, positionValueRaw, usePortfolio, usePositionPages, type PortfolioPosition, type PortfolioRead } from '@/widgets/profile/portfolio-transport';
import { formatCompactUsd } from '@/utils/format';
import { cn } from '@/lib/utils';
import { userFacingMessage } from '@/core/user-facing-error';

export interface SummaryFigure { raw: bigint | null; note: string; partial: boolean }
export interface PositionFigures { value: SummaryFigure; remaining: SummaryFigure; realized: SummaryFigure; totalPnl: SummaryFigure }

const figure = (raw: bigint | null, note: string, partial = false): SummaryFigure => ({ raw, note, partial });

/**
 * Honest mapping of the production v3 portfolio position (GET /v3/me/portfolio)
 * onto the four summary figures. Value is the held balance at the served mark
 * price; Remaining is the remaining cost basis (known-quantity basis only,
 * marked partial, when part of the balance has no basis); Realized is the
 * served realized PnL (known subtotal, marked partial, when the realized basis
 * is incomplete); Total PNL is realized + unrealized when both are served,
 * else the served half marked partial. The snapshot carries no lifetime buy
 * or sell totals, so none are shown.
 */
export function positionFigures(position: PortfolioPosition | null, reason: string): PositionFigures {
  if (!position) return { value: figure(null, reason), remaining: figure(null, reason), realized: figure(null, reason), totalPnl: figure(null, reason) };
  const valueRaw = positionValueRaw(position);
  const value = valueRaw !== null
    ? figure(valueRaw, 'What your coins are worth at the current price')
    : figure(null, 'No price yet');
  const remaining = position.remainingCostUsdlRaw !== null
    ? figure(BigInt(position.remainingCostUsdlRaw), 'What you paid for the coins you still hold')
    : figure(BigInt(position.knownRemainingCostUsdlRaw), 'Some of your buys are missing, so this is a minimum', true);
  const realized = position.realizedPnlRaw !== null
    ? figure(BigInt(position.realizedPnlRaw), 'Profit or loss from what you sold')
    : figure(BigInt(position.knownRealizedSubtotalUsdlRaw), 'Some of your sells are missing, so this is partial', true);
  const realizedRaw = position.realizedPnlRaw === null ? null : BigInt(position.realizedPnlRaw);
  const unrealized = position.unrealizedPnlRaw === null ? null : BigInt(position.unrealizedPnlRaw);
  const totalPnl = realizedRaw !== null && unrealized !== null
    ? figure(realizedRaw + unrealized, 'Sold plus unsold profit or loss')
    : realizedRaw !== null
      ? figure(realizedRaw, 'Sold only, no price yet for what you hold', true)
      : unrealized !== null
        ? figure(unrealized, 'Unsold only, some sells are missing', true)
        : figure(null, 'Not available yet');
  return { value, remaining, realized, totalPnl };
}

function reasonOf<T>(state: Loadable<T>): string {
  if (state.state === 'loading') return 'Loading...';
  if (state.state === 'unsupported') return 'Your position is not available yet';
  if (state.state === 'error') return isSignedOutError(state.error) ? 'Sign in to read your position' : `Your position can't load right now. ${userFacingMessage(state.error)}`;
  return '';
}

function Tile({ label, value, tone, note, partial }: { label: string; value: ReactNode; tone?: 'up' | 'down'; note: string; partial: boolean }) {
  return (
    <div className="flex min-w-0 flex-col items-center gap-0.5">
      <dt className="text-2xs text-text-faint">{label}</dt>
      <dd className={cn('max-w-full text-xs font-bold tabular-nums', tone === 'up' ? 'text-success' : tone === 'down' ? 'text-danger' : 'text-text')}>
        <Tooltip content={note}>
          <span tabIndex={0} className="rounded-xs focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus" aria-label={`${label}: ${typeof value === 'string' ? value : ''}${partial ? ' (partial)' : ''}. ${note}`}>
            {value}{partial ? <span className="text-text-faint">*</span> : null}
          </span>
        </Tooltip>
      </dd>
    </div>
  );
}

const toneOf = (raw: bigint | null): 'up' | 'down' | undefined => (raw === null || raw === 0n ? undefined : raw > 0n ? 'up' : 'down');

function Tiles({ figures, loading }: { figures: PositionFigures; loading: boolean }) {
  const show = (item: SummaryFigure, signed = false) => (loading && item.raw === null ? '...' : item.raw === null ? '-' : formatCompactUsd(item.raw, { raw: true, compact: true, signed }));
  return (
    <dl className="grid grid-cols-4 gap-1">
      <Tile label="Value" value={show(figures.value)} note={figures.value.note} partial={figures.value.partial} />
      <Tile label="Remaining" value={show(figures.remaining)} note={figures.remaining.note} partial={figures.remaining.partial} />
      <Tile label="Realized" value={show(figures.realized, true)} tone={toneOf(figures.realized.raw)} note={figures.realized.note} partial={figures.realized.partial} />
      <Tile label="Total PNL" value={show(figures.totalPnl, true)} tone={toneOf(figures.totalPnl.raw)} note={figures.totalPnl.note} partial={figures.totalPnl.partial} />
    </dl>
  );
}

/**
 * A status sentence with the text links that act on it. On phones the links keep their drawn height,
 * so the sentence and its links stay together, and the hit area gives each the 44 px touch target.
 */
export function StatusWithLinks({ text, links }: { text: string; links: ReadonlyArray<{ label: string; onClick: () => void }> }) {
  return (
    <div className="flex flex-col items-center">
      <p role="status" className="text-center text-2xs text-text-faint">{text}</p>
      {links.map(link => (
        <Button key={link.label} variant="link" size="sm" data-keeps-size className="sl-hit-area" onClick={link.onClick}>{link.label}</Button>
      ))}
    </div>
  );
}

function OwnedSummary({ wallet, tokenAddress }: { wallet: string; tokenAddress: string | null }) {
  const portfolio = usePortfolio(wallet, true);
  const book = portfolio.loadable.state === 'ready' ? portfolio.loadable.data : null;
  return <OwnedSummaryPage key={book?.data.summary.snapshotId ?? 'unresolved'} wallet={wallet} tokenAddress={tokenAddress} portfolio={portfolio} />;
}

function OwnedSummaryPage({ wallet, tokenAddress, portfolio }: { wallet: string; tokenAddress: string | null; portfolio: PortfolioRead }) {
  const book = portfolio.loadable.state === 'ready' ? portfolio.loadable.data : null;
  const pages = usePositionPages(book, wallet, true);
  const position = tokenAddress ? pages.positions.find(row => row.tokenAddress.toLowerCase() === tokenAddress.toLowerCase()) ?? null : null;
  useEffect(() => {
    if (tokenAddress && !position && pages.hasMore && !pages.loadingMore && !pages.moreError) pages.loadMore();
  }, [tokenAddress, position, pages.hasMore, pages.loadingMore, pages.moreError, pages.loadMore]);
  const continuation = pages.moreError ? { state: 'error' as const, error: pages.moreError, retry: pages.loadMore } : null;
  const issue = portfolioIssue(continuation ?? portfolio.loadable, true);
  const searching = !!tokenAddress && !position && pages.hasMore && !pages.moreError;
  const reason = !tokenAddress
    ? 'Loading...'
    : pages.moreError
      ? issue?.title ?? `Your position can't load right now. ${userFacingMessage(pages.moreError)}`
      : book
      ? (searching ? 'Loading...' : 'You don\'t hold this coin')
      : issue ? issue.title : reasonOf(portfolio.loadable);
  const figures = positionFigures(position, reason);
  return (
    <>
      <Tiles figures={figures} loading={portfolio.loadable.state === 'loading' || searching} />
      {issue?.kind === 'signed-out' || issue?.kind === 'reauth' ? (
        <div className="flex justify-center">
          <Button variant="link" size="sm" onClick={() => openAuthModal('terminal-position')}>{issue.kind === 'reauth' ? 'Sign in again to see your position' : 'Sign in to see your position'}</Button>
        </div>
      ) : issue ? (
        <StatusWithLinks text={`${issue.title}. ${issue.body}`} links={pages.moreError ? [{ label: 'Refresh your portfolio', onClick: portfolio.refetch }] : []} />
      ) : null}
      {pages.moreError && !issue ? (
        <StatusWithLinks text={reason} links={[{ label: 'Try loading your position again', onClick: pages.loadMore }, { label: 'Refresh your portfolio', onClick: portfolio.refetch }]} />
      ) : null}
    </>
  );
}

const signedOut: PositionFigures = {
  value: figure(null, 'Sign in to read your position'),
  remaining: figure(null, 'Sign in to read your position'),
  realized: figure(null, 'Sign in to read your position'),
  totalPnl: figure(null, 'Sign in to read your position'),
};

/** Own position in this pool's token from the production v3 portfolio: Value / Remaining / Realized / Total PNL. */
export function PositionSummary({ tokenAddress }: { poolAddress: string; tokenAddress: string | null }) {
  const { session } = useAccountSession();
  const wallet = session?.session.wallet.toLowerCase() ?? null;
  return (
    <section aria-label="Your position" className="sl-hairline flex flex-col gap-1 bg-surface-1 px-2 py-2">
      {wallet ? <OwnedSummary key={`${wallet}:${session?.epoch}`} wallet={wallet} tokenAddress={tokenAddress} /> : (
        <>
          <Tiles figures={signedOut} loading={false} />
          <div className="flex justify-center">
            <Button variant="link" size="sm" onClick={() => openAuthModal('terminal-position')}>Sign in to see your position</Button>
          </div>
        </>
      )}
    </section>
  );
}
