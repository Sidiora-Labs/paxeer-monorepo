'use client';
import { useMemo } from 'react';
import { Star, TriangleAlert } from 'lucide-react';
import { SourceNotice } from '@/ui/common/source-notice';
import { useWatchlistRows } from '@/core/market/use-watchlist-rows';
import { Button, EmptyState, humanErrorText, NoticeBar } from '@/ui/primitives';
import { ExploreView } from '@/widgets/explore/explore-view';
import { buildExploreRow, type ExploreRow } from '@/widgets/explore/use-explore-rows';

export default function WatchlistModule() {
  const watchlist = useWatchlistRows();
  const rows = useMemo<ExploreRow[]>(() => {
    const now = Date.now();
    return watchlist.rows.map((row, index) => buildExploreRow({ poolAddress: row.poolAddress, rank: index + 1, stats: row.stats, listing: row.listing, metadata: row.metadata, now }));
  }, [watchlist.rows]);
  const notices = [<SourceNotice key="listings" label="Pool details" state={watchlist.listings} onRetry={watchlist.retrySources} />, <SourceNotice key="stats" label="Coin stats" state={watchlist.stats} onRetry={watchlist.retrySources} />, <SourceNotice key="details" label="Coin details" state={watchlist.metadata} onRetry={watchlist.retrySources} />];
  const loading = watchlist.loading && watchlist.pools.length === 0;
  const empty = watchlist.account.error ? (
    <EmptyState icon={TriangleAlert} title="Couldn't load your watchlist"
      body={humanErrorText(watchlist.account.error)}
      action={<Button variant="secondary" size="sm" onClick={() => { void watchlist.account.refresh(); }}>Refresh watchlist</Button>}
      announce />
  ) : (
    <EmptyState
      variant="panel"
      icon={Star}
      announce
      title="Your watchlist is empty"
      body="Star coins to keep them here."
      action={<Button variant="primary" size="md" href="/explore">Browse coins</Button>}
    />
  );

  return (
    <div aria-busy={watchlist.loading || undefined} className="mx-auto flex w-full max-w-content-max-width flex-col gap-3 px-4 py-4 md:px-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h1 className="text-base font-semibold text-text">Watchlist</h1>
        <p className="text-sm tabular-nums text-text-muted" role="status">{watchlist.pools.length === 1 ? '1 starred coin' : `${watchlist.pools.length} starred coins`}</p>
      </div>
      {watchlist.isLocal ? (
        <NoticeBar tone="info">Sign in to keep your watchlist on every device</NoticeBar>
      ) : null}
      {[watchlist.stats, watchlist.listings, watchlist.metadata].some(source => source.state === 'unsupported' || source.state === 'error') ? <div className="flex flex-col gap-2">{notices}</div> : null}
      {!loading && rows.length === 0 ? (
        // No starred coins: the empty state sits in its own hairline card instead of under empty table headers.
        <section data-watchlist-empty aria-label="Starred coins" className="min-w-0 rounded-md border border-surface-3 bg-surface-1">
          {empty}
        </section>
      ) : (
        <ExploreView
          phoneGrid
          rows={rows}
          loading={loading}
          hasMore={false}
          loadingMore={false}
          moreError={null}
          onLoadMore={() => undefined}
          onRetryMore={() => undefined}
          defaultSort={null}
          sortResetKey="watchlist"
          sourceLabel="coins"
          caption="Starred coins"
          empty={empty}
        />
      )}
    </div>
  );
}
