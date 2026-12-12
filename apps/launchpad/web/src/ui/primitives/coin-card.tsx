'use client';

import { displayCoinText } from '@/utils/coin-text';
import type { MouseEvent, ReactNode } from 'react';
import Link from 'next/link';
import { Star } from 'lucide-react';
import { cn } from '@/lib/utils';
import { formatCompactUsd } from '@/utils/format';
import { Avatar } from './avatar';
import { AgeChip, PercentPill, RankBadge, StageBadge, stageLabel, type Stage } from './badges';
import { Sparkline } from './data';
import { ProgressLine } from './forms';

/** The explore table, search and home lists show a change with one decimal; a card matches them. */
const LIST_CHANGE_DECIMALS = 1;

export interface CoinCardStat {
  label: string;
  value: ReactNode | null | undefined;
}

export interface CoinCardProps {
  image: string | null;
  tokenAddress?: string | null;
  name: string;
  symbol: string;
  /** Raw market cap in the quote asset scale; null when stats are unavailable. */
  mcapRaw: string | bigint | null;
  mcapDecimals?: number;
  /** 24h change in percent; null when unavailable. */
  percentChange: number | null;
  /** Creation time, ISO string or unix seconds; null when unknown. */
  createdAt: string | number | null;
  href: string;
  starred?: boolean;
  onToggleStar?: (next: boolean) => void;
  stage?: Stage | null;
  footerStats?: CoinCardStat[];
  sparkline?: number[] | null;
  rank?: number;
  creator?: string;
  description?: string;
  progress?: number | null;
  variant?: 'grid' | 'screener';
  /** Surface the card sits on; the card takes the next step. */
  surface?: 'canvas' | 'surface-1';
  loading?: boolean;
  /**
   * How the card draws a figure it does not have: the age after the ticker (no creation time) and the change at the
   * end of the market cap row (no change figure). `placeholder` draws a dash; `omit` leaves the element out of the
   * markup. A figure that exists is drawn the same either way; the market cap value keeps its own dash.
   */
  emptyFigures?: 'placeholder' | 'omit';
  className?: string;
}

export function CoinCard({
  image,
  tokenAddress,
  name: rawName,
  symbol: rawSymbol,
  mcapRaw,
  mcapDecimals = 6,
  percentChange,
  createdAt,
  href,
  starred = false,
  onToggleStar,
  stage = null,
  footerStats,
  sparkline = null,
  rank,
  creator,
  description,
  progress,
  variant = 'grid',
  surface = 'canvas',
  loading = false,
  emptyFigures = 'placeholder',
  className,
}: CoinCardProps) {
  const name = displayCoinText(rawName, tokenAddress);
  const symbol = displayCoinText(rawSymbol, tokenAddress);
  const cardBg = surface === 'canvas' ? 'bg-surface-1' : 'bg-surface-2';
  const mcap =
    mcapRaw === null
      ? null
      : formatCompactUsd(mcapRaw, { raw: true, decimals: mcapDecimals, compact: true });
  const parentSurface = surface === 'canvas' ? 1 : 2;
  const omitEmpty = emptyFigures === 'omit';
  const showAge = !(omitEmpty && (createdAt === null || createdAt === undefined || createdAt === ''));
  const showChange = !(omitEmpty && (percentChange === null || percentChange === undefined || !Number.isFinite(percentChange)));

  function onStar(event: MouseEvent<HTMLButtonElement>) {
    event.preventDefault();
    event.stopPropagation();
    onToggleStar?.(!starred);
  }

  if (loading) {
    return (
      <div
        aria-busy="true"
        className={cn(
          'rounded-md p-4',
          cardBg,
          variant === 'screener' ? 'min-h-screener-card' : 'min-w-0',
          className
        )}
      >
        <span className="sr-only">Loading coin</span>
        <div aria-hidden="true" className="flex items-center gap-3">
          <span
            className={cn(
              'sl-skeleton rounded-coin',
              variant === 'screener' ? 'size-avatar-lg' : 'size-avatar-xl'
            )}
          />
          <div className="flex flex-1 flex-col gap-2">
            <span className="sl-skeleton h-3 w-2/3" />
            <span className="sl-skeleton h-3 w-1/3" />
          </div>
        </div>
      </div>
    );
  }

  const star = onToggleStar ? (
    <button
      type="button"
      onClick={onStar}
      aria-pressed={starred}
      aria-label={starred ? `Remove ${name} from watchlist` : `Add ${name} to watchlist`}
      data-keeps-size
      className={cn(
        'sl-hit-area relative z-10 inline-flex size-control-height-sm shrink-0 items-center justify-center rounded-sm transition-colors duration-fast hover:bg-surface-hover',
        starred ? 'text-accent' : 'text-text-faint hover:text-text'
      )}
    >
      <Star aria-hidden="true" className={cn('size-icon-sm', starred && 'fill-current')} />
    </button>
  ) : null;

  const avatar = (
    <Avatar
      src={image}
      name={name}
      size={variant === 'screener' ? 'lg' : 'xl'}
      shape="square"
      decorative
      badge={stage ? <StageBadge stage={stage} decorative surface={parentSurface} /> : undefined}
    />
  );

  const hiddenSummary = (
    <span className="sr-only">
      {stage ? `, ${stageLabel(stage)}` : ''}
      {mcap ? `, market cap ${mcap}` : ', no market cap yet'}
    </span>
  );

  if (variant === 'screener') {
    return (
      <article
        className={cn(
          'group relative flex min-h-screener-card flex-wrap items-center py-3 gap-3 rounded-md px-3 transition-colors duration-fast hover:bg-surface-hover',
          cardBg,
          className
        )}
      >
        {rank !== undefined ? <RankBadge rank={rank} /> : null}
        {avatar}
        <div className="min-w-0 flex-1">
          <Link prefetch={false}
            href={href}
            className="block text-md font-semibold text-text after:absolute after:inset-0 after:rounded-md after:content-['']"
          >
            <span className="block truncate" title={name}>
              {name}
            </span>
            {hiddenSummary}
          </Link>
          <div className="flex items-center gap-2 text-xs text-text-faint">
            <span className="truncate font-medium" title={symbol}>
              ${symbol}
            </span>
            {showAge ? <AgeChip iso={createdAt} className="shrink-0 whitespace-nowrap" /> : null}
          </div>
          {footerStats && footerStats.length > 0 ? (
            <dl className="mt-1 flex flex-wrap gap-x-3 text-xs">
              {footerStats.map((stat) => (
                <div key={stat.label} className="flex items-center gap-1">
                  <dt className="text-text-muted">{stat.label}</dt>
                  <dd
                    data-numeric
                    className={cn(
                      'tabular-nums',
                      stat.value === null || stat.value === undefined
                        ? 'text-text-faint'
                        : 'text-text'
                    )}
                  >
                    {stat.value ?? '—'}
                  </dd>
                </div>
              ))}
            </dl>
          ) : null}
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1">
          <span
            data-numeric
            className={cn(
              'text-num-sm font-bold tabular-nums',
              mcap ? 'text-text' : 'text-text-faint'
            )}
          >
            {mcap ? `${mcap} MC` : '—'}
          </span>
          {showChange ? <PercentPill value={percentChange} variant="text" decimals={LIST_CHANGE_DECIMALS} /> : null}
        </div>
        {star}
      </article>
    );
  }

  return (
    <article
      className={cn(
        'group relative flex min-w-0 max-w-full flex-col gap-3 rounded-md p-4 transition-colors duration-fast hover:bg-surface-hover',
        cardBg,
        className
      )}
    >
      <div className="flex items-start gap-3">
        {avatar}
        <div className="min-w-0 flex-1">
          <Link prefetch={false}
            href={href}
            className="block text-md font-semibold text-text after:absolute after:inset-0 after:rounded-md after:content-['']"
            title={name}
          >
            <span className="block truncate">{name}</span>
            {hiddenSummary}
          </Link>
          <div className="flex items-center gap-2 text-xs text-text-faint">
            <span className="truncate font-medium" title={symbol}>
              ${symbol}
            </span>
            {showAge ? <AgeChip iso={createdAt} className="shrink-0 whitespace-nowrap" /> : null}
          </div>
        </div>
        {rank !== undefined ? <RankBadge rank={rank} /> : null}
        {star}
      </div>
      {creator ? <p className="truncate text-xs text-text-muted" title={creator}>{creator}</p> : null}
      {description ? <p className="line-clamp-2 text-sm text-text-muted">{description}</p> : null}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col">
          <span className="text-xs text-text-muted">Market cap</span>
          <span
            data-numeric
            className={cn(
              'text-num-md font-bold tabular-nums',
              mcap ? 'text-text' : 'text-text-faint'
            )}
          >
            {mcap ? mcap : '—'}
          </span>
        </div>
        <div className="flex items-center gap-2">
          {sparkline && sparkline.length > 1 ? (
            <Sparkline
              data={sparkline}
              className="w-[var(--sl-chart-mini-width)] h-[var(--sl-chart-mini-height)]"
              decorative
            />
          ) : null}
          {showChange ? <PercentPill value={percentChange} arrow decimals={LIST_CHANGE_DECIMALS} /> : null}
        </div>
      </div>
      {progress !== undefined ? <ProgressLine label="Curve progress" value={progress} /> : null}
      {footerStats && footerStats.length > 0 ? (
        <dl className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,var(--sl-card-stat-min-width)),1fr))] gap-2">
          {footerStats.map((stat) => (
            <div key={stat.label} className="min-w-0">
              <dt className="truncate text-xs text-text-muted">{stat.label}</dt>
              <dd
                data-numeric
                className={cn(
                  'text-num-sm tabular-nums',
                  stat.value === null || stat.value === undefined ? 'text-text-faint' : 'text-text'
                )}
              >
                {stat.value ?? '—'}
              </dd>
            </div>
          ))}
        </dl>
      ) : null}
    </article>
  );
}
