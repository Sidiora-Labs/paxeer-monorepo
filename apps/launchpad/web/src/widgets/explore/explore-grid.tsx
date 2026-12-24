'use client';
import { useRef, type ReactNode, type RefCallback } from 'react';
import { MarketReadNotice } from '@/core/market/read-notice';
import { sparklinePoints, useSparkline } from '@/core/market/use-sparkline';
import { cn } from '@/lib/utils';
import { CoinCard, LoadMore } from '@/ui/primitives';
import { formatCompactUsd, formatCount } from '@/utils/format';
import { formatShare, formatSpotPrice } from '@/core/market/pool-stats-display';
import type { ChangeWindow } from '@/core/market/pool-stats-display';
import type { ExploreRow } from './use-explore-rows';
import { useVisible } from './use-visible';

/* The card surface with a hairline edge and a 12 px radius, no shadow. */
const cardClass = 'w-full rounded-sm border border-surface-3 bg-surface-1';

interface GridCardProps {
  row: ExploreRow;
  period: ChangeWindow;
  starred: boolean;
  onToggleStar: (poolAddress: string) => void;
}

function GridCard({ row, period, starred, onToggleStar }: GridCardProps) {
  const ref = useRef<HTMLLIElement | null>(null);
  const visible = useVisible(ref);
  const sparkline = useSparkline(visible ? row.poolAddress : null);
  return (
    <li ref={ref} data-pool={row.poolAddress} className="flex flex-col">
      <CoinCard
        variant="grid"
        surface="canvas"
        image={row.image}
        tokenAddress={row.tokenAddress}
        name={row.name}
        symbol={row.symbol}
        mcapRaw={row.mcapRaw}
        percentChange={row.changes[period].value}
        createdAt={row.createdAtMs}
        href={row.href}
        stage={row.stage}
        creator={row.creator ?? undefined}
        description={row.description ?? undefined}
        starred={starred}
        onToggleStar={() => onToggleStar(row.poolAddress)}
        sparkline={sparkline.data ? sparklinePoints(sparkline.data, row.changes['24h'].value) : null}
        footerStats={[
          { label: 'Vol 24h', value: row.volume24h === null ? null : formatCompactUsd(row.volume24h) },
          { label: 'Txns 24h', value: row.txns === null ? null : formatCount(row.txns) },
          { label: 'Traders 24h', value: row.traders === null ? null : formatCount(row.traders) },
          { label: 'Price', value: row.price === null ? null : formatSpotPrice(row.price) },
          { label: 'Top 10', value: row.top10Share === null ? null : formatShare(row.top10Share) },
          { label: 'Creator', value: row.devShare === null ? null : formatShare(row.devShare) },
        ]}
        className={cardClass}
      />
      <MarketReadNotice title="Price chart" failed={sparkline.isError} retained={sparkline.data !== undefined} error={sparkline.error} onRetry={() => { void sparkline.refetch(); }} />
    </li>
  );
}

export interface ExploreGridProps {
  rows: ExploreRow[];
  isStarred: (poolAddress: string) => boolean;
  onToggleStar: (poolAddress: string) => void;
  loading: boolean;
  hasMore: boolean;
  loadingMore: boolean;
  moreError: boolean;
  onLoadMore: () => void;
  empty: ReactNode;
  disclosure: string | null;
  label: string;
  /** Statistics window of the card's change. */
  period?: ChangeWindow;
  /** Shown above the cards, e.g. to say the list is a fallback. */
  notice?: ReactNode;
  visiblePoolRootRef?: RefCallback<HTMLElement>;
}

export function ExploreGrid({ rows, isStarred, onToggleStar, loading, hasMore, loadingMore, moreError, onLoadMore, empty, disclosure, label, period = '24h', notice, visiblePoolRootRef }: ExploreGridProps) {
  if (loading) {
    return (
      <div aria-busy="true" className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,var(--spacing-token-card-min-width)),1fr))] gap-3">
        <span className="sr-only">Loading coins</span>
        {Array.from({ length: 8 }).map((_, index) => <CoinCard key={index} loading className={cardClass} image={null} name="" symbol="" mcapRaw={null} percentChange={null} createdAt={null} href="/explore" />)}
      </div>
    );
  }
  if (rows.length === 0) return <div data-explore-empty className={cn(cardClass, 'overflow-hidden')}>{notice}{empty}</div>;
  return (
    <section ref={visiblePoolRootRef} aria-label={label} className="flex flex-col gap-3">
      {notice}
      <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,var(--spacing-token-card-min-width)),1fr))] gap-3">
        {rows.map(row => <GridCard key={row.poolAddress} row={row} period={period} starred={isStarred(row.poolAddress)} onToggleStar={onToggleStar} />)}
      </ul>
      {disclosure ? <p role="status" className="px-1 text-xs text-text-faint">{disclosure}</p> : null}
      {hasMore || moreError ? <LoadMore onLoadMore={onLoadMore} hasMore={hasMore || moreError} loading={loadingMore} error={moreError} label="Load more coins" /> : null}
    </section>
  );
}
