'use client';
import { useId, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { ArrowLeftRight, Pencil, Share2, TrendingDown, TrendingUp } from 'lucide-react';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import { useWalletIdentities } from '@/core/market/use-wallet-identities';
import { AgeChip, Avatar, IconButton, Skeleton } from '@/ui/primitives';
import { shortAddress } from '@/utils/format';
import { CalloutMarketCap, EmbeddedCoinCard, type EmbeddedStatsState } from './embedded-coin-card';
import { FollowButton } from './follow-button';
import { ReportMenu } from './report-menu';
import type { CalloutView } from './callout-model';

export interface CalloutCardProps {
  callout: CalloutView;
  /** Live stats for the embedded pool, from the surrounding batch request. */
  stats: EmbeddedStatsState;
  /** in-feed cards sit in a surface-1 column with a hairline between calls; in-rail cards are surface-1 cards on canvas. */
  variant?: 'feed' | 'rail';
  /** Lines shown before "Show more". */
  clampLines?: 3 | 4;
  className?: string;
}

const clampClass = { 3: 'line-clamp-3', 4: 'line-clamp-4' } as const;
const urlPattern = /https?:\/\/[^\s<>"']+/g;

/** A link in a call's text when it is a plain http(s) address without credentials or hidden characters. */
function safeUrl(text: string): URL | null {
  try {
    const url = new URL(text);
    if (!['http:', 'https:'].includes(url.protocol) || url.username !== '' || url.password !== '' || /[\p{Cc}\p{Cf}\p{Cs}]/u.test(text)) return null;
    return url;
  } catch {
    return null;
  }
}

/** The call's text with its web addresses as accent links cut with an ellipsis at one line. */
export function calloutText(body: string): ReactNode[] {
  const parts: ReactNode[] = [];
  let last = 0;
  for (const match of body.matchAll(urlPattern)) {
    const raw = match[0].replace(/[.,;:!?)\]]+$/, '');
    const start = match.index ?? 0;
    const url = safeUrl(raw);
    if (!url) continue;
    if (start > last) parts.push(body.slice(last, start));
    parts.push(
      <a key={`${start}:${raw}`} href={url.href} target="_blank" rel="noopener noreferrer nofollow ugc" title={url.href} className="inline-block max-w-full truncate align-bottom text-accent hover:underline">
        {raw}
      </a>,
    );
    last = start + raw.length;
  }
  if (last < body.length) parts.push(body.slice(last));
  return parts;
}

/**
 * A call (components.md 33 and 34). A 40 px avatar beside the content: the first line with the
 * name, source marks, age, a quiet follow and the more menu; the text with accent links; the
 * embedded position card; an action row limited to what the backend serves (trade, the live market
 * cap, share). Reply, repost, like and view counters are left out until a counter contract exists,
 * and so are pictures and threads, which a call does not carry.
 */
export function CalloutCard({ callout, stats, variant = 'feed', clampLines = 4, className }: CalloutCardProps) {
  const headingId = useId();
  const bodyRef = useRef<HTMLParagraphElement | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [clamped, setClamped] = useState(false);
  const wallets = callout.authorWallet ? [callout.authorWallet] : [];
  const { identities, isPending } = useWalletIdentities(wallets);
  const identity = callout.authorWallet ? identities[callout.authorWallet] : undefined;
  const authorLabel = identity?.displayName ?? (callout.authorWallet ? shortAddress(callout.authorWallet) : `${callout.authorId.slice(0, 8)}…`);
  const profileHref = callout.authorWallet ? `/profile/${callout.authorWallet}` : null;
  const removed = callout.removed;

  function measure(node: HTMLParagraphElement | null) {
    bodyRef.current = node;
    if (node && !expanded) setClamped(node.scrollHeight > node.clientHeight + 1);
  }

  function expand() {
    setExpanded(true);
    requestAnimationFrame(() => bodyRef.current?.focus());
  }

  async function copyLink() {
    const target = callout.poolAddress ? `${window.location.origin}/coin/${callout.poolAddress}?tab=callouts&callout=${encodeURIComponent(callout.id)}` : window.location.href;
    try {
      await navigator.clipboard.writeText(target);
      toast.success('Link copied');
    } catch {
      toast.error("Couldn't copy link");
    }
  }

  return (
    <article aria-labelledby={headingId} data-callout-id={callout.id} className={cn('flex gap-3 bg-surface-1 p-4 max-sm:p-3', variant === 'feed' ? 'sl-hairline' : 'rounded-md', className)}>
      <div className="shrink-0">
        {profileHref ? (
          <Link prefetch={false} href={profileHref} className="flex rounded-pill" aria-label={`Open profile of ${authorLabel}`}>
            <Avatar src={identity?.avatarUrl ?? null} name={authorLabel} size="lg" decorative loading={isPending} />
          </Link>
        ) : (
          <Avatar src={null} name={authorLabel} size="lg" decorative />
        )}
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <header data-callout-line="first" className="flex min-h-6 min-w-0 items-center gap-1.5">
          <h3 id={headingId} className="flex min-w-0 shrink items-center text-base font-semibold text-text">
            {profileHref ? <Link prefetch={false} href={profileHref} className="truncate text-base font-semibold hover:underline">{authorLabel}</Link> : <span className="truncate" title={callout.authorId}>{authorLabel}</span>}
          </h3>
          {callout.direction === 'bullish' ? <span className="inline-flex shrink-0 items-center gap-0.5 text-xs font-semibold text-percent-up"><TrendingUp aria-hidden="true" className="size-icon-sm" />Bullish</span> : null}
          {callout.direction === 'bearish' ? <span className="inline-flex shrink-0 items-center gap-0.5 text-xs font-semibold text-percent-down"><TrendingDown aria-hidden="true" className="size-icon-sm" />Bearish</span> : null}
          {callout.direction === 'neutral' ? <span className="shrink-0 text-xs font-semibold text-text-muted">Neutral</span> : null}
          {callout.disclosure === 'sponsored' ? <span className="shrink-0 text-xs text-text-muted">Sponsored</span> : null}
          {callout.disclosure === 'creator' ? <span className="shrink-0 text-xs text-text-muted">Creator</span> : null}
          <span aria-hidden="true" className="shrink-0 text-base text-text-muted">·</span>
          <AgeChip iso={callout.createdAt} className="shrink-0 text-base text-text-muted" />
          {callout.corrected ? <span className="inline-flex shrink-0 items-center gap-1 text-xs text-text-faint"><Pencil aria-hidden="true" className="size-icon-sm" />Edited</span> : null}
          {callout.authorWallet ? <FollowButton wallet={callout.authorWallet} handle={identity?.displayName ?? null} variant="quiet" /> : null}
          <span className="ml-auto flex shrink-0">
            <ReportMenu subject={{ targetType: 'comment', targetId: callout.id, label: `callout by ${authorLabel}` }} />
          </span>
        </header>

        {removed ? (
          <p className="text-sm text-text-faint">This callout was removed</p>
        ) : (
          <div className="min-w-0">
            <p
              ref={measure}
              data-callout-body
              tabIndex={expanded ? -1 : undefined}
              className={cn('whitespace-pre-wrap break-words text-base text-text outline-none leading-5', !expanded && clampClass[clampLines])}
            >
              {calloutText(callout.body)}
            </p>
            {!expanded && clamped ? (
              <button type="button" onClick={expand} className="mt-1 text-sm font-semibold text-accent hover:underline">Show more</button>
            ) : null}
          </div>
        )}

        {callout.poolAddress && !removed ? (
          <EmbeddedCoinCard poolAddress={callout.poolAddress} stats={stats} positionDisclosure={callout.positionDisclosure} positionVerified={callout.positionVerified} />
        ) : callout.positionDisclosure && !removed ? (
          <p className="text-xs text-text-muted"><span className="font-semibold text-text-muted">Position </span>{callout.positionDisclosure}</p>
        ) : null}

        <footer className="-ml-2 flex min-w-0 items-center gap-2">
          {callout.poolAddress ? (
            <Link prefetch={false} href={`/coin/${callout.poolAddress}#trade`} aria-label="Trade this coin" title="Trade this coin" className="inline-flex size-control-height-sm items-center justify-center rounded-sm text-text-muted transition-colors duration-fast hover:bg-surface-hover hover:text-text [&_svg]:size-icon-md">
              <ArrowLeftRight aria-hidden="true" />
            </Link>
          ) : null}
          {callout.poolAddress && !removed ? <CalloutMarketCap stats={stats} className="ml-auto" /> : null}
          <IconButton label="Copy link" icon={<Share2 />} size="sm" className={cn('[&_svg]:size-icon-md', !(callout.poolAddress && !removed) && 'ml-auto')} onClick={() => { void copyLink(); }} />
        </footer>
      </div>
    </article>
  );
}

/** Loading placeholder matching the call's anatomy (avatar beside a first line, text and the position card). */
export function CalloutCardSkeleton({ className }: { className?: string }) {
  return (
    <div aria-hidden="true" className={cn('sl-hairline flex gap-3 bg-surface-1 p-4 max-sm:p-3', className)}>
      <Skeleton variant="circle" className="size-avatar-lg shrink-0" />
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <Skeleton width="var(--sl-skeleton-width-label)" />
        <Skeleton /><Skeleton width="var(--sl-skeleton-width-line)" />
        <div data-skeleton-embed className="h-16 w-full max-w-90 max-sm:max-w-none"><Skeleton variant="block" className="size-full rounded-sm" /></div>
      </div>
    </div>
  );
}
