import { useMemo, useSyncExternalStore } from 'react';
import type { Bar, ChartMode } from './udf-datafeed';

export function openingSwap(selection: string) {
  let bars: Bar[] = [];
  let closed = false;
  const listeners = new Set<() => void>();
  function publish(value: Bar[]) {
    bars = value;
    listeners.forEach(listener => listener());
  }
  return {
    selection,
    snapshot: () => bars,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    show(value: Bar[]) {
      if (!closed) publish(value);
    },
    ready(current: () => boolean) {
      // The library's dataReady callback precedes its canvas paint. Give the
      // frame a paint opportunity after applying sparse spacing.
      requestAnimationFrame(() => requestAnimationFrame(() => {
        if (closed || !current()) return;
        closed = true;
        publish([]);
      }));
    },
  };
}

// A late answer can only update the store for the selection that requested it.
export function useOpeningSwap(pool: string, mode: ChartMode, retry: number) {
  const selection = JSON.stringify([pool, mode, retry]);
  const swap = useMemo(() => openingSwap(selection), [selection]);
  return { swap, bars: useSyncExternalStore(swap.subscribe, swap.snapshot, swap.snapshot) };
}
