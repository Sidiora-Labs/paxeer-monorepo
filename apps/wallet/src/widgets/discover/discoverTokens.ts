'use client';

/**
 * View types, the shared category and the formats of the Discover token rows. The reads themselves stay in
 * `DiscoverWidget.tsx` (`useDiscoverTokens`), which takes its rows from `discoverRows` and only adds the display
 * fields of a ranked pool here (`viewRows`).
 */
import { useSyncExternalStore } from 'react';
import { DEFAULT_DISCOVER_CATEGORY } from '@/lib/discover/list';
import type { EnrichedRankedToken } from '@/lib/queries/rankings';
import { compareDiscoverRowNames, type DiscoverRow } from './discoverRows';

export const DISCOVER_TOKEN_WORDING = {
  fallback: 'Tokens known to the explorer. Rankings are not available right now.',
  empty: 'No tokens in this list yet',
  refresh: 'Refresh',
  refreshing: 'Refreshing',
  unavailable: 'Tokens could not be loaded',
  source: 'Token rankings and token list',
  retry: 'Try again',
  stale: 'The token list did not answer. Rows may be out of date.',
  offline: 'You are offline',
  tokenHeading: '#  Token',
} as const;

export const DEFAULT_CATEGORY = DEFAULT_DISCOVER_CATEGORY;

export type DiscoverCategory = 'trending' | 'breakout' | 'new' | 'top_volume' | 'movers';

export const DISCOVER_CATEGORIES: readonly { value: DiscoverCategory; label: string }[] = [
  { value: 'trending', label: 'Trending' },
  { value: 'breakout', label: 'Breakout' },
  { value: 'new', label: 'New' },
  { value: 'top_volume', label: 'Volume' },
  { value: 'movers', label: 'Movers' },
];

export function categoryLabel(category: DiscoverCategory): string {
  return DISCOVER_CATEGORIES.find((entry) => entry.value === category)?.label ?? 'Trending';
}

/** A row of `discoverRows` with its list position and the figures of its ranked pool, when it has one. */
export type DiscoverViewRow = DiscoverRow & {
  position: number;
  marketCap: number | null;
  volume24h: number | null;
};

export type DiscoverTokensStatus = 'loading' | 'rows' | 'empty' | 'failed';

export interface DiscoverTokens {
  rows: DiscoverViewRow[];
  status: DiscoverTokensStatus;
  /** `explorer` while the rows are tokens known to the explorer (no ranked pool). */
  source: DiscoverRow['source'] | null;
  /** The ranking read failed while its earlier rows are still shown. */
  stale: boolean;
  /** Time of the last answer (ms), or null. */
  updatedAt: number | null;
  fetching: boolean;
  refetch: () => void;
}

function figure(value: number | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/** Adds the position and the market figures of the ranked pool to each row (display only). */
export function viewRows(
  rows: readonly DiscoverRow[],
  ranking: readonly EnrichedRankedToken[] | undefined
): DiscoverViewRow[] {
  const pools = new Map((ranking ?? []).map((token) => [token.poolAddress, token]));
  return rows.map((row, index) => {
    const pool = row.poolAddress ? pools.get(row.poolAddress) : undefined;
    return {
      ...row,
      position: row.rank ?? index + 1,
      marketCap: figure(pool?.marketCap),
      volume24h: figure(pool?.volume24h),
    };
  });
}

/* ------------------------------------------------------------------ shared category store */

let selected: DiscoverCategory = DEFAULT_CATEGORY;
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function setDiscoverCategory(next: DiscoverCategory): void {
  if (next === selected) return;
  selected = next;
  listeners.forEach((listener) => listener());
}

/** The selected ranking category, shared by the Discover root and the rankings page (memory only). */
export function useDiscoverCategory(): [DiscoverCategory, (next: DiscoverCategory) => void] {
  const value = useSyncExternalStore<DiscoverCategory>(
    subscribe,
    () => selected,
    () => DEFAULT_CATEGORY
  );
  return [value, setDiscoverCategory];
}

/* ------------------------------------------------------------------ formats */

const MINUS = '−';

export function changeText(
  change: number | null
): { text: string; sign: 'up' | 'down' | 'zero' } | null {
  if (change === null || !Number.isFinite(change)) return null;
  const sign = change > 0 ? 'up' : change < 0 ? 'down' : 'zero';
  const value = `${Math.abs(change).toFixed(2)}%`;
  return { text: sign === 'down' ? `${MINUS}${value}` : `+${value}`, sign };
}

/** "Last updated HH:MM" in the 24 h clock of the locale. */
export function updatedClock(updatedAt: number): string {
  return new Date(updatedAt).toLocaleTimeString(undefined, {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
}

/* ------------------------------------------------------------------ rankings page sort */

export type DiscoverSort = 'rank' | 'volume' | 'price' | 'change' | 'marketCap' | 'name';
export type SortDirection = 'desc' | 'asc';

export const DISCOVER_SORTS: readonly { value: DiscoverSort; label: string }[] = [
  { value: 'rank', label: 'Rank' },
  { value: 'volume', label: 'Volume' },
  { value: 'price', label: 'Price' },
  { value: 'change', label: '24h change' },
  { value: 'marketCap', label: 'Market cap' },
  { value: 'name', label: 'Name' },
];

/** Sorts offered for explorer-source rows (no volume, no change, no ranking). */
export const EXPLORER_SORTS: readonly DiscoverSort[] = ['price', 'marketCap', 'name'];

function sortValue(row: DiscoverViewRow, sort: DiscoverSort): number | null {
  switch (sort) {
    case 'volume':
      return row.volume24h;
    case 'price':
      return row.price;
    case 'change':
      return row.priceChange24h;
    case 'marketCap':
      return row.marketCap;
    default:
      return row.position;
  }
}

/**
 * Client-side sort over the fetched rows. Rank keeps list order (ascending rank by default); the figures sort
 * descending by default. `asc` flips either. Rows without the figure stay at the end in list order.
 */
export function sortRows(
  rows: readonly DiscoverViewRow[],
  sort: DiscoverSort,
  direction: SortDirection
): DiscoverViewRow[] {
  if (sort === 'name') {
    return [...rows].sort((a, b) =>
      direction === 'asc' ? compareDiscoverRowNames(a, b) : compareDiscoverRowNames(b, a)
    );
  }
  const flip = direction === 'asc' ? -1 : 1;
  return rows
    .map((row, index) => ({ row, index, value: sortValue(row, sort) }))
    .sort((a, b) => {
      if (a.value === null && b.value === null) return a.index - b.index;
      if (a.value === null) return 1;
      if (b.value === null) return -1;
      const base = sort === 'rank' ? a.value - b.value : b.value - a.value;
      return base === 0 ? a.index - b.index : base * flip;
    })
    .map((entry) => entry.row);
}
