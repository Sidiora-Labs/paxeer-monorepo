'use client';
import { launchpadGeometry } from '@/app/presentation-tokens';

import { displayCoinText } from '@/utils/coin-text';
import Link from 'next/link';
import { Video } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Avatar, Chip } from '@/ui/primitives';
import { poolPath } from '@/core/app-foundation/navigation';
import type { LiveDirectoryEntry } from './use-live-directory';
import { LiveBadge } from './live-badge';
import { ViewerCountChip } from './viewer-count-chip';
import { MarketCapChip } from './market-cap-chip';
import { StreamSparkline } from './stream-sparkline';
import { formatMarketCap, formatViewers } from './format';

export type StreamTile = { kind: 'thumbnail'; src: string } | { kind: 'coin'; src: string } | { kind: 'none' };

/** The provider thumbnail when the service publishes one; otherwise the coin image; otherwise our own glyph block. */
export function streamTile(entry: Pick<LiveDirectoryEntry, 'thumbnailUrl' | 'imageUrl'>): StreamTile {
  if (entry.thumbnailUrl) return { kind: 'thumbnail', src: entry.thumbnailUrl };
  if (entry.imageUrl) return { kind: 'coin', src: entry.imageUrl };
  return { kind: 'none' };
}

/** Coin name for display, with a short token address for blank names. */
export function coinLabel(entry: Pick<LiveDirectoryEntry, 'name' | 'symbol' | 'poolAddress'> & Partial<Pick<LiveDirectoryEntry, 'tokenAddress'>>): string {
  return displayCoinText(entry.name, entry.tokenAddress ?? entry.poolAddress);
}

/** Accessible link name: "<title>, <coin>, live, 35 viewers". */
export function streamCardLabel(entry: LiveDirectoryEntry): string {
  return `${entry.stream.title}, ${coinLabel(entry)}, live, ${formatViewers(entry.viewerCount, entry.viewerQuality)}`;
}

export function streamHref(entry: Pick<LiveDirectoryEntry, 'poolAddress'>): string {
  return poolPath(125, entry.poolAddress);
}

export function StreamTileMedia({ entry, className }: { entry: Pick<LiveDirectoryEntry, 'thumbnailUrl' | 'imageUrl'>; className?: string }) {
  const tile = streamTile(entry);
  return (
    <div className={cn('relative aspect-video w-full overflow-hidden rounded-md bg-surface-2', className)}>
      {tile.kind === 'thumbnail' ? (
        <img src={tile.src} alt="" loading="lazy" width={launchpadGeometry.images.stream.width} height={launchpadGeometry.images.stream.height} className="aspect-video size-full object-cover" />
      ) : tile.kind === 'coin' ? (
        <div className="flex size-full items-center justify-center">
          <img src={tile.src} alt="" loading="lazy" width={launchpadGeometry.images.streamCoin} height={launchpadGeometry.images.streamCoin} className="aspect-square h-3/5 rounded-[var(--sl-radius-coin)] object-cover" />
        </div>
      ) : (
        <div className="flex size-full items-center justify-center text-text-faint">
          <Video aria-hidden="true" className="size-10" />
        </div>
      )}
    </div>
  );
}

export interface StreamCardProps {
  entry: LiveDirectoryEntry;
  creatorLabel: string;
  /**
   * `full`: picture over a text block (coin, creator, title), for the show-all grid.
   * `tile`: the 16:9 picture alone with its overlays, for the section rows of the live page.
   */
  layout?: 'full' | 'tile';
  className?: string;
}

/** Viewer estimate as text, or null when the service has none to show. */
function servedViewers(entry: Pick<LiveDirectoryEntry, 'viewerCount' | 'viewerQuality'>): string | null {
  const { viewerCount, viewerQuality } = entry;
  if (viewerCount === null || viewerCount === undefined || viewerQuality === 'unavailable' || !Number.isFinite(viewerCount)) return null;
  return formatViewers(viewerCount, viewerQuality);
}

/**
 * A section-row card: the picture with a 12 px radius, the live tag at its top
 * left, the market cap at its top right and the viewer count at its bottom left
 * over a soft dark wash. A figure the directory does not serve is left out.
 */
function StreamTileCard({ entry, className }: { entry: LiveDirectoryEntry; className?: string }) {
  const viewers = servedViewers(entry);
  return (
    <Link prefetch={false}
      href={streamHref(entry)}
      aria-label={streamCardLabel(entry)}
      data-stream-id={entry.stream.id}
      className={cn('group block min-w-0 rounded-sm', className)}
    >
      <div data-stream-picture="" className="relative aspect-video w-full overflow-hidden rounded-sm bg-surface-2">
        <StreamTileMedia entry={entry} className="absolute inset-0 aspect-auto size-full rounded-none transition-opacity duration-fast group-hover:opacity-90" />
        <LiveBadge variant="tag" className="absolute left-2 top-2" />
        {formatMarketCap(entry.mcapRaw) !== null ? (
          <MarketCapChip raw={entry.mcapRaw} variant="media" className="absolute right-2 top-2" />
        ) : null}
        {viewers !== null ? (
          <>
            <span aria-hidden="true" data-stream-wash="" className="pointer-events-none absolute inset-x-0 bottom-0 h-12 bg-linear-to-t from-media-overlay to-transparent" />
            <span data-live-viewers="" className="absolute bottom-2 left-2 text-sm font-semibold tabular-nums text-on-media">{viewers}</span>
          </>
        ) : null}
      </div>
    </Link>
  );
}

export function StreamCard({ entry, creatorLabel, layout = 'full', className }: StreamCardProps) {
  if (layout === 'tile') return <StreamTileCard entry={entry} className={className} />;
  const name = coinLabel(entry);
  const symbol = displayCoinText(entry.symbol, entry.tokenAddress ?? entry.poolAddress);
  return (
    <Link prefetch={false}
      href={streamHref(entry)}
      aria-label={streamCardLabel(entry)}
      data-stream-id={entry.stream.id}
      className={cn('group flex min-w-0 flex-col overflow-hidden rounded-lg bg-surface-1 transition-colors duration-fast hover:bg-surface-hover', className)}
    >
      <div className="relative">
        <StreamTileMedia entry={entry} className="rounded-b-none" />
        <LiveBadge className="absolute left-2 top-2" />
        <MarketCapChip raw={entry.mcapRaw} variant="media" className="absolute right-2 top-2" />
        <ViewerCountChip count={entry.viewerCount} quality={entry.viewerQuality} variant="media" className="absolute bottom-2 left-2" />
        <span aria-hidden="true" className="absolute bottom-2 right-2 rounded-sm bg-media-overlay px-1 py-0.5 [--sl-candle-up:var(--sl-accent-dark)] [--sl-candle-down:var(--sl-danger-dark)] [--sl-text-faint:var(--sl-text-faint-dark)]">
          <StreamSparkline poolAddress={entry.poolAddress} variant="overlay" />
        </span>
      </div>
      <div className="flex min-h-14 items-start gap-2 p-2 md:gap-3 md:p-3">
        <Avatar src={entry.imageUrl} name={symbol} size="lg" shape="square" decorative className="hidden sm:inline-flex" />
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-2">
            <span className="min-w-0 truncate text-sm font-semibold text-text md:text-md" title={name}>{name}</span>
            <Chip variant="token" className="min-w-0 max-w-32"><span className="truncate" title={symbol}>{symbol}</span></Chip>
          </div>
          <p className="truncate text-xs text-text-faint">{creatorLabel}</p>
          <p className="truncate text-sm text-text-muted">{entry.stream.title}</p>
        </div>
      </div>
    </Link>
  );
}

export function StreamCardSkeleton({ className }: { className?: string }) {
  return <StreamCardPlaceholder loading className={className} />;
}

/** The picture-only frame of a section-row card, for rows that are loading or have no stream to show. */
export function StreamTilePlaceholder({ className, loading = false }: { className?: string; loading?: boolean }) {
  return (
    <div aria-hidden="true" data-placeholder={loading ? undefined : ''} className={cn('block aspect-video w-full rounded-sm bg-surface-1', loading && 'sl-skeleton', className)} />
  );
}

/**
 * A card-shaped frame with no stream in it, for rows whose directory is
 * unavailable or empty. Static surfaces only: it never shimmers (nothing is
 * loading) and never carries stream text or numbers.
 */
export function StreamCardPlaceholder({ className, loading = false }: { className?: string; loading?: boolean }) {
  return (
    <div aria-hidden="true" data-placeholder={loading ? undefined : ''} className={cn('flex flex-col overflow-hidden rounded-lg bg-surface-1', className)}>
      <span className={cn('block aspect-video w-full bg-surface-3', loading && 'sl-skeleton')} />
      <span className="flex items-start gap-2 p-2 md:gap-3 md:p-3">
        <span className={cn('hidden size-10 shrink-0 rounded-[var(--sl-radius-coin)] bg-surface-3 sm:block', loading && 'sl-skeleton')} />
        <span className="flex flex-1 flex-col gap-2 pt-1">
          <span className={cn('h-3 w-3/5 rounded-xs bg-surface-3', loading && 'sl-skeleton')} />
          <span className={cn('h-3 w-2/5 rounded-xs bg-surface-3', loading && 'sl-skeleton')} />
        </span>
      </span>
    </div>
  );
}
