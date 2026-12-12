'use client';
import { surfaceSpacing } from '@/app/presentation-tokens';
import type { ReactNode } from 'react';
import Link from 'next/link';
import { BadgeCheck, Flame, Users } from 'lucide-react';
import { Avatar, CountdownProgress, ErrorState, RankBadge, Skeleton, UnavailableState } from '@/ui/primitives';
import { buttonClass } from '@/ui/primitives/button';
import { cn } from '@/lib/utils';
import { formatCount, formatCompactUsd } from '@/utils/format';
import { bountiesContract, type Bounty, type BountyValuation } from './bounties-contract';
import { useBountyValuations } from './bounty-reward';
import { BountyTokenChip } from './bounty-token-chip';
import { useBounties } from './use-bounties';

export interface HighestValueRailProps {
  /** False while the service probe has not answered or failed: no request is made. */
  enabled?: boolean;
  /** The service probe failed: the page explains the outage once, so the card shows a short muted line instead of loading forever. */
  serviceDown?: boolean;
  limit?: number;
  allHref?: string;
  now?: number;
  className?: string;
}

function bountyHref(bounty: Bounty): string {
  return `/bounties/${encodeURIComponent(bounty.bountyId)}`;
}

/** Compact card label and its secondary destination; the link keeps the label's line on phones and takes a 44 px hit area. */
export function CardHeader({ id, icon, title, href, action }: { id: string; icon: ReactNode; title: string; href: string; action: string }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <h2 id={id} className="inline-flex min-w-0 items-center gap-1.5 text-2xs font-semibold uppercase tracking-[var(--sl-tracking-label)] text-text-muted">{icon}<span className="truncate">{title}</span></h2>
      <Link prefetch={false} href={href} data-keeps-size className={buttonClass({ variant: 'link', size: 'sm', className: 'sl-hit-area text-xs font-semibold text-text-muted hover:text-text' })}>
        <span>{action}</span>
      </Link>
    </div>
  );
}

/** A side card with nothing to show: its sentence, centred and muted. */
function QuietSentence({ title, body }: { title: string; body: string }) {
  return (
    <div data-empty-sentence="" role="status" className="flex flex-col items-center gap-0.5 py-4 text-center">
      <p className="text-sm text-text-muted">{title}</p>
      <p className="text-xs text-text-muted">{body}</p>
    </div>
  );
}

function RewardValue({ valuation, size }: { valuation: BountyValuation | null; size: 'lg' | 'sm' }) {
  if (!valuation) return <span className="text-xs text-text-faint">Value not available yet</span>;
  return (
    <span data-numeric className={cn('tabular-nums text-success', size === 'lg' ? 'text-xl font-bold' : 'shrink-0 text-sm font-semibold')}>
      {valuation.exact ? null : <span title="Estimated from the coin's market cap"><span aria-hidden="true">~</span><span className="sr-only">approximately </span></span>}
      {formatCompactUsd(valuation.usdlRaw, { raw: true, compact: true })}
    </span>
  );
}

function Meta({ bounty, now }: { bounty: Bounty; now?: number }) {
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-text-faint">
      {bounty.poolAddress ? <span className="relative z-10 max-w-full"><BountyTokenChip poolAddress={bounty.poolAddress} /></span> : null}
      {bounty.deadlineAt ? <CountdownProgress endsAt={bounty.deadlineAt} variant="icon" now={now} /> : null}
      {bounty.submissionsCount !== undefined ? (
        <span className="inline-flex items-center gap-1 tabular-nums" data-numeric><Users aria-hidden="true" className="size-icon-sm" />{formatCount(bounty.submissionsCount)}<span className="sr-only"> submissions</span></span>
      ) : null}
    </span>
  );
}

/**
 * Open bounties ranked by USDL reward. Reads the same IF_BOUNTY_LIST page as
 * the Bounties tab (shared query key) and values rewards through the pool
 * valuation path; rewards without a real value rank last.
 */
export function HighestValueRail({ enabled = true, serviceDown = false, limit = 5, allHref = '/bounties?tab=open', now, className }: HighestValueRailProps) {
  const list = useBounties({ state: 'open' }, { enabled });
  const valuations = useBountyValuations(list.items);
  const rows = bountiesContract.rankByValue(list.items.map(bounty => ({ bounty, valuation: valuations.valuationOf(bounty) }))).slice(0, limit);
  const [featured, ...rest] = rows;

  return (
    <section aria-labelledby="highest-value-title" className={cn('flex flex-col gap-3 rounded-md bg-surface-1 p-4', className)}>
      <CardHeader id="highest-value-title" icon={<Flame aria-hidden="true" className="size-icon-sm text-accent" />} title="Highest value · open" href={allHref} action="All open" />
      {serviceDown ? (
        <p className="py-4 text-center text-sm text-text-muted">Bounties can't load right now</p>
      ) : list.loadable.state === 'loading' ? (
        <div className="flex flex-col gap-2" aria-busy="true"><span className="sr-only">Loading open bounties</span><Skeleton variant="block" height={surfaceSpacing(24)} /><Skeleton height={surfaceSpacing(10)} /><Skeleton height={surfaceSpacing(10)} /></div>
      ) : list.loadable.state === 'unsupported' ? (
        <UnavailableState variant="inline" title="Open bounties" plural="auto" operation={list.loadable.operation} status={list.loadable.status} notServed={list.loadable.notServed} error={list.loadable.error} />
      ) : list.loadable.state === 'error' ? (
        <ErrorState variant="inline" title="Open bounties can't load right now" message="Open bounties can't load right now, try again" onRetry={list.loadable.retry} />
      ) : !featured ? (
        <QuietSentence title="No open bounties yet" body="The biggest rewards show up here first" />
      ) : (
        <ol className="flex flex-col gap-1">
          <li data-featured="" className="relative mb-1 flex flex-col gap-1 rounded-sm border border-accent-soft-strong bg-accent-soft p-3 transition-colors duration-fast hover:bg-surface-hover">
            <div className="flex flex-wrap items-center gap-2">
              <RankBadge rank={1} variant="disc" />
              <span className="text-2xs font-semibold uppercase tracking-[var(--sl-tracking-label)] text-text-faint">Top open bounty</span>
            </div>
            <RewardValue valuation={featured.valuation} size="lg" />
            <Link prefetch={false} href={bountyHref(featured.bounty)} className="line-clamp-2 content-center text-base font-semibold text-text after:absolute after:inset-0 after:rounded-sm after:content-['']">{featured.bounty.title}</Link>
            <Meta bounty={featured.bounty} now={now} />
          </li>
          {rest.map((row, index) => (
            <li key={row.bounty.bountyId} data-rank-row="" className="relative flex min-h-11 items-center gap-2 rounded-xs px-2 py-1 transition-colors duration-fast hover:bg-surface-hover">
              <RankBadge rank={index + 2} variant="disc" />
              <span className="flex min-w-0 flex-1 flex-col">
                <Link prefetch={false} href={bountyHref(row.bounty)} className="block content-center truncate text-sm font-semibold text-text after:absolute after:inset-0 after:rounded-xs after:content-['']">{row.bounty.title}</Link>
                {row.bounty.deadlineAt ? <CountdownProgress endsAt={row.bounty.deadlineAt} now={now} /> : null}
              </span>
              <RewardValue valuation={row.valuation} size="sm" />
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

export interface RecentlyPaidCardProps {
  enabled?: boolean;
  serviceDown?: boolean;
  limit?: number;
  allHref?: string;
  className?: string;
}

/**
 * Bounties whose winners were settled from escrow, in the order the
 * IF_BOUNTY_LIST `state=paid` page returns them. Each row is a real paid
 * bounty with its reward value; nothing is shown that the service did not list.
 */
export function RecentlyPaidCard({ enabled = true, serviceDown = false, limit = 6, allHref = '/bounties?tab=paid', className }: RecentlyPaidCardProps) {
  const list = useBounties({ state: 'paid' }, { enabled });
  const rows = list.items.slice(0, limit);
  const valuations = useBountyValuations(rows);
  return (
    <section aria-labelledby="recently-paid-title" className={cn('flex flex-col gap-3 rounded-md bg-surface-1 p-4', className)}>
      <CardHeader id="recently-paid-title" icon={<BadgeCheck aria-hidden="true" className="size-icon-sm text-success" />} title="Recently paid" href={allHref} action="All paid" />
      {serviceDown ? (
        <p className="py-4 text-center text-sm text-text-muted">Payouts show up here once bounties load</p>
      ) : list.loadable.state === 'loading' ? (
        <div className="flex flex-col gap-2" aria-busy="true"><span className="sr-only">Loading paid bounties</span><Skeleton height={surfaceSpacing(8)} /><Skeleton height={surfaceSpacing(8)} /><Skeleton height={surfaceSpacing(8)} /></div>
      ) : list.loadable.state === 'unsupported' ? (
        <UnavailableState variant="inline" title="Paid bounties" plural="auto" operation={list.loadable.operation} status={list.loadable.status} notServed={list.loadable.notServed} error={list.loadable.error} />
      ) : list.loadable.state === 'error' ? (
        <ErrorState variant="inline" title="Paid bounties can't load right now" message="Paid bounties can't load right now, try again" onRetry={list.loadable.retry} />
      ) : rows.length === 0 ? (
        <QuietSentence title="No bounties paid out yet" body="Paid rewards show up here" />
      ) : (
        <ul className="flex flex-col">
          {rows.map(bounty => (
            <li key={bounty.bountyId} data-payout-row="" className="relative flex min-h-9 items-center gap-2 rounded-xs px-1 transition-colors duration-fast hover:bg-surface-hover">
              <Avatar src={null} name={bounty.creatorWallet} size="sm" decorative />
              <Link prefetch={false} href={bountyHref(bounty)} className="min-w-0 flex-1 content-center truncate text-sm font-semibold text-text after:absolute after:inset-0 after:rounded-xs after:content-['']">{bounty.title}</Link>
              {bounty.winnersCount !== undefined ? <span className="sr-only">{formatCount(bounty.winnersCount)} {bounty.winnersCount === 1 ? 'winner' : 'winners'}</span> : null}
              <RewardValue valuation={valuations.valuationOf(bounty)} size="sm" />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/**
 * Highest value and recently paid cards. In the side column from xl; stacked
 * full width after the list below xl (the page orders the regions).
 */
export function BountyHighlights({ enabled = true, serviceDown = false, className }: { enabled?: boolean; serviceDown?: boolean; className?: string }) {
  const card = 'min-w-0';
  return (
    <div className={cn('flex flex-col gap-3', className)}>
      <HighestValueRail enabled={enabled} serviceDown={serviceDown} className={card} />
      <RecentlyPaidCard enabled={enabled} serviceDown={serviceDown} className={card} />
    </div>
  );
}
