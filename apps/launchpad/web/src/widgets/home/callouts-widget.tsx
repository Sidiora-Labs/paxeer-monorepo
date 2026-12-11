'use client';
import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { useQueryClient } from '@tanstack/react-query';
import { Circle, Megaphone, Pause, Play } from 'lucide-react';
import { cn } from '@/lib/utils';
import { EmptyState, ErrorState, UnavailableState } from '@/ui/primitives';
import { useFeed, type FeedOrder } from '@/core/market/use-feed';
import { queryKeys } from '@/core/query-keys';
import { CalloutCard, CalloutCardSkeleton } from '@/widgets/social/callout-card';
import { feedCardView, type CalloutView } from '@/widgets/social/callout-model';
import { useCalloutStats } from '@/widgets/social/hot-callouts-panel';
import type { WidgetProps } from './widget-registry';
import { columnNoticeClass, columnToolbarClass } from './panel-state';
import { useColumnHeaderSlot } from './column-slot';

/**
 * In a board column the Live control sits in the header, so the callouts body has no tab row while
 * the neighbouring columns (Trending, Leaderboard) do: a spacer as high as their tab row (h-11) sits
 * above the centred states, so the states of a row of cards line up.
 */
export const noTabRowSpacerClass = 'h-11 shrink-0';

export type CalloutsFeed = 'latest' | 'hot';

export const calloutFeeds: { value: CalloutsFeed; label: string }[] = [
  { value: 'latest', label: 'Latest' },
  { value: 'hot', label: 'Hot' },
];

export function feedOrderFor(feed: CalloutsFeed): FeedOrder {
  return feed === 'latest' ? 'chronological' : 'relevance';
}

export const calloutsUnavailableMessage = 'Callouts are coming soon';

export const calloutsEmpty: Record<CalloutsFeed, { title: string; body: string }> = {
  latest: { title: 'No callouts yet', body: 'Calls from traders show up here as soon as they are posted' },
  hot: { title: 'No hot callouts yet', body: 'The most talked-about calls rise to the top here' },
};

export function matchesCallout(callout: CalloutView, filter: string): boolean {
  const needle = filter.trim().toLowerCase();
  if (!needle) return true;
  return callout.body.toLowerCase().includes(needle) || (callout.poolAddress ?? '').includes(needle) || (callout.authorWallet ?? '').includes(needle) || callout.authorId.toLowerCase().includes(needle);
}

export interface CalloutsFeedState {
  page: ReturnType<typeof useFeed>;
  visible: CalloutView[];
  statsFor: ReturnType<typeof useCalloutStats>;
  paused: boolean;
  pending: number;
  togglePause(): void;
  retry(): void;
}

/**
 * One connected discovery feed, filtered. Pausing freezes the list the viewer is reading while
 * the query keeps refreshing; `pending` counts what arrived meanwhile.
 */
export function useCalloutsFeed(feed: CalloutsFeed, filter: string): CalloutsFeedState {
  const order = feedOrderFor(feed);
  const page = useFeed(order);
  const queryClient = useQueryClient();
  const data = page.state === 'ready' ? page.data : null;
  const live = useMemo<CalloutView[]>(() => data ? data.Entries.map(feedCardView) : [], [data]);
  const [frozen, setFrozen] = useState<{ cards: CalloutView[]; seen: ReadonlySet<string>; pending: number } | null>(null);
  const paused = frozen !== null;
  useEffect(() => { setFrozen(null); }, [feed]);
  useEffect(() => {
    if (page.state !== 'ready') return;
    setFrozen(snapshot => {
      if (!snapshot) return snapshot;
      const seen = new Set(snapshot.seen);
      let pending = snapshot.pending;
      for (const callout of live) {
        const identity = `${callout.source}:${callout.id}`;
        if (seen.has(identity)) continue;
        seen.add(identity);
        if (!callout.removed) pending += 1;
      }
      // Keep arrivals through page eviction/removal; reappearance is not another arrival.
      // A first observation that is already removed is remembered but never counted.
      return seen.size === snapshot.seen.size ? snapshot : { ...snapshot, seen, pending };
    });
  }, [live, page.state]);
  const callouts = frozen ? frozen.cards : live;
  const visible = useMemo(() => callouts.filter(callout => matchesCallout(callout, filter)), [callouts, filter]);
  const statsFor = useCalloutStats(visible);
  const pending = frozen?.pending ?? 0;
  return {
    page,
    visible,
    statsFor,
    paused,
    pending,
    togglePause() { setFrozen(snapshot => snapshot ? null : { cards: live, seen: new Set(live.map(callout => `${callout.source}:${callout.id}`)), pending: 0 }); },
    retry() { void queryClient.invalidateQueries({ queryKey: queryKeys.feed(order, null, 50) }); },
  };
}

/**
 * Live / paused toggle for a callouts feed. A dot carries the status (success while live), the icon
 * the action the click takes (pause while live, play while paused), and the hover text says both.
 */
export function FeedPauseButton({ state, compact = false, className }: { state: Pick<CalloutsFeedState, 'paused' | 'pending' | 'togglePause'>; compact?: boolean; className?: string }) {
  const { paused, pending } = state;
  return (
    <button
      type="button"
      aria-pressed={paused}
      title={paused ? 'Paused. Resume live updates' : 'Live updates on. Click to pause'}
      onClick={state.togglePause}
      className={cn(
        'inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap border border-transparent text-xs font-medium focus-visible:bg-surface-hover focus-visible:text-text',
        compact
          // In a panel's head row: a quiet control beside the icon buttons, no fill and no pill.
          ? cn('h-6 rounded-xs bg-transparent px-1.5 hover:bg-surface-hover hover:text-text', paused ? 'text-text' : 'text-text-muted')
          : cn('h-control-height-sm rounded-pill px-3', paused ? 'bg-surface-3 text-text' : 'bg-surface-2 text-text-muted hover:bg-surface-hover hover:text-text'),
        className,
      )}
    >
      <Circle aria-hidden="true" data-feed-status={paused ? 'paused' : 'live'} className={cn('size-2 shrink-0 fill-current', paused ? 'text-text-faint' : 'text-success')} />
      <span className={cn(compact && 'sr-only @min-column-icon:not-sr-only')}>{paused ? (pending > 0 ? `Paused, ${pending} new` : 'Paused') : 'Live'}</span>
      {paused ? <Play aria-hidden="true" className="size-3" /> : <Pause aria-hidden="true" className="size-3" />}
    </button>
  );
}

/** The feed body: skeleton, unavailable, error, empty or the callout cards. A polite live region only while live. */
export function CalloutsFeedBody({ feed, filter, state, className }: { feed: CalloutsFeed; filter: string; state: CalloutsFeedState; className?: string }) {
  const { page, visible, statsFor, paused } = state;
  const inColumn = useColumnHeaderSlot() !== undefined;
  return (
    <div aria-live={paused ? 'off' : 'polite'} aria-busy={page.state === 'loading'} className={cn('flex min-h-0 flex-1 flex-col overflow-y-auto', className)}>
      {inColumn && page.state !== 'loading' && (page.state !== 'ready' || visible.length === 0) ? <div aria-hidden="true" className={noTabRowSpacerClass} /> : null}
      {page.state === 'loading' ? (
        <>
          <span className="sr-only">Loading callouts</span>
          <CalloutCardSkeleton /><CalloutCardSkeleton /><CalloutCardSkeleton />
        </>
      ) : page.state === 'unsupported' ? (
        <UnavailableState variant="chip" plural="auto" surface={1} wrap className={columnNoticeClass} title="Callouts" operation={page.operation} status={page.status} notServed={page.notServed} message={page.status === 503 ? calloutsUnavailableMessage : page.message} onRetry={state.retry} />
      ) : page.state === 'error' ? (
        <ErrorState variant="chip" className={columnNoticeClass} message="Couldn't load callouts" error={page.error} onRetry={page.retry} />
      ) : visible.length === 0 ? (
        <EmptyState icon={Megaphone} className="my-auto [&_p]:text-balance" title={filter.trim() ? 'No callouts match this filter' : calloutsEmpty[feed].title} body={filter.trim() ? `Nothing matches "${filter.trim()}"` : calloutsEmpty[feed].body} />
      ) : (
        visible.map(callout => <CalloutCard key={`${callout.source}:${callout.id}`} callout={callout} stats={statsFor(callout.poolAddress)} />)
      )}
    </div>
  );
}

export interface CalloutsWidgetProps extends WidgetProps {
  /** Which feed this column reads. Each column is one feed, named in its header (Latest callouts, Hot callouts). */
  feed?: CalloutsFeed;
}

/**
 * Callouts column (WP-09, features.csv 151-152): one connected discovery feed
 * as callout cards, with a live / paused toggle in the column header.
 */
export function CalloutsWidget({ filter, feed = 'latest' }: CalloutsWidgetProps) {
  const state = useCalloutsFeed(feed, filter);
  const headerSlot = useColumnHeaderSlot();
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* Board feeds place the live control beside the column title. */}
      {headerSlot === undefined ? (
        <div className={columnToolbarClass}>
          <FeedPauseButton state={state} className="ml-auto" />
        </div>
      ) : headerSlot ? createPortal(<FeedPauseButton state={state} compact />, headerSlot) : null}
      <CalloutsFeedBody feed={feed} filter={filter} state={state} className="pb-2" />
    </div>
  );
}

/** Hot callouts column: the relevance-ordered discovery feed. */
export function HotCalloutsWidget(props: WidgetProps) {
  return <CalloutsWidget {...props} feed="hot" />;
}

export default CalloutsWidget;
