'use client';
import { useMemo, type ReactNode } from 'react';
import { TrendingUp } from 'lucide-react';
import { Button, EmptyState, ErrorState, MarketTable, NoticeBar, UnavailableState } from '@/ui/primitives';
import { SourceNotice } from '@/ui/common/source-notice';
import { ExploreView } from '@/widgets/explore/explore-view';
import type { ExploreRow } from '@/widgets/explore/use-explore-rows';
import { newestPairsNotice, useTrendingOrNewest } from '@/widgets/explore/trending-or-newest';
import { terminalPoolPath } from '../sub-nav';
import { userFacingMessage } from '@/core/user-facing-error';

/** Explore rows with their links pointed at the terminal coin view instead of the coin page. */
export function toTerminalRows(rows: readonly ExploreRow[]): ExploreRow[] {
  return rows.map(row => ({ ...row, href: terminalPoolPath(row.poolAddress) }));
}


/**
 * Full-width trending pairs table inside the terminal: the IF_RANKINGS
 * trending snapshot enriched exactly as Explore does (IF_STATS_BATCH, pool
 * listings, metadata batch), with every row opening /terminal/<pool>.
 */
export default function TerminalTrendingView() {
  const { explore: data, showingNewest, newestWaiting } = useTrendingOrNewest('trending');
  const rows = useMemo(() => toTerminalRows(data.rows), [data.rows]);

  let body: ReactNode;
  if (data.ranking.state === 'unsupported' && !data.ranking.notServed) {
    body = <div className="bg-canvas"><ErrorState title="Trending can't load right now" message={userFacingMessage(data.ranking.error)} onRetry={data.reload} /></div>;
  } else if (data.ranking.state === 'unsupported') {
    body = <div className="bg-canvas"><UnavailableState title="Trending" operation={data.ranking.operation} status={data.ranking.status} notServed={data.ranking.notServed} message={data.ranking.message} onRetry={data.reload} /></div>;
  } else if (data.ranking.state === 'error') {
    body = <div className="bg-canvas"><ErrorState title="Trending can't load right now" message={userFacingMessage(data.ranking.error)} onRetry={data.ranking.retry} /></div>;
  } else {
    body = (
      <ExploreView
        rows={rows}
        loading={data.loading || newestWaiting}
        hasMore={data.hasMore}
        loadingMore={data.loadingMore}
        moreError={data.moreError}
        onLoadMore={data.loadMore}
        onRetryMore={data.retryMore}
        defaultSort={null}
        sortResetKey="terminal-trending"
        sourceLabel={showingNewest ? 'newest' : 'trending'}
        leading={<h2 className="pl-[calc(var(--sl-space-3)+var(--sl-edge-width))] pr-3 text-sm font-semibold text-text">Trending pairs</h2>}
        caption={showingNewest ? 'Newest pairs' : 'Trending pairs'}
        empty={<EmptyState variant="panel" icon={TrendingUp} title="No coins trending yet" body="Rankings appear as soon as coins trade." action={<Button variant="secondary" size="sm" href="/create">Create coin</Button>} announce />}
      />
    );
  }

  return (
    <MarketTable>
      {showingNewest ? <NoticeBar tone="info">{newestPairsNotice}</NoticeBar> : null}
      <SourceNotice label="Coin stats" state={data.stats} />
      <SourceNotice label="Coin details" state={data.metadata} />
      {body}
    </MarketTable>
  );
}
