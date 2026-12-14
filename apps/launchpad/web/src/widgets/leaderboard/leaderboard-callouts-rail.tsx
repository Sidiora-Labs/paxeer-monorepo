'use client';
import { useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Megaphone } from 'lucide-react';
import { cn } from '@/lib/utils';
import { queryKeys } from '@/core/query-keys';
import { useFeed } from '@/core/market/use-feed';
import { Button, EmptyState, ErrorState, UnavailableState } from '@/ui/primitives';
import { CalloutCard, CalloutCardSkeleton } from '@/widgets/social/callout-card';
import { calloutWindows, feedCardView, withinWindow, type CalloutWindow } from '@/widgets/social/callout-model';
import { useCalloutStats } from '@/widgets/social/hot-callouts-panel';
import { LeaderboardCard, LeaderboardMenu } from './leaderboard-parts';

export interface LeaderboardCalloutsRailProps {
  title?: string;
  initialWindow?: CalloutWindow;
  className?: string;
}

const windowOptions = [{ value: '1d' as const, label: 'Last day' }, { value: '1w' as const, label: 'Last week' }];
const windowShort = { '1d': '1D', '1w': '1W' } as const;

/**
 * The leaderboard's side list: its heading (20px semibold, on the title row)
 * with the window as a small menu at its right, then one card holding the calls
 * of the relevance feed for that window, separated by hairline rules. Loading,
 * unavailable, failed and empty states sit in the same card.
 */
export function LeaderboardCalloutsRail({ title = 'Best callouts', initialWindow = '1d', className }: LeaderboardCalloutsRailProps) {
  const [range, setRange] = useState<CalloutWindow>(initialWindow);
  const [cursor, setCursor] = useState<string | null>(null);
  const queryClient = useQueryClient();
  const feed = useFeed('relevance', cursor);
  const all = useMemo(() => (feed.state === 'ready' ? (feed.data.Entries ?? []).map(feedCardView) : []), [feed]);
  const callouts = useMemo(() => withinWindow(all, calloutWindows[range]), [all, range]);
  const statsFor = useCalloutStats(callouts);

  return (
    <aside aria-label={title} className={cn('flex min-w-0 flex-col', className)}>
      <div className="flex min-h-9 items-center justify-between gap-3">
        <h2 className="text-base font-semibold text-text">{title}</h2>
        <LeaderboardMenu label="Time range" value={range} options={windowOptions} short={windowShort} onChange={setRange} />
      </div>
      <LeaderboardCard radius="md" frameClassName="mt-3" className="overflow-hidden" aria-busy={feed.state === 'loading' || undefined}>
        {feed.state === 'loading' ? (
          <div>
            <span className="sr-only">Loading callouts</span>
            <CalloutCardSkeleton />
          </div>
        ) : feed.state === 'unsupported' ? (
          <UnavailableState title="Callouts" plural="auto" operation={feed.operation} status={feed.status} notServed={feed.notServed} error={feed.error} message={feed.status === 503 ? 'Check back in a bit' : undefined} onRetry={() => { void queryClient.invalidateQueries({ queryKey: queryKeys.feed('relevance', cursor, 50) }); }} />
        ) : feed.state === 'error' ? (
          <ErrorState title="Can't load callouts right now" message="Check your connection and try again" onRetry={feed.retry} />
        ) : callouts.length === 0 ? (
          <EmptyState
            icon={Megaphone}
            title={all.length === 0 ? 'No callouts yet' : `No callouts in the last ${range === '1d' ? 'day' : 'week'}`}
            body={all.length === 0 ? 'Callouts from traders show up here' : range === '1d' ? 'Try the last week' : 'Check back soon'}
            action={all.length === 0 ? <Button variant="secondary" size="sm" href="/explore">Browse coins</Button> : range === '1d' ? <Button variant="secondary" size="sm" onClick={() => setRange('1w')}>Show the last week</Button> : null}
            announce
          />
        ) : (
          <div className="flex flex-col [&>article:last-child]:-mb-[var(--sl-edge-width)]">
            {callouts.map(callout => <CalloutCard key={callout.id} callout={callout} stats={statsFor(callout.poolAddress)} variant="feed" />)}
          </div>
        )}
      </LeaderboardCard>
      {feed.state === 'ready' && feed.data.Cursor ? <Button className="mt-3" variant="secondary" size="sm" onClick={() => setCursor(feed.data.Cursor)}>Next page</Button> : null}
      {cursor ? <Button className="mt-2" variant="ghost" size="sm" onClick={() => setCursor(null)}>First page</Button> : null}
    </aside>
  );
}
