'use client';
import { useEffect, useRef } from 'react';
import type { Loadable } from '@/core/market/unsupported';

/** A single scrolling toolbar keeps column controls together at narrow widths. */
export const columnToolbarClass = 'scrollbar-none flex min-h-10 shrink-0 flex-nowrap items-center gap-2 overflow-x-auto overflow-y-hidden px-2 py-1.5';

/**
 * Placement of a degraded-state chip (UnavailableState / ErrorState `variant="chip"`) inside a
 * column body: a compact pill centred in the card under the tab row, so the column frame, header
 * and tab row keep their layout. The pill takes surface-2 on the surface-1 card (background
 * contrast only).
 */
export const columnNoticeClass = 'mx-4 my-auto self-center';

/** The one state a ranking panel renders: skeleton, data (including empty), unsupported or error. */
export type PanelState<T> = Loadable<T>;

/**
 * Pure derivation of what a ranking panel shows from the explore hook.
 *
 * - `loading` (no data yet, request in flight) wins over the ranking's own
 *   state, so a skeleton is never drawn next to an error.
 * - Data, once present, stays rendered through background refetches: the
 *   explore hook keeps its snapshot, so `loading` is false and ranking is ready.
 * - `previous` is the last settled state for the same key. React Query resets a
 *   query that has no data to `pending` on every refetch (poll, focus, retry),
 *   which would swap a settled error for a skeleton and back again each cycle.
 *   While such a refetch is in flight the settled error / unsupported state is
 *   kept until the refetch settles.
 */
export function derivePanelState<T>(loading: boolean, ranking: Loadable<T>, previous: Loadable<T> | null): PanelState<T> {
  const live: Loadable<T> = loading ? { state: 'loading' } : ranking;
  if (live.state === 'loading' && previous && (previous.state === 'error' || previous.state === 'unsupported')) return previous;
  return live;
}

/**
 * Hook form of derivePanelState: remembers the last settled state per `key`
 * (the ranking category), so switching category starts from a skeleton.
 */
export function usePanelState<T>(loading: boolean, ranking: Loadable<T>, key: string): PanelState<T> {
  const settled = useRef<{ key: string; value: Loadable<T> } | null>(null);
  const previous = settled.current && settled.current.key === key ? settled.current.value : null;
  const shown = derivePanelState(loading, ranking, previous);
  useEffect(() => {
    if (shown.state !== 'loading') settled.current = { key, value: shown };
    else if (settled.current?.key !== key) settled.current = null;
  });
  return shown;
}
