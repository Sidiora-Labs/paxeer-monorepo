'use client';
import { useEffect, useRef, useState } from 'react';

export interface ScrollBox { scrollLeft: number; clientWidth: number; scrollWidth: number }
export interface ScrollEdges { start: boolean; end: boolean }

/** Which ends of a sideways scroller have content past them: `start` once it is scrolled, `end` while more sits to the right. */
export function scrollEdges(box: ScrollBox): ScrollEdges {
  return { start: box.scrollLeft > 1, end: box.scrollLeft + box.clientWidth < box.scrollWidth - 1 };
}

/**
 * The edges of a sideways scroller that have content past them, kept current on scroll, on a resize of
 * the window, the scroller or its children. `key` re-attaches the measurement when the content changes
 * (a count of tabs, rows or figures).
 */
export function useScrollEdges<T extends HTMLElement = HTMLDivElement>(key: unknown = 0) {
  const ref = useRef<T | null>(null);
  const [edges, setEdges] = useState<ScrollEdges>({ start: false, end: false });
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const measure = () => {
      const next = scrollEdges(element);
      setEdges(current => (current.start === next.start && current.end === next.end ? current : next));
    };
    measure();
    element.addEventListener('scroll', measure, { passive: true });
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null;
    observer?.observe(element);
    for (const child of Array.from(element.children)) observer?.observe(child);
    window.addEventListener('resize', measure);
    return () => {
      element.removeEventListener('scroll', measure);
      observer?.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [key]);
  return { ref, ...edges };
}

/** The attributes that mark a row's edges with content past them, for the fade. */
export function edgeFadeAttributes(edges: ScrollEdges) {
  return {
    'data-tab-scroller': '',
    'data-fade-start': edges.start ? '' : undefined,
    'data-fade-end': edges.end ? '' : undefined,
  } as const;
}

/**
 * The soft 32 px fade at each edge of a sideways row marked by `edgeFadeAttributes`, on whatever
 * surface sits behind the row; with both edges marked the two fades combine. The row itself carries
 * `scrollbar-none` beside its `overflow-x-auto`.
 */
export const edgeFadeClass =
  'data-[fade-end]:mask-r-from-[calc(100%-var(--sl-space-8))] data-[fade-start]:mask-l-from-[calc(100%-var(--sl-space-8))]';
