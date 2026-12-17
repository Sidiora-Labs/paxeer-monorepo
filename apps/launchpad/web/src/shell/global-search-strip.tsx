'use client';
import { useEffect, useRef, type ReactNode, type RefObject } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Avatar, IconButton, MoneyValue, PercentPill } from '@/ui/primitives';
import { displayCoinText } from '@/utils/coin-text';
import { formatCompactUsd, shortAddress } from '@/utils/format';
import { useTopTraders, type HotCoin, type TopTraders } from './use-global-search';

export type DiscoverMode = 'coins' | 'traders';

/** Two chips that choose what the card strip shows, with chevrons that page the strip. */
export function DiscoverChips({
  mode,
  coinsLabel,
  onMode,
  onPage,
}: {
  mode: DiscoverMode;
  coinsLabel: string;
  onMode: (mode: DiscoverMode) => void;
  onPage: (direction: -1 | 1) => void;
}) {
  const chips: Array<{ value: DiscoverMode; label: string }> = [
    { value: 'coins', label: coinsLabel },
    { value: 'traders', label: 'Top traders' },
  ];
  return (
    <div data-slot="discover-chips" className="flex items-center gap-2">
      <div role="group" aria-label="Show" className="flex min-w-0 flex-1 items-center gap-2">
        {chips.map((chip) => (
          <button
            key={chip.value}
            type="button"
            aria-pressed={mode === chip.value}
            onClick={() => onMode(chip.value)}
            className={cn(
              'inline-flex h-control-height-sm shrink-0 items-center rounded-xs px-3 text-sm font-medium transition-colors duration-fast',
              mode === chip.value
                ? 'bg-surface-active text-text'
                : 'bg-surface-3 text-text-muted hover:bg-surface-hover hover:text-text'
            )}
          >
            {chip.label}
          </button>
        ))}
      </div>
      <IconButton label="Scroll cards back" icon={<ChevronLeft />} size="sm" onClick={() => onPage(-1)} />
      <IconButton label="Scroll cards forward" icon={<ChevronRight />} size="sm" onClick={() => onPage(1)} />
    </div>
  );
}

const cardClass = (active: boolean) =>
  cn(
    'flex min-h-36 w-48 shrink-0 snap-start flex-col justify-between rounded-sm bg-surface-3 p-3 text-start transition-colors duration-fast',
    active ? 'bg-surface-active' : 'hover:bg-surface-hover'
  );

export function CoinCard({
  id,
  active,
  coin,
  onSelect,
}: {
  id: string;
  active: boolean;
  coin: HotCoin;
  onSelect: () => void;
}) {
  const name = displayCoinText(coin.name || '', coin.tokenAddress || coin.poolAddress);
  const symbol = displayCoinText(coin.symbol || '', coin.tokenAddress || coin.poolAddress);
  const title = name || symbol || shortAddress(coin.poolAddress);
  return (
    <button id={id} type="button" role="option" aria-selected={active} tabIndex={-1} onClick={onSelect} className={cardClass(active)}>
      <span className="flex min-w-0 items-center gap-2">
        <Avatar src={coin.logo ?? null} name={symbol || title} size="lg" shape="square" decorative />
        <span className="min-w-0">
          <span dir="auto" className="block break-words text-base font-semibold text-text" title={title}>{title}</span>
          {symbol ? <span dir="ltr" className="block break-words text-sm text-text-muted">${symbol}</span> : null}
        </span>
      </span>
      <span className="flex items-center gap-1 text-xs text-text-muted">
        <PercentPill value={coin.change24h ?? null} variant="text" size="md" decimals={2} className="font-semibold" />
        <span>24h</span>
      </span>
      <MoneyValue
        kind="market"
        raw={coin.marketCap && coin.marketCap !== '0' ? coin.marketCap : null}
        compact
        size="md"
        className="font-semibold tabular-nums"
      />
    </button>
  );
}

export interface TraderCardData {
  wallet: string;
  rank: number;
  label: string | null;
  avatarUrl: string | null;
  profitRaw: string | null;
}

export function TraderCard({
  id,
  active,
  trader,
  onSelect,
}: {
  id: string;
  active: boolean;
  trader: TraderCardData;
  onSelect: () => void;
}) {
  const title = trader.label || shortAddress(trader.wallet);
  return (
    <button id={id} type="button" role="option" aria-selected={active} tabIndex={-1} onClick={onSelect} className={cardClass(active)}>
      <span className="flex min-w-0 items-center gap-2">
        <Avatar src={trader.avatarUrl} name={trader.label || trader.wallet} size="lg" decorative />
        <span className="min-w-0">
          <span dir="auto" className="block break-words text-base font-semibold text-text" title={title}>{title}</span>
          <span dir="ltr" className="block break-words text-sm text-text-muted">#{trader.rank}</span>
        </span>
      </span>
      <span className="text-xs text-text-muted">Profit, 24h</span>
      <span
        className={cn(
          'text-base font-semibold tabular-nums',
          trader.profitRaw === null ? 'text-text-faint' : trader.profitRaw.startsWith('-') ? 'text-percent-down' : 'text-percent-up'
        )}
      >
        {trader.profitRaw === null ? '—' : formatCompactUsd(trader.profitRaw, { raw: true, signed: true })}
      </span>
    </button>
  );
}

/** The sideways card strip: scrolls by touch, by the chips' chevrons, and follows the active card. */
export function CardStrip({
  label,
  stripRef,
  busy,
  children,
}: {
  label: string;
  stripRef: RefObject<HTMLDivElement | null>;
  busy?: boolean;
  children: ReactNode;
}) {
  return (
    <div
      ref={stripRef}
      role="group"
      aria-label={label}
      aria-busy={busy || undefined}
      data-slot="card-strip"
      className="scrollbar-none -mx-4 flex snap-x gap-3 overflow-x-auto scroll-px-4 px-4"
    >
      {children}
    </div>
  );
}

export function CardSkeletons() {
  return (
    <>
      {[0, 1, 2, 3].map((index) => (
        <span key={index} aria-hidden="true" className="sl-skeleton min-h-36 w-48 shrink-0 rounded-sm" />
      ))}
    </>
  );
}

export function StripNote({ children }: { children: ReactNode }) {
  return (
    <p className="flex h-36 w-full items-center justify-center rounded-sm bg-surface-3 px-4 text-center text-sm text-text-muted">
      {children}
    </p>
  );
}

/** Reads the top traders while mounted (the read starts only once the chip is chosen) and hands them up. */
export function TopTradersSource({ onChange }: { onChange: (value: TopTraders) => void }) {
  const traders = useTopTraders(10);
  // The read hands back fresh objects on every render; only a changed list goes up.
  const signature = JSON.stringify(traders);
  const last = useRef<string | null>(null);
  useEffect(() => {
    if (last.current === signature) return;
    last.current = signature;
    onChange(JSON.parse(signature) as TopTraders);
  }, [signature, onChange]);
  return null;
}

/** Scrolls the strip by most of its visible width. */
export function pageStrip(strip: HTMLDivElement | null, direction: -1 | 1) {
  if (!strip) return;
  strip.scrollBy({ left: direction * Math.max(strip.clientWidth * 0.8, 1), behavior: 'smooth' });
}
