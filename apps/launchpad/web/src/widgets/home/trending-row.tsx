'use client';
import { launchpadGeometry } from '@/app/presentation-tokens';

import { displayCoinText } from '@/utils/coin-text';
import Link from 'next/link';
import { Globe, MessageCircle, Star, type LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';
import { AgeChip, Avatar, StageBadge, type Stage } from '@/ui/primitives';
import { StatChange } from '@/ui/shared/stat-value';
import CopyAddress from '@/ui/shared/copy-address';
import { formatSpotPrice } from '@/core/market/pool-stats-display';
import { formatCompactUsd } from '@/utils/format';
import { safeExternalDestination } from '@/core/app-foundation/navigation';
import type { ColumnDensity } from './layout-store';

export interface SocialLink {
  kind: 'website' | 'twitter' | 'telegram';
  url: string;
}

export interface TrendingRowData {
  tokenAddress?: string | null;
  poolAddress: string;
  href: string;
  rank: number;
  name: string;
  symbol: string;
  image: string | null;
  createdAt?: number | null;
  /** Exact decimal USDL price per whole token (PoolStats.spotPriceWad); null before the first trade. */
  price: string | null;
  priceReason: string | null;
  /** Market cap (PoolStats.totalSupplyValuationUsdlRaw), raw USDL. */
  mcapRaw: string | null;
  mcapReason: string | null;
  /** Percent change for the selected timeframe, only on a complete baseline. */
  change: number | null;
  /** Why `change` is null: no v2 window, not enough history, no stats. */
  changeReason: string | null;
  socials: SocialLink[];
  stage: Stage | null;
}

export interface TrendingRowProps {
  row: TrendingRowData;
  density?: ColumnDensity;
  starred?: boolean;
  onToggleStar?: (next: boolean) => void;
  flash?: 'up' | 'down' | null;
  className?: string;
}

const socialIcon: Record<SocialLink['kind'], { Icon: LucideIcon; label: string }> = {
  website: { Icon: Globe, label: 'Website' },
  twitter: { Icon: MessageCircle, label: 'X profile' },
  telegram: { Icon: MessageCircle, label: 'Telegram' },
};

/** Keep only socials that pass the app's external destination allowlist. */
export function safeSocials(socials: { website?: string | null; twitter?: string | null; telegram?: string | null } | null | undefined): SocialLink[] {
  if (!socials) return [];
  const out: SocialLink[] = [];
  for (const kind of ['website', 'twitter', 'telegram'] as const) {
    const raw = socials[kind];
    if (!raw) continue;
    const safe = safeExternalDestination(raw);
    if (safe) out.push({ kind, url: safe });
  }
  return out;
}

export function changeWash(change: number | null): string {
  if (change === null || !Number.isFinite(change) || change === 0) return '';
  return change > 0 ? 'sl-row-wash-up' : 'sl-row-wash-down';
}

/**
 * Trending coin row (components.md coin row): image with stage badge, name and
 * symbol and age, market cap and direction. Price remains available to assistive
 * technology, with social destinations beside the metadata on wider screens.
 */
export function TrendingRow({ row, density = 'comfortable', starred = false, onToggleStar, flash = null, className }: TrendingRowProps) {
  row = { ...row, name: displayCoinText(row.name, row.tokenAddress ?? row.poolAddress), symbol: displayCoinText(row.symbol, row.tokenAddress ?? row.poolAddress) };
  const compact = density === 'compact';
  return (
    <li
      className={cn(
        'group relative flex items-center gap-3 px-4 max-sm:gap-2 max-sm:px-3 hover:bg-surface-2',
        compact ? 'min-h-table-row' : 'min-h-list-row',
        className,
      )}
      data-pool={row.poolAddress}
    >
      {/* The row is the touch target: one link laid over it (under the copy and star controls), so the name stays plain text with its own line height. */}
      <Link prefetch={false} href={row.href} title={row.name} className="absolute inset-0 z-[var(--sl-z-raised)]">
        <span className="sr-only">{row.name}</span>
      </Link>
      <Avatar src={row.image} name={row.name} size={compact ? 'md' : 'lg'} shape="square" decorative className={compact ? undefined : 'size-control-height-md'} badge={row.stage && !compact ? <StageBadge stage={row.stage} size={launchpadGeometry.smallBadge} surface={1} /> : undefined} />
      <div data-row-text="" className="flex min-w-0 flex-1 flex-col max-lg:gap-0.5">
        <div className="flex min-w-0 items-center gap-1.5">
          <span title={row.name} className="min-w-0 [overflow-wrap:anywhere] text-base font-semibold text-text">{row.name}</span>
          {row.tokenAddress ? <CopyAddress address={row.tokenAddress} variant="icon" className="relative z-10 shrink-0 text-text-muted [&_svg]:size-icon-md" /> : null}
        </div>
        <div className="flex min-w-0 items-center gap-2 text-sm text-text-muted">
          <span className="min-w-0 [overflow-wrap:anywhere]" title={row.symbol}>{row.symbol}</span>
          <AgeChip iso={row.createdAt ?? null} className="shrink-0 text-text-muted" />
          <span className="sr-only">
            {row.price === null ? `Price: ${row.priceReason ?? 'No price yet'}` : `Price ${formatSpotPrice(row.price)}`}
          </span>
          {row.socials.length > 0 ? (
            <span data-row-socials="" className="relative z-10 hidden items-center gap-1 md:inline-flex">
              {row.socials.map(({ kind, url }) => {
                const { Icon, label } = socialIcon[kind];
                return (
                  <a key={kind} href={url} target="_blank" rel="noopener noreferrer" aria-label={`${row.name} ${label}`} data-keeps-size className="sl-hit-area inline-flex size-4 items-center justify-center rounded-xs text-text-muted hover:bg-surface-hover hover:text-text">
                    <Icon aria-hidden="true" className="size-3" />
                  </a>
                );
              })}
            </span>
          ) : null}
        </div>
      </div>
      <div className="flex shrink-0 flex-col items-end whitespace-nowrap tabular-nums [unicode-bidi:isolate]">
        {row.mcapRaw
          ? <span data-numeric className="text-base font-semibold tabular-nums text-text"><span className="sr-only">Market cap </span>{formatCompactUsd(row.mcapRaw, { raw: true, compact: true })}</span>
          : <span data-numeric title={row.mcapReason ?? 'No market cap yet'} aria-label={`Market cap: ${row.mcapReason ?? 'No market cap yet'}`} className="text-base tabular-nums text-text-faint">—</span>}
        {row.change === null ? (
          <span data-numeric title={row.changeReason ?? 'No change yet'} aria-label={`Change: ${row.changeReason ?? 'No change yet'}`} className="text-sm tabular-nums text-text-faint">—</span>
        ) : (
          <StatChange change={{ value: row.change, reason: row.changeReason }} variant="text" size="md" decimals={2} flash={flash} />
        )}
      </div>
      {onToggleStar ? (
        <button
          type="button"
          aria-label={starred ? `Remove ${row.name} from watchlist` : `Add ${row.name} to watchlist`}
          aria-pressed={starred}
          onClick={() => onToggleStar(!starred)}
          className={cn(
            'relative z-10 -me-2 inline-flex size-7 shrink-0 items-center justify-center rounded-xs transition-opacity duration-fast hover:bg-surface-hover',
            starred ? 'text-text' : 'text-text-muted opacity-0 hover:text-text group-hover:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100',
          )}
        >
          <Star aria-hidden="true" className="size-icon-md" fill={starred ? 'currentColor' : 'none'} />
        </button>
      ) : null}
    </li>
  );
}

export function TrendingRowSkeleton({ density = 'comfortable', count = 8 }: { density?: ColumnDensity; count?: number }) {
  const compact = density === 'compact';
  return (
    <ul aria-busy="true" className="flex flex-col">
      <li className="sr-only">Loading coins</li>
      {Array.from({ length: count }, (_, index) => (
        <li key={index} aria-hidden="true" className={cn('flex items-center gap-3 px-4', compact ? 'h-table-row' : 'h-list-row')}>
          <span className={cn('sl-skeleton shrink-0 rounded-xs', compact ? 'size-avatar-md' : 'size-control-height-md')} />
          <span className="flex flex-1 flex-col gap-1.5">
            <span className="sl-skeleton h-3 w-28" />
            <span className="sl-skeleton h-2.5 w-16" />
          </span>
          <span className="flex flex-col items-end gap-1.5">
            <span className="sl-skeleton h-3 w-14" />
            <span className="sl-skeleton h-2.5 w-10" />
          </span>
        </li>
      ))}
    </ul>
  );
}
