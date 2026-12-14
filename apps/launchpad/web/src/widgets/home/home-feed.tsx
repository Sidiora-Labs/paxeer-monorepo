'use client';
import { useId, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronUp } from 'lucide-react';
import { cn } from '@/lib/utils';
import { tabIds } from '@/ui/primitives/controls';
import { FeedWords } from './word-tabs';
import { TrendingWidget } from './trending-widget';
import {
  CalloutsFeedBody,
  FeedPauseButton,
  useCalloutsFeed,
  type CalloutsFeed,
} from './callouts-widget';

export type HomeFeedTab = 'coins' | CalloutsFeed;

export const homeFeedTabs: { value: HomeFeedTab; label: string }[] = [
  { value: 'coins', label: 'Coins' },
  { value: 'latest', label: 'Callouts' },
  { value: 'hot', label: 'Top' },
];

/**
 * Compact home discovery, with the board's coin ranking first: one feed at a time, chosen by three
 * section tabs, with the feed's one small control (the callouts live switch) at the row's right.
 */
export function HomeFeed({ className }: { className?: string }) {
  const [feed, setFeed] = useState<HomeFeedTab>('coins');
  const [controlSlot, setControlSlot] = useState<HTMLElement | null>(null);
  const id = useId();
  const ids = tabIds(id, feed);

  return (
    <div
      data-home-feed=""
      className={cn('mx-auto my-3 flex w-[calc(100%-var(--sl-space-6))] max-w-120 shrink-0 flex-col rounded-md border border-surface-3 bg-surface-1', className)}
    >
      <FeedWords
        label="Home discovery"
        tabs={homeFeedTabs.map(tab => ({ id: tab.value, label: tab.label }))}
        active={feed}
        onChange={setFeed}
        idPrefix={id}
        trailing={<div ref={setControlSlot} data-feed-control="" className="flex shrink-0 items-center empty:hidden" />}
      />
      <div role="tabpanel" id={ids.panel} aria-labelledby={ids.tab} className="flex flex-col">
        {feed === 'coins' ? (
          <TrendingWidget standalone columnId="home-coins" filter="" density="comfortable" view="list" />
        ) : (
          <CompactCallouts key={feed} feed={feed} controlSlot={controlSlot} />
        )}
      </div>
    </div>
  );
}

function CompactCallouts({ feed, controlSlot }: { feed: CalloutsFeed; controlSlot: HTMLElement | null }) {
  const state = useCalloutsFeed(feed, '');
  return (
    <>
      {controlSlot ? createPortal(<FeedPauseButton state={state} compact />, controlSlot) : null}
      {state.paused && state.pending > 0 ? (
        <button
          type="button"
          onClick={state.togglePause}
          className="mx-4 my-2 inline-flex h-control-height-sm w-[calc(100%-2rem)] items-center justify-center gap-1.5 rounded-sm bg-surface-2 text-xs font-medium text-text hover:bg-surface-hover"
        >
          <ChevronUp aria-hidden="true" className="size-icon-sm" />
          {state.pending} new {state.pending === 1 ? 'callout' : 'callouts'}
        </button>
      ) : null}
      <CalloutsFeedBody feed={feed} filter="" state={state} className="flex-none overflow-visible" />
    </>
  );
}

export default HomeFeed;
