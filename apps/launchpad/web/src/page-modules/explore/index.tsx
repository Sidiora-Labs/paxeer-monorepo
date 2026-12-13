'use client';
import { useCoinList } from '@/core/market/coin-navigation';
import { Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import { TrendingUp, TriangleAlert } from 'lucide-react';
import { SourceNotice } from '@/ui/common/source-notice';
import { Button, EmptyState, humanError, NoticeBar, UnavailableState } from '@/ui/primitives';
import { ExploreView } from '@/widgets/explore/explore-view';
import { ExploreLoading } from '@/widgets/explore/explore-loading';
import { presetFor, PresetTabs } from '@/widgets/explore/preset-tabs';
import { newestCoinsNotice, useTrendingOrNewest } from '@/widgets/explore/trending-or-newest';

function ExplorePage() {
  useCoinList();
  const params = useSearchParams();
  const preset = presetFor(params.get('preset'));
  /* Only the Trending tab falls back to the newest coins; presets that re-sort Trending keep their empty state. */
  const { explore: data, showingNewest, newestWaiting } = useTrendingOrNewest(preset.category, { newestWhenEmpty: preset.id === 'trending' });
  const notices = [
    <SourceNotice
      key="listings"
      label="Pool details"
      state={data.listings}
      onRetry={data.retrySources}
    />,
    <SourceNotice key="stats" label="Coin stats" state={data.stats} onRetry={data.retrySources} />,
    <SourceNotice
      key="details"
      label="Coin details"
      state={data.metadata}
      onRetry={data.retrySources}
    />,
  ];
  const tabs = <PresetTabs active={preset.id} />;

  const rankingFailed = data.ranking.state === 'unsupported' || data.ranking.state === 'error';
  /* A failed ranking keeps the toolbar and table heads with its notice below them. */
  let empty: React.ReactNode;
  if (data.ranking.state === 'unsupported') {
    empty = (
      <div
        data-ranking-state="unsupported"
        className="flex items-center justify-center"
      >
        <UnavailableState
          variant="panel"
          plural="auto"
          surface={1}
          wrap
          title="Coins"
          operation={data.ranking.operation}
          status={data.ranking.status} notServed={data.ranking.notServed}
          message={data.ranking.message}
          onRetry={data.reload}
        />
      </div>
    );
  } else if (data.ranking.state === 'error') {
    empty = (
      <div data-ranking-state="error" className="flex items-center justify-center">
        <EmptyState
          icon={TriangleAlert}
          title="Couldn't load coins right now"
          body={humanError(data.ranking.error)}
          action={<Button variant="secondary" size="sm" onClick={data.ranking.retry}>Try again</Button>}
          announce
        />
      </div>
    );
  } else {
    empty = (
      <EmptyState
        variant="panel"
        icon={TrendingUp}
        title={`No coins in ${preset.label} yet`}
        body={preset.emptyDescription}
        action={
          <Button variant="secondary" size="sm" href="/create">
            Create coin
          </Button>
        }
        announce
      />
    );
  }

  // Ranked rows already have stable pool links while prices and metadata load.
  const loading = !rankingFailed && (data.loading || newestWaiting);
  const body = (
    <ExploreView
      rows={rankingFailed ? [] : data.rows}
      loading={loading}
      hasMore={rankingFailed ? false : data.hasMore}
      loadingMore={rankingFailed ? false : data.loadingMore}
      moreError={rankingFailed ? null : data.moreError}
      onLoadMore={data.loadMore}
      onRetryMore={data.retryMore}
      defaultSort={preset.defaultSort}
      sortResetKey={preset.id}
      sourceLabel="coins"
      leading={tabs}
      notice={showingNewest && !rankingFailed ? <NoticeBar tone="info" surface={1}>{newestCoinsNotice}</NoticeBar> : null}
      caption={`${preset.label} coins`}
      empty={empty}
    />
  );

  return (
    <>
      {body}
      {!loading && !rankingFailed &&
      [data.stats, data.listings, data.metadata].some(
        (source) => source.state === 'unsupported' || source.state === 'error',
      ) ? (
        <div className="flex flex-col gap-2">{notices}</div>
      ) : null}
    </>
  );
}

export default function ExploreModule() {
  return (
    <div className="mx-auto flex min-h-[calc(100dvh-var(--shell-top))] w-full max-w-content-max-width flex-col gap-4 px-4 py-4 md:px-6">
      <h1 className="mb-2 text-lg font-semibold text-text">Explore coins</h1>
      <Suspense fallback={<ExploreLoading />}>
        <ExplorePage />
      </Suspense>
    </div>
  );
}
