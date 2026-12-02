'use client';

import { type ReactNode, type RefObject, useEffect, useRef } from 'react';
import { cn } from '@/lib/cn';
import { TYPE } from './kit-styles';

/**
 * Collapse progress of a large title: 0 while the whole 52 row shows, 1 once it has scrolled under the bar.
 * Reads the scroll of `scroller` (the window when omitted) and reports every change.
 */
export function useLargeTitleProgress(
  row: RefObject<HTMLElement | null>,
  onProgress: ((progress: number) => void) | undefined,
  scroller?: RefObject<HTMLElement | null>
) {
  const report = useRef(onProgress);
  report.current = onProgress;
  useEffect(() => {
    const element = row.current;
    if (!element) return;
    const target: HTMLElement | Window = scroller?.current ?? window;
    let last = -1;
    const update = () => {
      const height = element.offsetHeight || 1;
      const scrolled = target instanceof Window ? target.scrollY : target.scrollTop;
      const progress = Math.min(1, Math.max(0, scrolled / height));
      if (progress === last) return;
      last = progress;
      element.style.setProperty('--large-title-progress', String(progress));
      element.dataset.collapsed = progress >= 1 ? 'true' : 'false';
      report.current?.(progress);
    };
    update();
    target.addEventListener('scroll', update, { passive: true });
    return () => target.removeEventListener('scroll', update);
  }, [row, scroller]);
}

/**
 * Large title (B-8, K-24): 34/41 bold in a 52 row under the 44 bar; it wraps, never cut. As the page scrolls the
 * row fades; `onProgress` gives the collapse progress (0…1) so the bar can fade its 17 semibold title in.
 * The heading keeps `id` and `tabIndex -1` for the focus move on a route change; one `h1` per page.
 */
export function LargeTitle({
  children,
  id,
  onProgress,
  scroller,
  trailing,
  className,
}: {
  children: ReactNode;
  id?: string;
  onProgress?: (progress: number) => void;
  /** The scrolling element; the window when omitted. */
  scroller?: RefObject<HTMLElement | null>;
  /** A control at the trailing end of the row (an account control, an add button). */
  trailing?: ReactNode;
  className?: string;
}) {
  const row = useRef<HTMLDivElement>(null);
  useLargeTitleProgress(row, onProgress, scroller);
  return (
    <div
      ref={row}
      data-ui="large-title"
      className={cn('flex min-h-large-title items-end gap-3 px-4 pb-1', className)}
    >
      <h1
        id={id}
        tabIndex={-1}
        className={cn(
          'min-w-0 flex-1 break-words text-pax-primary outline-none opacity-[calc(1-var(--large-title-progress,0))]',
          TYPE.largeTitle
        )}
      >
        {children}
      </h1>
      {trailing && <div className="flex shrink-0 items-center self-center">{trailing}</div>}
    </div>
  );
}

/** Bar title that fades in as the large title collapses (17 semibold, centred). */
export function CollapsedTitle({ children, progress, className }: { children: ReactNode; progress: number; className?: string }) {
  return (
    <span
      aria-hidden="true"
      data-ui="collapsed-title"
      className={cn('block truncate text-center text-pax-primary transition-opacity motion-reduce:transition-none duration-fast', TYPE.title, className)}
      style={{ opacity: progress >= 1 ? 1 : 0 }}
    >
      {children}
    </span>
  );
}
