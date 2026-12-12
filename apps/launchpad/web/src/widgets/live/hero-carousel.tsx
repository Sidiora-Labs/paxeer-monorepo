'use client';
import { surfaceSpacing } from '@/app/presentation-tokens';
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import Link from 'next/link';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { cn } from '@/lib/utils';
import { IconButton, Skeleton } from '@/ui/primitives';
import { StreamPlayer } from './stream-player';
import type { LiveDirectoryEntry } from './use-live-directory';
import { HeroMetaPanel } from './hero-meta-panel';
import { StreamTileMedia, coinLabel, streamHref } from './stream-card';

export const heroAutoAdvanceMs = 15_000;
const swipeThresholdPx = 40;

/**
 * Stage around the hero. From md it runs to the page's edges (the page padding is
 * pulled back in) and clips there, so the dimmed neighbour cards peek in at the
 * edges and the arrows sit in the gutters beside the card.
 */
const heroStageClass = 'relative -mx-4 overflow-x-clip px-4 md:-mx-6 md:px-22';
/** One card for player and panel: stacked below lg; from lg 70/30 side by side and 420 px high, its width capped near 1090 px. */
const heroFrameClass = 'relative mx-auto grid w-full max-w-272 grid-cols-1 overflow-hidden rounded-lg bg-surface-1 lg:h-105 lg:grid-cols-[minmax(0,7fr)_minmax(0,3fr)] lg:grid-rows-[minmax(0,1fr)]';
/** The card's hairline edge, drawn above the player and the panel so the player does not cover it. */
export const heroEdgeClass = 'pointer-events-none absolute inset-0 rounded-lg shadow-[inset_0_0_0_var(--sl-edge-width)_var(--sl-surface-3)]';
/** A dimmed still of the previous or next card, one card width beside the frame; the stage clips it at the page edge. */
const heroPeekClass = 'pointer-events-none absolute inset-y-0 hidden w-full overflow-hidden rounded-lg bg-surface-1 opacity-40 md:block';
/** Round 40 px arrow buttons outside the card, vertically centred on it (the size outranks the control's 36 px). */
const heroArrowClass = 'absolute top-1/2 hidden size-10! -translate-y-1/2 md:inline-flex';

export function HeroEdge() {
  return <span aria-hidden="true" data-live-hero-edge="" className={heroEdgeClass} />;
}

/** Wrap-around step through `length` slides. */
export function stepIndex(current: number, delta: number, length: number): number {
  if (length <= 0) return 0;
  return (((current + delta) % length) + length) % length;
}

/** Index of the slide the viewer was on, kept across directory refreshes by stream id; first slide when it left the set. */
export function activeSlideIndex(entries: readonly Pick<LiveDirectoryEntry, 'stream'>[], activeId: string | null): number {
  if (activeId === null) return 0;
  const index = entries.findIndex(entry => entry.stream.id === activeId);
  return index < 0 ? 0 : index;
}

/** Carousel keys: the arrow keys step one slide, Home and End jump to the ends; anything else is left alone. */
export function carouselKeyStep(key: string): 1 | -1 | 'first' | 'last' | null {
  if (key === 'ArrowRight') return 1;
  if (key === 'ArrowLeft') return -1;
  if (key === 'Home') return 'first';
  if (key === 'End') return 'last';
  return null;
}

/** Auto-advance only runs before any interaction, with more than one slide, without reduced motion and while the pointer is away. */
export function shouldAutoAdvance(input: { slides: number; interacted: boolean; reducedMotion: boolean; hovered: boolean }): boolean {
  return input.slides > 1 && !input.interacted && !input.reducedMotion && !input.hovered;
}

function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(true);
  useEffect(() => {
    const query = window.matchMedia('(prefers-reduced-motion: reduce)');
    setReduced(query.matches);
    const listener = (event: MediaQueryListEvent) => setReduced(event.matches);
    query.addEventListener('change', listener);
    return () => query.removeEventListener('change', listener);
  }, []);
  return reduced;
}

export interface HeroCarouselProps {
  entries: readonly LiveDirectoryEntry[];
  creatorLabel(wallet: string): string;
  className?: string;
}

/**
 * Featured streams. Exactly one StreamPlayer is mounted, for the active slide;
 * the neighbour peeks are dimmed stills. Auto-advance stops for good after the
 * first pointer or keyboard interaction (which includes unmuting) and never runs
 * with reduced motion. Outside the player, the arrow keys step the slides and
 * Home and End jump to the ends; on the page dots the focus follows the slide.
 */
export function HeroCarousel({ entries, creatorLabel, className }: HeroCarouselProps) {
  const [activeId, setActiveId] = useState<string | null>(null);
  const [interacted, setInteracted] = useState(false);
  const [hovered, setHovered] = useState(false);
  const reducedMotion = usePrefersReducedMotion();
  const swipeStart = useRef<number | null>(null);
  const dotRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const focusDot = useRef<number | null>(null);

  const count = entries.length;
  const index = activeSlideIndex(entries, activeId);
  const active = entries[index];
  const next = count > 1 ? entries[stepIndex(index, 1, count)] : undefined;
  const previous = count > 1 ? entries[stepIndex(index, -1, count)] : undefined;
  const autoAdvance = shouldAutoAdvance({ slides: count, interacted, reducedMotion, hovered });

  const goTo = (target: number) => {
    const entry = entries[stepIndex(target, 0, count)];
    if (entry) setActiveId(entry.stream.id);
  };
  const step = (delta: number) => goTo(index + delta);

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (count < 2 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const target = event.target as HTMLElement;
    // The player and any field keep their own keys.
    if (target.closest('[data-player-state], input, textarea, select, [contenteditable="true"]')) return;
    const move = carouselKeyStep(event.key);
    if (move === null) return;
    event.preventDefault();
    const destination = move === 'first' ? 0 : move === 'last' ? count - 1 : stepIndex(index, move, count);
    if (target.closest('[data-live-hero-dots]')) focusDot.current = destination;
    goTo(destination);
  };

  useEffect(() => {
    if (focusDot.current === null) return;
    dotRefs.current[focusDot.current]?.focus();
    focusDot.current = null;
  }, [index]);

  useEffect(() => {
    if (!autoAdvance || !active) return;
    const timer = setTimeout(() => {
      if (document.visibilityState !== 'visible') return;
      const following = entries[stepIndex(index, 1, entries.length)];
      if (following) setActiveId(following.stream.id);
    }, heroAutoAdvanceMs);
    return () => clearTimeout(timer);
  }, [autoAdvance, active, entries, index]);

  if (!active) return null;

  return (
    <section
      data-live-hero
      aria-roledescription="carousel"
      aria-label="Featured live streams"
      className={cn('flex flex-col gap-2', className)}
      onPointerDownCapture={() => setInteracted(true)}
      onKeyDownCapture={() => setInteracted(true)}
      onKeyDown={onKeyDown}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      <div className={heroStageClass}>
        <div className="relative mx-auto w-full max-w-272">
          {previous ? (
            <div aria-hidden="true" data-live-hero-peek="previous" className={cn(heroPeekClass, 'right-[calc(100%+var(--sl-space-4))]')}>
              <StreamTileMedia entry={previous} className="aspect-auto h-full rounded-none lg:w-7/10" />
            </div>
          ) : null}
          {next ? (
            <div aria-hidden="true" data-live-hero-peek="next" className={cn(heroPeekClass, 'left-[calc(100%+var(--sl-space-4))]')}>
              <StreamTileMedia entry={next} className="aspect-auto h-full rounded-none lg:w-7/10" />
            </div>
          ) : null}

          <div
            data-live-hero-frame
            role="group"
            aria-roledescription="slide"
            aria-label={`${index + 1} of ${count}: ${active.stream.title}`}
            className={heroFrameClass}
            onPointerDown={event => { swipeStart.current = event.pointerType === 'touch' ? event.clientX : null; }}
            onPointerUp={event => {
              const start = swipeStart.current;
              swipeStart.current = null;
              if (start === null) return;
              const dx = event.clientX - start;
              if (Math.abs(dx) >= swipeThresholdPx) step(dx < 0 ? 1 : -1);
            }}
          >
            <div className="min-w-0 lg:h-full">
              <StreamPlayer key={active.stream.id} stream={active.stream} poster={active.thumbnailUrl} muted autoplay className="rounded-none lg:aspect-auto lg:h-full">
                <Link prefetch={false} href={streamHref(active)} className="text-sm font-bold text-accent hover:underline">Go to {coinLabel(active)}</Link>
              </StreamPlayer>
            </div>
            <HeroMetaPanel entry={active} creatorLabel={creatorLabel(active.creatorWallet)} />
            <HeroEdge />
          </div>

          {count > 1 ? (
            <>
              <IconButton
                label="Previous stream"
                icon={<ChevronLeft />}
                variant="round"
                size="md"
                onClick={() => step(-1)}
                className={cn(heroArrowClass, 'right-[calc(100%+var(--sl-space-3))]')}
              />
              <IconButton
                label="Next stream"
                icon={<ChevronRight />}
                variant="round"
                size="md"
                onClick={() => step(1)}
                className={cn(heroArrowClass, 'left-[calc(100%+var(--sl-space-3))]')}
              />
            </>
          ) : null}
        </div>
      </div>

      {count > 1 ? (
        <div data-live-hero-dots="" className="flex items-center justify-center" aria-label="Choose a featured stream" role="group">
          {entries.map((entry, slide) => (
            <button
              key={entry.stream.id}
              ref={element => { dotRefs.current[slide] = element; }}
              type="button"
              aria-label={`Show stream ${slide + 1} of ${count}: ${entry.stream.title}`}
              aria-current={slide === index ? 'true' : undefined}
              onClick={() => goTo(slide)}
              // The dots tile the row 12 px apart edge to edge at every width: on phones each tile is 44 px
              // tall and as wide as its dot plus the gap, so neighbouring touch areas meet and never overlap.
              data-keeps-size
              className="flex h-6 items-center justify-center rounded-xs px-1.5 max-[834px]:h-11"
            >
              <span
                aria-hidden="true"
                className={cn(
                  'block rounded-pill transition-all duration-base motion-reduce:transition-none',
                  slide === index ? 'h-2 w-6 bg-text' : 'size-1.5 bg-text-muted',
                )}
              />
            </button>
          ))}
        </div>
      ) : null}
    </section>
  );
}

export function HeroCarouselSkeleton() {
  return (
    <div aria-hidden="true" className={heroStageClass}>
      <div className={heroFrameClass}>
        <Skeleton variant="block" className="aspect-video h-auto w-full rounded-none lg:aspect-auto lg:h-full" />
        <div className="hidden flex-col justify-center gap-4 p-5 lg:flex">
          <Skeleton variant="pill" />
          <Skeleton variant="text" width="var(--sl-skeleton-width-long)" />
          <Skeleton variant="block" height={surfaceSpacing(12)} />
          <Skeleton variant="block" height={surfaceSpacing(18)} />
        </div>
      </div>
    </div>
  );
}

export interface HeroFramePlaceholderProps {
  /** The message shown inside the player area (unavailable or nobody live). */
  children: ReactNode;
  className?: string;
}

/**
 * The hero frame with no stream in it: the player area carries the page's
 * unavailable or empty message, and the meta column keeps its shape with
 * static (non-shimmering) blocks. Nothing here stands in for a stream.
 */
export function HeroFramePlaceholder({ children, className }: HeroFramePlaceholderProps) {
  return (
    <section data-live-hero aria-label="Featured live streams" className={cn(heroStageClass, className)}>
      <div data-live-hero-frame className={heroFrameClass}>
        <div className="grid min-h-56 min-w-0 w-full grid-cols-1 bg-surface-2 lg:h-full">
          <span aria-hidden="true" className="col-start-1 row-start-1 aspect-video lg:aspect-auto" />
          <div className="col-start-1 row-start-1 flex min-w-0 items-center justify-center p-4">
            {children}
          </div>
        </div>
        <div aria-hidden="true" className="hidden flex-col justify-center gap-4 p-5 lg:flex">
          <span className="flex gap-2">
            <span className="h-5 w-10 rounded-direction bg-surface-3" />
            <span className="h-6 w-20 rounded-sm bg-surface-3" />
          </span>
          <span className="h-6 w-4/5 rounded-xs bg-surface-3" />
          <span className="flex items-center gap-3">
            <span className="size-avatar-lg shrink-0 rounded-pill bg-surface-3" />
            <span className="flex flex-1 flex-col gap-2">
              <span className="h-3 w-3/5 rounded-xs bg-surface-3" />
              <span className="h-3 w-2/5 rounded-xs bg-surface-3" />
            </span>
          </span>
          <span className="h-20 w-full rounded-md bg-surface-3" />
        </div>
        <HeroEdge />
      </div>
    </section>
  );
}
