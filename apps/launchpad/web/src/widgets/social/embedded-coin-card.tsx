'use client';
import { displayCoinText } from '@/utils/coin-text';
import { surfaceSpacing } from '@/app/presentation-tokens';
import Link from 'next/link';
import { Hexagon, ShieldCheck } from 'lucide-react';
import { cn } from '@/lib/utils';
import { technicalDetail } from '@/core/user-facing-error';
import { usePoolSnapshot } from '@/core/market/use-pool-snapshot';
import type { Unsupported } from '@/core/market/unsupported';
import { Avatar, Skeleton, Tooltip } from '@/ui/primitives';
import { shortAddress, formatCompactUsd } from '@/utils/format';
import { marketCapRaw, type PoolStats } from './callout-model';

export type EmbeddedStatsState =
  | { state: 'loading' }
  | { state: 'ready'; stats: PoolStats | null }
  | Unsupported
  | { state: 'error'; error: Error };

export interface EmbeddedCoinCardProps {
  poolAddress: string;
  /** Live stats for this pool from the surrounding batch request; the call draws them in its action row. */
  stats: EmbeddedStatsState;
  positionDisclosure: string | null;
  positionVerified: boolean | null;
  className?: string;
}

/** Small chain mark on the lower right of the coin avatar. */
function ChainBadge() {
  return (
    <span aria-hidden="true" className="inline-flex size-4 items-center justify-center rounded-pill bg-surface-2 text-accent">
      <Hexagon className="size-3" />
    </span>
  );
}

/**
 * The position card inside a call: a step lighter than the call, 64 px high and at most 360 px
 * wide (full width on a phone). Coin avatar with the chain mark, name over ticker, then the
 * author's declared position. The market cap sits in the call's action row.
 */
export function EmbeddedCoinCard({ poolAddress, positionDisclosure, positionVerified, className }: EmbeddedCoinCardProps) {
  const snapshot = usePoolSnapshot(poolAddress);
  const token = snapshot.data?.token ?? null;
  const metadata = snapshot.data?.metadata ?? null;
  const symbol = displayCoinText(metadata?.displaySymbol ?? token?.symbol, snapshot.data?.pool.tokenAddress ?? poolAddress);
  const name = displayCoinText(metadata?.displayName ?? token?.name, snapshot.data?.pool.tokenAddress ?? poolAddress);
  const pending = snapshot.isPending;

  return (
    <Link prefetch={false}
      href={`/coin/${poolAddress}`}
      className={cn('flex h-16 w-full max-w-90 items-center gap-3 rounded-sm bg-surface-2 px-3 transition-colors duration-fast hover:bg-surface-hover max-sm:max-w-none', className)}
      aria-label={`Open ${symbol ?? shortAddress(poolAddress)}`}
    >
      <Avatar src={null} name={symbol ?? shortAddress(poolAddress)} size="lg" shape="square" decorative loading={pending} badge={<ChainBadge />} />
      <span className="flex min-w-0 flex-1 flex-col">
        {pending ? (
          <>
            <Skeleton width={surfaceSpacing(18)} className="h-3.5" />
            <Skeleton width={surfaceSpacing(12)} className="mt-1.5 h-3" />
          </>
        ) : (
          <>
            <span data-coin-name className="block truncate text-base font-semibold text-text" title={name}>{name ?? symbol ?? 'Unknown coin'}</span>
            <span data-coin-ticker className="block truncate text-sm text-text-muted" title={symbol}>{symbol ?? shortAddress(poolAddress)}</span>
          </>
        )}
      </span>
      <span data-embed-column="position" className="flex min-w-0 flex-1 flex-col items-end text-right">
        <span className="inline-flex items-center gap-1 text-sm text-text-muted">
          Position
          {positionVerified ? (
            <Tooltip content="Verified position">
              <span className="inline-flex text-success" aria-label="Position verified"><ShieldCheck aria-hidden="true" className="size-icon-sm" /></span>
            </Tooltip>
          ) : null}
        </span>
        <span data-numeric className={cn('max-w-full truncate text-base font-semibold tabular-nums', positionDisclosure ? 'text-text' : 'text-text-faint')} title={positionDisclosure ?? undefined}>{positionDisclosure ?? 'Not shared'}</span>
      </span>
    </Link>
  );
}

/** Direction of the coin's 24 hour change, for the colour of the market cap. */
function changeTone(stats: PoolStats | null): string {
  const bps = stats?.priceChangeBps24h ? Number(stats.priceChangeBps24h) : NaN;
  if (!Number.isFinite(bps) || bps === 0) return 'text-text';
  return bps > 0 ? 'text-percent-up' : 'text-percent-down';
}

/**
 * The coin's live market cap at the right of a call's action row: the figure in the gain or loss
 * colour of the last 24 hours, then a muted "MC". Unavailable and failed stats keep their titles.
 */
export function CalloutMarketCap({ stats, className }: { stats: EmbeddedStatsState; className?: string }) {
  if (stats.state === 'loading') return <Skeleton width={surfaceSpacing(14)} className={cn('h-3.5', className)} />;
  const ready = stats.state === 'ready' ? stats.stats : null;
  const mcap = marketCapRaw(ready);
  return (
    <span data-callout-mc className={cn('inline-flex shrink-0 items-baseline gap-1 text-sm', className)}>
      <span
        data-numeric
        className={cn('font-semibold tabular-nums', mcap ? changeTone(ready) : 'text-text-faint')}
        title={stats.state === 'unsupported' ? 'Market cap is not available yet' : stats.state === 'error' ? "Can't load market cap right now" : undefined}
        data-operation={stats.state === 'unsupported' ? technicalDetail(stats.operation, stats.status) ?? undefined : undefined}
      >
        {mcap ? formatCompactUsd(mcap, { raw: true, compact: true }) : '—'}
      </span>
      <span className="text-text-muted">MC</span>
    </span>
  );
}
