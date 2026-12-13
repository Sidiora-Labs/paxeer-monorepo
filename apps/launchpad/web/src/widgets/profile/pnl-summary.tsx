'use client';
import { outageMessage } from './portfolio-availability';

import { useMemo, type ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { plainCopy, technicalDetail } from '@/core/user-facing-error';
import { type StatTone, humanError } from '@/ui/primitives';
import { formatCompactUsd } from '@/utils/format';
import { MaskedAmount } from './balance-visibility';
import { isOpenPosition, portfolioIssue, sumUnrealized, usePortfolio, usePositionPages } from './portfolio-transport';
import { PortfolioIssueState } from './portfolio-issue-state';
import { useProfileIssue } from './profile-issues';

export interface PnlSummaryProps {
  wallet: string;
  isOwner?: boolean;
  className?: string;
}

export function pnlTone(raw: bigint | null): StatTone {
  if (raw === null || raw === 0n) return 'neutral';
  return raw > 0n ? 'positive' : 'negative';
}

const toneClass: Record<StatTone, string> = { neutral: 'text-text', positive: 'text-success', negative: 'text-danger', accent: 'text-accent' };

/** One small card: the title at the left, the figure at the right. */
function PnlRow({ label, value, tone, loading }: { label: string; value: ReactNode | null; tone: StatTone; loading: boolean }) {
  const empty = value === null;
  return (
    <div data-pnl-row className="flex min-h-12 min-w-0 items-center justify-between gap-3 rounded-sm bg-surface-2 px-3 py-2">
      <dt className="min-w-0 truncate text-base font-semibold text-text">{label}</dt>
      <dd data-numeric aria-busy={loading || undefined} className={cn('shrink-0 text-base font-semibold tabular-nums', empty ? 'text-text-faint' : toneClass[tone])}>
        {loading ? <span aria-hidden="true" className="sl-skeleton inline-block h-[1lh] w-20 align-top" /> : empty ? <span aria-label="No data">—</span> : value}
      </dd>
    </div>
  );
}

/**
 * Realized (portfolio summary) and Unrealized (summed from positions, marked
 * partial when any open position lacks a mark or the book spans more pages),
 * both from the production v3 portfolio snapshot. The snapshot publishes no
 * buy or sell totals, so there is no buy volume figure.
 */
export function PnlSummary({ wallet, isOwner, className }: PnlSummaryProps) {
  const portfolio = usePortfolio(wallet, isOwner);
  const first = portfolio.loadable.state === 'ready' ? portfolio.loadable.data : null;
  const page = first?.data;
  const pages = usePositionPages(first, wallet, portfolio.owner, true);
  const realizedRaw = page?.summary.realizedPnlRaw !== undefined && page?.summary.realizedPnlRaw !== null ? BigInt(page.summary.realizedPnlRaw) : null;
  const unrealized = useMemo(() => (page ? sumUnrealized(pages.positions, pages.hasMore) : null), [page, pages.positions, pages.hasMore]);
  const issue = portfolioIssue(portfolio.loadable, portfolio.owner);

  const portfolioLoading = portfolio.loadable.state === 'loading';
  const portfolioNote = issue ? null : portfolio.loadable.state === 'unsupported'
    ? plainCopy.notAvailable
    : portfolio.loadable.state === 'error' ? humanError(portfolio.loadable.error) : null;
  const collected = useProfileIssue('pnl', !issue && portfolio.loadable.state === 'error' ? { label: 'PnL', error: portfolio.loadable.error, retry: portfolio.loadable.retry } : null);
  const showNote = portfolioNote !== null && !(collected && portfolio.loadable.state === 'error');
  const portfolioDetail = portfolio.loadable.state === 'unsupported' ? technicalDetail(portfolio.loadable.operation, portfolio.loadable.status) : null;

  return (
    <section aria-label="Profit and loss summary" className={cn('rounded-lg bg-surface-1 px-4 py-3', className)}>
      <dl className="flex flex-col gap-3">
        <PnlRow
          label="Realized"
          loading={portfolioLoading}
          tone={pnlTone(realizedRaw)}
          value={realizedRaw !== null ? <MaskedAmount>{formatCompactUsd(realizedRaw, { raw: true, signed: true })}</MaskedAmount> : null}
        />
        <PnlRow
          label={unrealized?.partial ? 'Unrealized (partial)' : 'Unrealized'}
          loading={portfolioLoading}
          tone={pnlTone(unrealized && unrealized.counted > 0 ? unrealized.raw : null)}
          value={unrealized && unrealized.counted > 0 ? <MaskedAmount>{formatCompactUsd(unrealized.raw, { raw: true, signed: true })}</MaskedAmount> : null}
        />
      </dl>
      <div>
      {pages.outage ? <p role="status" className="text-sm text-warning">{outageMessage}</p> : null}
      {issue && !(collected && issue.kind === 'outage') ? <PortfolioIssueState issue={issue} variant="inline" className="mt-2 px-2 pb-1" /> : null}
      {showNote || (page && page.summary.realizedPnlRaw === null) || unrealized?.partial ? (
        <ul className="mt-2 flex flex-col gap-0.5 px-2 pb-1 text-xs text-text-faint">
          {showNote ? <li title={portfolioDetail ?? undefined} data-operation={portfolioDetail ?? undefined}>{portfolio.loadable.state === 'error' ? "Can't load PnL right now." : 'PnL is not available yet.'}</li> : null}
          {page && page.summary.realizedPnlRaw === null ? <li>Realized PnL shows once your full trade history is in.</li> : null}
          {unrealized?.partial ? <li>Unrealized covers {unrealized.counted} of {pages.positions.filter(isOpenPosition).length} open positions with available prices and cost basis.</li> : null}
        </ul>
      ) : null}
      </div>
    </section>
  );
}
