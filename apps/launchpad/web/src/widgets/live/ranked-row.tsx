'use client';
import Link from 'next/link';
import { ChevronRight } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { SectionHeader } from '@/ui/primitives';
import type { LiveDirectoryEntry } from './use-live-directory';
import { StreamCard, StreamTilePlaceholder } from './stream-card';

export type LiveSort = 'viewers' | 'mcap';

export const liveSortLabels: Record<LiveSort, string> = { viewers: 'Most viewers', mcap: 'Highest market cap' };

/** `?sort=` value to a known ranking; anything else falls back to viewers. */
export function parseLiveSort(raw: string | null | undefined): LiveSort {
  return raw === 'mcap' ? 'mcap' : 'viewers';
}

export function showAllHref(sort: LiveSort): string {
  return `/live/all?sort=${sort}`;
}

export const rankedRowSize = 4;

/** Grid columns for stream cards on the show-all page: two per row on phones, three from md, four from xl. */
export const streamGridClass = 'grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-4';

/** A section row: one sideways-scrolling line on phones that runs to the screen edges (two cards and a bit in view), four equal columns from md. */
export const rankedRowListClass = 'scrollbar-none -mx-4 flex scroll-px-4 gap-4 overflow-x-auto snap-x snap-mandatory px-4 pb-1 md:mx-0 md:grid md:grid-cols-4 md:overflow-visible md:px-0 md:pb-0';

/** Each card of a section row: about five twelfths of the row on phones, one grid column from md. */
export const rankedRowItemClass = 'w-5/12 min-w-0 shrink-0 snap-start md:w-auto';

export interface RankedRowProps {
  sort: LiveSort;
  entries: readonly LiveDirectoryEntry[];
  creatorLabel(wallet: string): string;
  loading?: boolean;
  /** Keep the row's frame with static card placeholders (directory unavailable or nobody live). */
  placeholder?: boolean;
  /** Compact state pill centred over the placeholder cards (unavailable or nobody live); only shown with `placeholder`. */
  notice?: ReactNode;
  className?: string;
}

export function RankedRow({ sort, entries, creatorLabel, loading = false, placeholder = false, notice, className }: RankedRowProps) {
  const visible = entries.slice(0, rankedRowSize);
  const frames = loading || placeholder;
  return (
    <section data-live-row={sort} aria-label={liveSortLabels[sort]} className={cn('flex flex-col gap-4', className)}>
      <SectionHeader
        className="items-center"
        title={liveSortLabels[sort]}
        titleClassName="text-lg font-semibold"
        level={2}
        loading={loading}
        action={
          <Link prefetch={false} href={showAllHref(sort)} data-keeps-size className="sl-hit-area inline-flex min-h-8 items-center gap-1 rounded-sm px-2 text-sm font-medium text-text-muted transition-colors duration-fast hover:bg-surface-hover hover:text-text">
            Show all
            <span className="sr-only"> {liveSortLabels[sort].toLowerCase()} streams</span>
            <ChevronRight aria-hidden="true" className="size-4" />
          </Link>
        }
      />
      <div className="relative">
        <ol className={rankedRowListClass} aria-label={placeholder ? `${liveSortLabels[sort]}: no streams to show` : undefined}>
          {frames
            ? Array.from({ length: rankedRowSize }, (_, index) => (
              <li key={index} aria-hidden="true" className={rankedRowItemClass}><StreamTilePlaceholder loading={loading} /></li>
            ))
            : visible.map(entry => (
              <li key={entry.stream.id} className={rankedRowItemClass}>
                <StreamCard layout="tile" entry={entry} creatorLabel={creatorLabel(entry.creatorWallet)} />
              </li>
            ))}
        </ol>
        {placeholder && notice ? (
          <div data-live-row-notice className="pointer-events-none absolute inset-0 flex items-center justify-center p-4">
            <div className="pointer-events-auto flex max-w-full justify-center">{notice}</div>
          </div>
        ) : null}
      </div>
    </section>
  );
}
