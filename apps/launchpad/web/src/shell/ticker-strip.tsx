'use client';
import { launchpadMedia } from '@/app/presentation-tokens';

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
} from 'react';
import Link from 'next/link';
import { PanelLeft, Pause, Play } from 'lucide-react';
import { accountSession, subscribeAccount } from '@/widgets/profile/account-transport';
import { openAuthModal } from './auth-modal-store';
import { Avatar, Skeleton, UnavailableState } from '@/ui/primitives';
import { cn } from '@/lib/utils';
import {
  isTickerMode,
  tickerModes,
  useEarnersTicker,
  useFollowingTicker,
  useHoldingsTicker,
  useRecentTicker,
  useWatchlistTicker,
  type ChipTone,
  type TickerChip,
  type TickerFeed,
  type TickerMode,
  type TickerModeConfig,
} from './use-ticker';

const MODE_KEY = 'sidiora-ticker-mode';
const modeListeners = new Set<() => void>();

function readMode(): TickerMode | null {
  try {
    const value = localStorage.getItem(MODE_KEY);
    return isTickerMode(value) ? value : null;
  } catch {
    return null;
  }
}
function writeMode(mode: TickerMode) {
  try {
    localStorage.setItem(MODE_KEY, mode);
  } catch {}
  for (const listener of modeListeners) listener();
}
function subscribeMode(listener: () => void) {
  modeListeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key === MODE_KEY) listener();
  };
  window.addEventListener('storage', onStorage);
  return () => {
    modeListeners.delete(listener);
    window.removeEventListener('storage', onStorage);
  };
}
const noChoice = (): TickerMode | null => null;

/** md (768) and up, where the strip is shown; below it the strip is hidden and its feed is not mounted. */
const WIDE = launchpadMedia.medium;
function subscribeWide(listener: () => void) {
  if (typeof window.matchMedia !== 'function') return () => {};
  const query = window.matchMedia(WIDE);
  query.addEventListener('change', listener);
  return () => query.removeEventListener('change', listener);
}
const readWide = () => typeof window.matchMedia !== 'function' || window.matchMedia(WIDE).matches;
const serverWide = () => false;
const noSession = () => null;

const toneClass: Record<ChipTone, string> = {
  up: 'text-percent-up',
  down: 'text-percent-down',
  flat: 'text-percent-flat',
  neutral: 'text-text-muted',
};

function ChipLink({ chip, hidden }: { chip: TickerChip; hidden: boolean }) {
  return (
    <Link
      prefetch={false}
      href={chip.href}
      tabIndex={hidden ? -1 : undefined}
      className="group flex min-h-6 shrink-0 items-center gap-1.5 rounded-direction"
    >
      <Avatar src={chip.image} name={chip.label} size="xs" shape={chip.avatarShape} decorative />
      <span className="max-w-48 truncate text-sm text-text group-hover:underline" title={chip.label}>
        {chip.label}
      </span>
      {chip.value ? (
        <span
          data-numeric
          className={cn('whitespace-nowrap text-num-sm font-semibold tabular-nums', toneClass[chip.tone])}
        >
          {chip.value}
        </span>
      ) : null}
    </Link>
  );
}

/**
 * How many copies of the chip list the strip shows. The list is shown once
 * when it fits (or holds a single entry): no animation, no repeated chips. Only
 * a list wider than the strip scrolls, and a seamless loop then needs exactly one
 * trailing copy (the keyframes translate by -50%), so no chip ever appears more
 * than twice and never to pad out empty width.
 */
export function marqueeCopies(chipCount: number, available: number, listWidth: number): 1 | 2 {
  if (chipCount <= 1) return 1;
  if (!(available > 0) || !(listWidth > 0)) return 1;
  return listWidth > available ? 2 : 1;
}

function Marquee({ chips, mode }: { chips: TickerChip[]; mode: TickerModeConfig }) {
  const container = useRef<HTMLDivElement | null>(null);
  const firstSet = useRef<HTMLUListElement | null>(null);
  const [paused, setPaused] = useState(false);
  const [copies, setCopies] = useState<1 | 2>(1);

  useEffect(() => {
    const outer = container.current;
    const set = firstSet.current;
    if (!outer || !set || typeof ResizeObserver === 'undefined') return;
    const measure = () =>
      setCopies(marqueeCopies(chips.length, outer.clientWidth, set.scrollWidth));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(outer);
    observer.observe(set);
    return () => observer.disconnect();
  }, [chips]);

  const scrolling = copies === 2;

  return (
    <div className="flex min-w-0 flex-1 items-center gap-1 self-stretch">
      {chips.length > 1 ? (
        <button
          type="button"
          hidden={!scrolling}
          aria-label={paused ? 'Resume ticker' : 'Pause ticker'}
          aria-pressed={paused}
          onClick={() => setPaused((value) => !value)}
          className="flex size-6 shrink-0 items-center justify-center rounded-direction text-text-muted hover:bg-surface-hover hover:text-text"
        >
          {paused ? (
            <Play aria-hidden="true" className="size-icon-md" />
          ) : (
            <Pause aria-hidden="true" className="size-icon-md" />
          )}
        </button>
      ) : null}
      <div
        ref={container}
        data-ticker-entries=""
        className={cn(
          // The right end fades the last entry out (shell.css).
          'sl-ticker-fade scrollbar-none relative flex min-w-0 flex-1 items-center self-stretch motion-reduce:overflow-x-auto',
          paused ? 'scrollbar-none overflow-x-auto' : 'overflow-hidden'
        )}
      >
        <p className="sr-only">
          {mode.label}, {chips.length} {chips.length === 1 ? 'entry' : 'entries'}.
        </p>
        <div
          data-ticker-scrolling={scrolling ? '' : undefined}
          className={cn('flex h-full w-max shrink-0 items-center', scrolling && !paused && 'sl-marquee')}
          aria-live="off"
        >
          {Array.from({ length: chips.length > 1 ? 2 : 1 }).map((_, index) => (
            <ul
              key={index}
              ref={index === 0 ? firstSet : undefined}
              hidden={index > 0 && (paused || !scrolling)}
              aria-hidden={index > 0 || undefined}
              className="flex shrink-0 items-center gap-6 pr-6"
            >
              {chips.map((chip) => (
                <li key={chip.key} className="shrink-0">
                  <ChipLink chip={chip} hidden={index > 0} />
                </li>
              ))}
            </ul>
          ))}
        </div>
      </div>
    </div>
  );
}

const feedClass = 'relative flex min-w-0 flex-1 items-center self-stretch';

function FeedView({ feed, mode }: { feed: TickerFeed; mode: TickerModeConfig }) {
  return (
    <div className={feedClass} data-ticker-state={feed.state}>
      <FeedContent feed={feed} mode={mode} />
    </div>
  );
}

function FeedContent({ feed, mode }: { feed: TickerFeed; mode: TickerModeConfig }) {
  switch (feed.state) {
    case 'loading':
      return (
        <div aria-busy="true" data-ticker-loading="" className="flex h-full items-center gap-2">
          <span className="sr-only">Loading {mode.label.toLowerCase()}</span>
          <Skeleton variant="pill" width="var(--sl-space-12)" height="var(--sl-space-4)" />
          <Skeleton variant="pill" width="var(--sl-space-8)" height="var(--sl-space-4)" />
        </div>
      );
    case 'unsupported':
      return (
        <UnavailableState
          variant="inline"
          title={mode.label}
          operation={feed.operation}
          status={feed.status} notServed={feed.notServed} error={feed.error}
          className="truncate text-xs"
        />
      );
    case 'error':
      // Transient failures were already retried quietly (core/transient-retry);
      // what is left reads as a status line like the empty state, never an alert.
      return (
        <p role="status" className="truncate text-xs text-text-faint">
          Couldn't load {mode.label.toLowerCase()}.{' '}
          <button
            type="button"
            onClick={feed.retry}
            className="rounded-xs font-bold text-text-muted transition-colors duration-fast hover:text-text focus-visible:bg-surface-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus focus-visible:underline"
          >
            Retry
          </button>
        </p>
      );
    case 'signed-out':
      return (
        <button
          type="button"
          onClick={() => openAuthModal('ticker-holdings')}
          className="flex min-h-6 items-center rounded-pill px-3 text-xs font-medium text-text-muted transition-colors duration-fast hover:bg-surface-hover hover:text-text"
        >
          {feed.prompt}
        </button>
      );
    case 'ready':
      if (feed.chips.length === 0) {
        if (feed.emptyText === null) return null;
        return (
          <p
            data-ticker-empty=""
            className="flex min-w-0 items-center text-sm text-text-muted"
          >
            <span className="min-w-0 truncate">
              <span className="sm:hidden">{feed.emptyShort ?? feed.emptyText}</span>
              <span className="hidden sm:inline">{feed.emptyText}</span>
            </span>
          </p>
        );
      }
      return <Marquee chips={feed.chips} mode={mode} />;
  }
}

function WatchlistFeed({ mode }: { mode: TickerModeConfig }) {
  return <FeedView feed={useWatchlistTicker()} mode={mode} />;
}
function HoldingsFeed({ mode }: { mode: TickerModeConfig }) {
  return <FeedView feed={useHoldingsTicker()} mode={mode} />;
}
function RecentFeed({ mode }: { mode: TickerModeConfig }) {
  return <FeedView feed={useRecentTicker()} mode={mode} />;
}
function EarnersFeed({ mode }: { mode: TickerModeConfig }) {
  return <FeedView feed={useEarnersTicker()} mode={mode} />;
}
function FollowingFeed({ mode }: { mode: TickerModeConfig }) {
  return <FeedView feed={useFollowingTicker()} mode={mode} />;
}

const feeds: Record<TickerMode, (props: { mode: TickerModeConfig }) => React.JSX.Element> = {
  watchlist: WatchlistFeed,
  holdings: HoldingsFeed,
  recent: RecentFeed,
  earners: EarnersFeed,
  following: FollowingFeed,
};

export default function TickerStrip() {
  const choice = useSyncExternalStore(subscribeMode, readMode, noChoice);
  const session = useSyncExternalStore(subscribeAccount, accountSession, noSession);
  const active: TickerMode = choice ?? (session ? 'watchlist' : 'earners');
  const mode = tickerModes.find((entry) => entry.id === active) ?? tickerModes[0];
  const Feed = feeds[mode.id];
  const wide = useSyncExternalStore(subscribeWide, readWide, serverWide);
  const buttons = useRef<Array<HTMLButtonElement | null>>([]);

  const select = useCallback((next: TickerMode) => writeMode(next), []);

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const step =
      event.key === 'ArrowRight' || event.key === 'ArrowDown'
        ? 1
        : event.key === 'ArrowLeft' || event.key === 'ArrowUp'
          ? -1
          : 0;
    if (step === 0) return;
    event.preventDefault();
    const next = (index + step + tickerModes.length) % tickerModes.length;
    select(tickerModes[next].id);
    buttons.current[next]?.focus();
  };

  const openLabel = `Open ${mode.label.toLowerCase()}`;

  return (
    // One band with a hairline edge (shell.css) under the top bar: panel link, modes, then the entries. Phones start
    // content directly under the top bar, so the band is shown from md up.
    <section
      aria-label="Market ticker"
      className="sl-ticker-band mx-3 mt-2 hidden min-h-control-height-md flex-nowrap items-center gap-2 rounded-sm bg-surface-1 px-2 sm:mx-4 md:flex min-[835px]:h-control-height-md"
    >
      <Link
        prefetch={false}
        href={mode.href}
        aria-label={openLabel}
        title={openLabel}
        className="flex size-6 shrink-0 items-center justify-center rounded-direction text-text-muted transition-colors duration-fast hover:bg-surface-hover hover:text-text"
      >
        <PanelLeft aria-hidden="true" className="size-icon-md" />
      </Link>
      <span aria-hidden="true" data-ticker-divider="" className="h-4 w-px shrink-0 bg-surface-3" />
      <div role="radiogroup" aria-label="Ticker mode" className="flex shrink-0 items-center gap-2">
        {tickerModes.map((entry, index) => {
          const Icon = entry.icon;
          const selected = entry.id === mode.id;
          // Icon only: the chosen mode is named by its accessible name and by the line that follows.
          return (
            <button
              key={entry.id}
              ref={(element) => {
                buttons.current[index] = element;
              }}
              type="button"
              role="radio"
              aria-checked={selected}
              aria-label={entry.label}
              title={entry.label}
              tabIndex={selected ? 0 : -1}
              onClick={() => select(entry.id)}
              onKeyDown={(event) => onKeyDown(event, index)}
              className={cn(
                'flex size-6 shrink-0 items-center justify-center rounded-direction transition-colors duration-fast',
                // The chosen mode: a square two steps lighter than the band with a hairline edge (shell.css); the others are bare muted icons.
                selected ? 'sl-ticker-mode-chosen bg-surface-3 text-text' : 'text-text-muted hover:bg-surface-hover hover:text-text'
              )}
            >
              <Icon aria-hidden="true" className="size-icon-md shrink-0" />
            </button>
          );
        })}
      </div>
      <span aria-hidden="true" data-ticker-divider="" className="h-4 w-px shrink-0 bg-surface-3" />
      {wide ? <Feed mode={mode} /> : <div className={feedClass} />}
    </section>
  );
}
