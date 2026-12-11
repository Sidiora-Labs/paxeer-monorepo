'use client';
import { useId } from 'react';
import Link from 'next/link';
import { Heart } from 'lucide-react';
import { Avatar, CountdownProgress } from '@/ui/primitives';
import { cn } from '@/lib/utils';
import { formatCount, shortAddress } from '@/utils/format';
import { BountyReward } from './bounty-reward';
import { BountyTokenChip } from './bounty-token-chip';
import { bountiesContract, type Bounty, type BountyBadge, type PoolStats, type ValuationContext } from './bounties-contract';
import type { BountyCardCreator } from './bounty-card';

/** Status, bounty, reward, time left, submissions, likes: one track list for the header row and every row. */
export const bountyRowColumns = 'lg:grid lg:grid-cols-[6.5rem_minmax(0,1fr)_9rem_7rem_6.5rem_4rem] lg:gap-x-4';

const pillTone: Record<BountyBadge['status'], string> = {
  open: 'bg-success text-on-success',
  ending: 'bg-warning text-on-warning',
  paid: 'bg-accent text-on-accent',
  submission: 'bg-surface-3 text-text',
  finished: 'bg-surface-3 text-text-muted',
  live: 'bg-success text-on-success',
  recent: 'bg-surface-3 text-text',
  detected: 'bg-surface-3 text-text',
  neutral: 'bg-surface-3 text-text-muted',
};

/** Filled status pill: dark text on the gain colour while open, on the warning colour while ending soon. */
export function BountyStatusPill({ badge, className }: { badge: BountyBadge; className?: string }) {
  return (
    <span data-status={badge.status} className={cn('inline-flex h-5 shrink-0 items-center whitespace-nowrap rounded-pill px-2 text-2xs font-bold uppercase tracking-[var(--sl-tracking-label)]', pillTone[badge.status], className)}>
      {badge.label}
    </span>
  );
}

const caption = 'text-xs font-semibold uppercase tracking-[var(--sl-tracking-label)] text-text-muted';

/** Captions over the list from lg, with a hairline under them. */
export function BountyListHeader({ className }: { className?: string }) {
  return (
    <div aria-hidden="true" data-list-header="" className={cn('sl-hairline hidden items-center px-4 py-2.5', bountyRowColumns, className)}>
      <span className={caption}>Status</span>
      <span className={caption}>Bounty</span>
      <span className={caption}>Reward</span>
      <span className={caption}>Time left</span>
      <span className={caption}>Submissions</span>
      <span className={cn(caption, 'text-right')}>Likes</span>
    </div>
  );
}

export interface BountyRowProps {
  bounty: Bounty;
  creator?: BountyCardCreator;
  stats?: PoolStats | null;
  valuationContext?: ValuationContext;
  now?: number;
  className?: string;
}

function Likes({ count }: { count: number }) {
  return (
    <span data-likes="" className="inline-flex items-center gap-1 text-sm tabular-nums text-text-muted" data-numeric>
      <Heart aria-hidden="true" className="size-icon-md" />
      <span>{formatCount(count)}<span className="sr-only"> likes</span></span>
    </span>
  );
}

function TimeLeft({ bounty, now }: { bounty: Bounty; now?: number }) {
  if (!bounty.deadlineAt) return <span className="text-sm text-text-faint"><span aria-hidden="true">—</span><span className="sr-only">No deadline</span></span>;
  return <CountdownProgress endsAt={bounty.deadlineAt} now={now} className="[&>span]:text-sm" />;
}

/**
 * One bounty in the list. From lg a top-aligned row on the shared columns
 * (rows are separated by hairlines); below lg a card with the status and the
 * reward on its first line, then the title, the author and the coin, then
 * time left, submissions and likes on one line. Built from the list's own
 * fields only: the cover art is served as an asset id without an address,
 * so it is left out.
 */
export function BountyRow({ bounty, creator, stats, valuationContext, now, className }: BountyRowProps) {
  const titleId = useId();
  const badge = bountiesContract.badgeFor(bounty, now);
  const target = `/bounties/${encodeURIComponent(bounty.bountyId)}`;
  const creatorLabel = creator?.label ?? shortAddress(bounty.creatorWallet);
  const author = (
    <span className="inline-flex min-w-0 items-center gap-1.5 text-sm text-text-muted">
      <Avatar src={creator?.avatarUrl ?? null} name={creatorLabel} size="xs" decorative />
      <span className="truncate">{creatorLabel}</span>
    </span>
  );
  const coin = bounty.poolAddress ? (
    <span className="relative z-10 flex min-w-0 items-center">
      <BountyTokenChip poolAddress={bounty.poolAddress} stats={stats} className="min-h-6 rounded-pill! border border-surface-3 bg-transparent" />
    </span>
  ) : null;
  const submissions = bounty.submissionsCount !== undefined ? (
    <span className="text-sm tabular-nums text-text-muted" data-numeric data-submissions="">{formatCount(bounty.submissionsCount)}<span className="lg:sr-only"> {bounty.submissionsCount === 1 ? 'submission' : 'submissions'}</span></span>
  ) : null;

  return (
    <article
      data-state={bounty.state}
      data-bounty-row=""
      aria-labelledby={titleId}
      className={cn(
        'group relative flex min-w-0 flex-col gap-2 rounded-sm border border-surface-3 bg-surface-1 p-3 transition-colors duration-fast hover:bg-surface-hover focus-within:bg-surface-hover',
        'lg:min-h-22 lg:items-start lg:rounded-none lg:border-x-0 lg:border-t-0 lg:bg-transparent lg:px-4 lg:py-4 lg:last:border-b-0',
        bountyRowColumns,
        className,
      )}
    >
      <div className="flex items-start justify-between gap-2 lg:contents">
        <BountyStatusPill badge={badge} className="self-start lg:col-start-1 lg:row-start-1 lg:justify-self-start" />
        <BountyReward bounty={bounty} context={valuationContext} layout="stacked" className="items-end text-right lg:col-start-3 lg:row-start-1 lg:items-start lg:text-left" />
      </div>
      <div className="flex min-w-0 flex-col gap-1.5 lg:col-start-2 lg:row-start-1">
        <h3 id={titleId} className="line-clamp-2 text-md font-semibold text-text">
          <Link prefetch={false} href={target} className="after:absolute after:inset-0 after:rounded-sm after:content-[''] lg:after:rounded-none">
            {bounty.title}
          </Link>
        </h3>
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5">
          {author}
          {coin}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 lg:contents">
        <span className="lg:col-start-4 lg:row-start-1 lg:pt-0.5"><TimeLeft bounty={bounty} now={now} /></span>
        <span className="lg:col-start-5 lg:row-start-1 lg:pt-0.5">{submissions ?? <span className="text-sm text-text-faint" aria-hidden="true">—</span>}</span>
        <span className="lg:col-start-6 lg:row-start-1 lg:justify-self-end lg:pt-0.5">{bounty.likesCount !== undefined ? <Likes count={bounty.likesCount} /> : null}</span>
      </div>
      <p className="sr-only">Status {badge.label}. Created by {creatorLabel}.</p>
    </article>
  );
}
