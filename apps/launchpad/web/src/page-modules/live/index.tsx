'use client';

import { Radio } from 'lucide-react';
import { Button, EmptyState, NoticeBar, Skeleton } from '@/ui/primitives';
import type { Loadable } from '@/core/market/unsupported';
import { HeroCarousel, HeroEdge, HeroFramePlaceholder } from '@/widgets/live/hero-carousel';
import { LiveUnavailable } from '@/widgets/live/live-unavailable';
import { RankedRow } from '@/widgets/live/ranked-row';
import { useLiveDirectory, type LiveDirectory, type LiveDirectoryData, type SourceState } from '@/widgets/live/use-live-directory';

export interface DirectoryFailure { operation: string; status: number | null; message: string }

/** The real failure of the directory request, for the unavailable panel; null while loading or ready. */
export function directoryFailure(state: Loadable<LiveDirectoryData>): DirectoryFailure | null {
  if (state.state === 'unsupported') return { operation: state.operation, status: state.status, message: state.message };
  if (state.state === 'error') {
    const status = (state.error as { status?: unknown }).status;
    return { operation: 'IF_STREAM_LIST', status: typeof status === 'number' ? status : null, message: state.error.message };
  }
  return null;
}

/** Enrichment sources that failed during the last refresh, named in plain words (no operation ids or codes). */
export function degradedSources(data: LiveDirectoryData): string[] {
  const out: string[] = [];
  const describe = (label: string, source: SourceState) => {
    if (source.state === 'unsupported' || source.state === 'error') out.push(label);
  };
  describe('Market caps', data.sources.stats);
  describe('Coin details', data.sources.identity);
  describe('Coin names and images', data.sources.metadata);
  return out;
}

/** The page name is available to assistive technology above the hero. */
export function LiveHeading() {
  return <h1 className="sr-only">Live streams</h1>;
}

export function DirectoryNotices({ directory }: { directory: LiveDirectory }) {
  if (directory.state.state !== 'ready') return null;
  const degraded = degradedSources(directory.state.data);
  const truncated = directory.state.data.truncated;
  if (degraded.length === 0 && !truncated) return null;
  return (
    <div className="flex flex-col gap-2">
      {degraded.length > 0 ? (
        <NoticeBar tone="warning" title="Some details can't load right now">
          Missing for now: {degraded.join(', ').toLowerCase()}
        </NoticeBar>
      ) : null}
      {truncated ? (
        <NoticeBar tone="info">Showing the top {directory.entries.length} live streams</NoticeBar>
      ) : null}
    </div>
  );
}

export function NobodyLive() {
  return (
    <EmptyState
      icon={Radio}
      title="No live streams right now"
      body="Streams show up here as soon as a creator goes live from their coin page"
      action={<Button href="/create" variant="secondary" size="sm">Create coin</Button>}
      headingLevel={2}
      announce
      className="p-4 sm:p-8"
    />
  );
}

/**
 * The one empty state of a live page when nobody is live: a raised panel in the
 * page flow (no frames, rows or placeholders behind it), so its action reads as
 * an enclosed button and the page ends well above the phone navigation.
 * `hero`: the live screen's panel takes the hero card's place (its width, about
 * its 420 px height, its radius and hairline edge) with the message centred.
 * `panel`: the show-all page's compact panel under its header.
 */
export function LiveEmptyPanel({ size = 'panel' }: { size?: 'hero' | 'panel' }) {
  if (size === 'hero') {
    return (
      <div data-live-empty="" className="relative mx-auto flex min-h-105 w-full min-w-0 max-w-272 items-center justify-center rounded-lg bg-surface-1">
        <NobodyLive />
        <HeroEdge />
      </div>
    );
  }
  return (
    <div data-live-empty="" className="mx-auto w-full min-w-0 max-w-content-narrow-max-width rounded-lg bg-surface-1">
      <NobodyLive />
    </div>
  );
}

function LiveDirectoryHero({ loading = false, failure, refresh }: { loading?: boolean; failure: DirectoryFailure | null; refresh: () => void }) {
  return (
    <HeroFramePlaceholder>
      <div className="grid w-full min-w-0">
        <div aria-hidden="true" inert className="invisible col-start-1 row-start-1 pointer-events-none">
          <NobodyLive />
        </div>
        <div className="col-start-1 row-start-1 flex min-w-0 items-center justify-center">
          {loading ? <Skeleton variant="block" className="size-full" /> : failure ? (
            <LiveUnavailable operation={failure.operation} status={failure.status} message={failure.message} onRetry={refresh} surface={2} />
          ) : null}
        </div>
      </div>
    </HeroFramePlaceholder>
  );
}

export default function LiveModule() {
  const directory = useLiveDirectory();
  const { state } = directory;
  const failure = directoryFailure(state);
  const ready = state.state === 'ready' && directory.entries.length > 0;
  const empty = state.state === 'ready' && directory.entries.length === 0;

  return (
    <div className="mx-auto flex w-full min-w-0 max-w-480 flex-col gap-3 px-4 pb-8 pt-3 md:px-6">
      <LiveHeading />
      {ready ? (
        <>
          <DirectoryNotices directory={directory} />
          <HeroCarousel entries={directory.featured} creatorLabel={directory.creatorLabel} />
          <RankedRow sort="viewers" entries={directory.byViewers} creatorLabel={directory.creatorLabel} />
          <RankedRow sort="mcap" entries={directory.byMcap} creatorLabel={directory.creatorLabel} />
        </>
      ) : empty ? (
        <LiveEmptyPanel size="hero" />
      ) : (
        <div aria-busy={state.state === 'loading' || directory.isRefreshing || undefined} className="flex flex-col gap-3 [&_[data-live-row]]:gap-2 [&_[data-live-row]_h2]:text-base [&_[data-live-row]_ol]:flex-wrap [&_[data-live-row]_ol]:overflow-visible">
          {state.state === 'loading' ? <span className="sr-only" role="status">Loading streams</span> : null}
          <LiveDirectoryHero loading={state.state === 'loading'} failure={failure} refresh={directory.refresh} />
          {(['viewers', 'mcap'] as const).map(sort => (
            <RankedRow
              key={sort}
              sort={sort}
              entries={[]}
              creatorLabel={directory.creatorLabel}
              loading={state.state === 'loading'}
              placeholder={state.state !== 'loading'}
              notice={failure ? <LiveUnavailable operation={failure.operation} status={failure.status} surface={2} /> : undefined}
            />
          ))}
        </div>
      )}
    </div>
  );
}
