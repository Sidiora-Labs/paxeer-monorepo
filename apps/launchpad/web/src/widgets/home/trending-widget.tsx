'use client';
import { useVisible } from '@/widgets/explore/use-visible';
import { useRef, useMemo, useState } from 'react';
import { cn } from '@/lib/utils';
import { Flame, Info } from 'lucide-react';
import { Button, EmptyState, ErrorState, LoadMore, NoticeBar, UnavailableState, type SegmentOption, type SelectOption } from '@/ui/primitives';
import type { ExploreRow, ExploreRowsState } from '@/widgets/explore/use-explore-rows';
import { newestCoinsNotice, useTrendingOrNewest } from '@/widgets/explore/trending-or-newest';
import type { RankingCategory } from '@/core/market/use-rankings';
import { changeWindows, type ChangeWindow, type StatValue } from '@/core/market/pool-stats-display';
import type { TokenMetadata } from '@/widgets/home/types';
import type { Loadable } from '@/core/market/unsupported';
import { dataAsOfTime } from '@/core/market/platform-metrics';
import { SourceNotice } from '@/ui/common/source-notice';
import { WatchlistNotice } from '@/ui/common/watchlist-notice';
import { useWatchlist } from '@/hooks/ui/use-watchlist';
import { TrendingRow, TrendingRowSkeleton, safeSocials, type TrendingRowData } from './trending-row';
import type { WidgetProps } from './widget-registry';
import { columnNoticeClass, usePanelState } from './panel-state';
import { WordTabs } from './word-tabs';
import { WindowMenu } from './window-menu';

export type TrendingCategory = Extract<RankingCategory, 'trending' | 'unusual' | 'movers' | 'volume'>;
export type Timeframe = ChangeWindow;

/**
 * Ranking tabs. Labels are short so the four tabs and the change-window pill share one line at the
 * 288 px minimum column width; the full name is each tab's accessible name and hover title.
 */
export const trendingCategories: (SegmentOption<TrendingCategory> & { label: string; ariaLabel: string })[] = [
  { value: 'trending', label: 'Trend', ariaLabel: 'Trending' },
  { value: 'unusual', label: 'Unusual', ariaLabel: 'Unusual' },
  { value: 'movers', label: 'Movers', ariaLabel: 'Movers' },
  { value: 'volume', label: 'Vol', ariaLabel: 'Volume' },
];

export const timeframes = changeWindows;
/** Change-window options for the compact selector. */
export const timeframeOptions: SelectOption<Timeframe>[] = timeframes.map(value => ({
  value,
  text: value,
  label: value,
}));

/** Change-window segments for a column wide enough to show all four change windows. */
export const timeframeSegments: SegmentOption<Timeframe>[] = timeframes.map(value => ({
  value,
  label: value,
}));

/** Change windows for the panel's window menu. */
export const timeframeWindows: { value: Timeframe; label: string }[] = timeframes.map(value => ({ value, label: value }));

/**
 * Column width (px) from which the 5m / 1h / 6h / 24h segments share a line with the ranking tabs.
 * Measured 13 px Manrope labels with compact padding: ranking tabs (208 px) + gap (8) +
 * window segments (126 px) + row padding (16) = 358 px, rounded up to the column breakpoint.
 */
export const timeframeSegmentsMinWidth = 376;

/** Shows the compact pill's dropdown indicator (the compact variant hides it). */
export const changeWindowIndicatorClass = '[&_select::picker-icon]:block';

/** The row's change or baseline reason for the selected statistics window. */
export function changeFor(row: Pick<ExploreRow, 'changes'>, timeframe: Timeframe): StatValue<number> {
  return row.changes[timeframe];
}

/** Empty-snapshot copy per ranking tab; a successful empty ranking is a normal state before coins trade. */
export const trendingEmptyTitles: Record<TrendingCategory, string> = {
  trending: 'No coins trending yet',
  unusual: 'No unusual activity yet',
  movers: 'No movers yet',
  volume: 'No volume yet',
};
export const trendingEmptyBody = 'Coins show up here once they start trading';

export function matchesFilter(row: Pick<ExploreRow, 'name' | 'symbol' | 'poolAddress' | 'tokenAddress'>, filter: string): boolean {
  const needle = filter.trim().toLowerCase();
  if (!needle) return true;
  return row.name.toLowerCase().includes(needle) || row.symbol.toLowerCase().includes(needle) || row.poolAddress.toLowerCase().includes(needle) || (row.tokenAddress ?? '').toLowerCase().includes(needle);
}

export function toTrendingRow(row: ExploreRow, timeframe: Timeframe, metadata: TokenMetadata | null): TrendingRowData {
  const change = changeFor(row, timeframe);
  return {
    poolAddress: row.poolAddress,
    tokenAddress: row.tokenAddress,
    href: row.href,
    rank: row.rank,
    name: row.name,
    symbol: row.symbol,
    image: row.image,
    price: row.price,
    priceReason: row.priceReason,
    mcapRaw: row.mcapRaw,
    mcapReason: row.mcapReason,
    change: change.value,
    changeReason: change.reason,
    socials: safeSocials(metadata?.socials),
    stage: row.stage,
    createdAt: row.createdAtMs,
  };
}

export function trendingMetadata(row: Pick<ExploreRow, 'tokenAddress'>, metadata: Record<string, TokenMetadata | null> | null): TokenMetadata | null {
  return row.tokenAddress ? metadata?.[row.tokenAddress] ?? null : null;
}

function readyRecord<T>(source: Loadable<Record<string, T>>): Record<string, T> | null {
  return source.state === 'ready' ? source.data : null;
}

/**
 * Trending column (WP-09, features.csv 135-148): ranking categories as tabs,
 * 5m/1h/6h/24h selector for the statistics windows, rows
 * with image, name, price to 7 decimals, socials, market cap and change tint.
 */
export function TrendingWidget(props: WidgetProps & { standalone?: boolean }) {
  const [category, setCategory] = useState<TrendingCategory>('trending');
  const { explore, showingNewest, newestWaiting } = useTrendingOrNewest(category);
  return <TrendingColumn {...props} category={category} setCategory={setCategory} explore={explore} showingNewest={showingNewest} newestWaiting={newestWaiting} />;
}

export function TrendingColumn({ filter, density, category, setCategory, explore, showingNewest = false, newestWaiting = false, standalone = false }: WidgetProps & {
  standalone?: boolean;
  category: TrendingCategory;
  setCategory(category: TrendingCategory): void;
  explore: ExploreRowsState;
  showingNewest?: boolean;
  newestWaiting?: boolean;
}) {
  const [timeframe, setTimeframe] = useState<Timeframe>('24h');
  const panel = usePanelState(explore.loading || newestWaiting, explore.ranking, category);
  const watchlist = useWatchlist();
  const metadata = readyRecord(explore.metadata);
  const tail = useRef<HTMLLIElement>(null);
  const rows = useMemo(
    () => explore.rows.filter(row => matchesFilter(row, filter)).map(row => toTrendingRow(row, timeframe, trendingMetadata(row, metadata))),
    [explore.rows, filter, timeframe, metadata],
  );
  const showTail = useVisible(tail, '100px', panel.state === 'ready' && rows.length > 12);
  const quality = explore.snapshot?.quality ?? null;
  // A stale ranking reads as of its source block's chain time.
  const watermark = explore.snapshot?.watermark ?? explore.snapshot?.data.snapshot.watermark ?? null;
  const asOf = quality === 'stale' && watermark && dataAsOfTime(watermark.observedAt) !== null ? watermark.observedAt : null;

  return (
    <div className={cn('@container flex flex-col', !standalone && 'min-h-0 flex-1')}>
      <WordTabs
        label="Ranking"
        options={trendingCategories}
        value={category}
        onChange={setCategory}
        trailing={<WindowMenu label="Change window" windows={timeframeWindows} value={timeframe} onChange={setTimeframe} />}
      />
      <div className={cn('flex flex-col', !standalone && 'min-h-0 flex-1 overflow-y-auto')}>
        {rows.length > 0 && showingNewest ? (
          <div data-newest-note="" className="flex items-center gap-1.5 px-4 pb-1 pt-2 text-sm text-text-muted">
            <Info aria-hidden="true" className="size-icon-sm shrink-0" />
            {newestCoinsNotice}
          </div>
        ) : null}
        {rows.length > 0 && (quality === 'stale' || quality === 'quarantined') ? (
          <NoticeBar tone="warning" className="mx-4 my-2" surface={1}>
            Rankings may be a little behind right now
            {asOf !== null ? <span data-as-of="">. Data as of <time dateTime={asOf}>{dataAsOfTime(asOf)}</time></span> : null}
          </NoticeBar>
        ) : null}
        <WatchlistNotice state={watchlist} />
        {explore.stats.state === 'error' ? <SourceNotice label="Coin stats" state={explore.stats} onRetry={explore.retrySources} /> : null}
        <SourceNotice label="Pool details" state={explore.listings} onRetry={explore.retrySources} />
        <SourceNotice label="Coin details" state={explore.metadata} onRetry={explore.retrySources} />
        {panel.state === 'loading' ? (
          <TrendingRowSkeleton density={density} />
        ) : panel.state === 'unsupported' ? (
          <UnavailableState variant="chip" plural="auto" surface={1} wrap className={columnNoticeClass} title="Trending" operation={panel.operation} status={panel.status} notServed={panel.notServed} message={panel.message} onRetry={explore.reload} />
        ) : panel.state === 'error' ? (
          <ErrorState variant="chip" className={columnNoticeClass} message="Couldn't load trending coins" error={panel.error} onRetry={panel.retry} />
        ) : rows.length === 0 ? (
          filter.trim() ? (
            <EmptyState icon={Flame} className="my-auto" title="No coins match this filter" body={`Nothing matches "${filter.trim()}"`} />
          ) : (
            <EmptyState icon={Flame} className="my-auto" title={trendingEmptyTitles[category]} body={trendingEmptyBody} action={<Button variant="secondary" size="sm" href="/create">Create coin</Button>} />
          )
        ) : (
          <>
            {explore.stats.state === 'unsupported' ? <UnavailableState variant="chip" plural="auto" surface={1} wrap className={columnNoticeClass} title="Live stats" operation={explore.stats.operation} status={explore.stats.status} notServed={explore.stats.notServed} onRetry={explore.retrySources} /> : null}
            <ol className="flex flex-col">
              {(showTail ? rows : rows.slice(0, 12)).map(row => (
                <TrendingRow key={row.poolAddress} row={row} density={density} starred={watchlist.check(row.poolAddress)} onToggleStar={() => watchlist.toggle(row.poolAddress)} />
              ))}
              {!showTail && rows.length > 12 && (
                <li
                  ref={tail}
                  aria-hidden="true"
                  style={{ height: `calc(${rows.length - 12} * var(--sl-${density === 'compact' ? 'table' : 'list'}-row))` }}
                />
              )}
            </ol>
            <LoadMore onLoadMore={explore.loadMore} hasMore={explore.hasMore} loading={explore.loadingMore} error={explore.moreError !== null} auto={false} className="px-4 py-2" />
          </>
        )}
      </div>
    </div>
  );
}

export default TrendingWidget;
