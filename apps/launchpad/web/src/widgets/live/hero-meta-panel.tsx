'use client';
import { displayCoinText } from '@/utils/coin-text';
import { shortAddress } from '@/utils/format';
import Link from 'next/link';
import { cn } from '@/lib/utils';
import { Avatar } from '@/ui/primitives';
import type { LiveDirectoryEntry } from './use-live-directory';
import { LiveBadge } from './live-badge';
import { ViewerCountChip } from './viewer-count-chip';
import { MarketCapChip } from './market-cap-chip';
import { StreamSparkline } from './stream-sparkline';
import { formatMarketCap } from './format';
import { coinLabel, streamHref } from './stream-card';

export interface HeroMetaPanelProps {
  entry: LiveDirectoryEntry;
  creatorLabel: string;
  className?: string;
}

/** True when the service published a viewer estimate the page can show as a number. */
export function hasViewerCount(entry: Pick<LiveDirectoryEntry, 'viewerCount' | 'viewerQuality'>): boolean {
  return entry.viewerCount !== null && entry.viewerCount !== undefined && entry.viewerQuality !== 'unavailable' && Number.isFinite(entry.viewerCount);
}

/**
 * Side panel of the hero card, on the card's own surface, its content centred
 * vertically: the live tag and the viewers chip, the stream title, the coin row
 * (round avatar, name with its market cap, short address) and the 24h price
 * line. A figure the directory does not serve is left out.
 */
export function HeroMetaPanel({ entry, creatorLabel, className }: HeroMetaPanelProps) {
  const href = streamHref(entry);
  const name = coinLabel(entry);
  const symbol = displayCoinText(entry.symbol, entry.tokenAddress ?? entry.poolAddress);
  const address = shortAddress(entry.tokenAddress ?? entry.poolAddress);
  const mcap = formatMarketCap(entry.mcapRaw) !== null;
  return (
    <div data-live-hero-panel="" className={cn('flex min-w-0 flex-col justify-center gap-4 p-5', className)}>
      <div className="flex flex-wrap items-center gap-2">
        <LiveBadge variant="tag" />
        {hasViewerCount(entry) ? (
          <ViewerCountChip count={entry.viewerCount} quality={entry.viewerQuality} size="md" icon={false} className="bg-canvas font-semibold text-text" />
        ) : null}
      </div>
      <h2 className="line-clamp-2 break-words text-xl font-semibold text-text">
        <Link prefetch={false} href={href} className="rounded-xs hover:underline">{entry.stream.title}</Link>
      </h2>
      <Link
        prefetch={false}
        href={href}
        data-live-hero-coin=""
        title={`${name} by ${creatorLabel}`}
        className="-mx-2 flex min-w-0 items-center gap-3 rounded-sm p-2 transition-colors duration-fast hover:bg-surface-hover"
      >
        <Avatar src={entry.imageUrl} name={symbol} size="lg" shape="round" decorative />
        <span className="min-w-0 flex-1">
          <span className="flex min-w-0 items-center gap-2">
            <span data-live-hero-coin-name="" className="min-w-0 truncate text-base font-semibold text-text">{name}</span>
            {mcap ? <MarketCapChip raw={entry.mcapRaw} variant="gain" /> : null}
          </span>
          <span data-live-hero-address="" className="block truncate text-sm text-text-muted">{address}</span>
        </span>
      </Link>
      <div data-live-hero-sparkline="" className="min-w-0">
        <p className="sr-only">24h price</p>
        <StreamSparkline poolAddress={entry.poolAddress} variant="panel" />
      </div>
    </div>
  );
}
