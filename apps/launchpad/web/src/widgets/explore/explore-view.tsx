'use client';
import { useCallback, useEffect, useId, useMemo, useState, type ReactNode, type RefCallback } from 'react';
import { SlidersHorizontal } from 'lucide-react';
import { useWatchlist } from '@/hooks/ui/use-watchlist';
import { WatchlistNotice } from '@/ui/common/watchlist-notice';
import { Button, EmptyState } from '@/ui/primitives';
import { ColumnSettings, tableColumnsWideQuery, useExploreSettings } from './column-settings';
import { useMediaQuery } from './use-visible';
import { ExploreGrid } from './explore-grid';
import { ExploreTable } from './explore-table';
import { ExploreToolbar } from './explore-toolbar';
import { FilterPanel } from './filter-panel';
import { activeFilterCount, applyFilters, cycleSort, emptyFilters, sortDisclosure, sortRows, type ExploreFilters, type SortKey, type SortState } from './sort';
import type { ExploreRow } from './use-explore-rows';
import type { ChangeWindow } from '@/core/market/pool-stats-display';

export interface ExploreViewProps {
  rows: ExploreRow[];
  loading: boolean;
  hasMore: boolean;
  loadingMore: boolean;
  moreError: Error | null;
  onLoadMore: () => void;
  onRetryMore: () => void;
  /** Order the preset applies on top of the server rank; null keeps the rank. */
  defaultSort: SortState;
  /** Changing this resets the user's header sort (preset switch). */
  sortResetKey: string;
  /** Explains where the rows come from in the "sorted within loaded rows" disclosure. */
  sourceLabel: string;
  leading?: ReactNode;
  /** Shown inside the coin card above the coins, e.g. to say the list is a fallback. */
  notice?: ReactNode;
  empty: ReactNode;
  caption: string;
  phoneGrid?: boolean;
  visiblePoolRootRef?: RefCallback<HTMLElement>;
}

export function ExploreView({ rows, loading, hasMore, loadingMore, moreError, onLoadMore, onRetryMore, defaultSort, sortResetKey, sourceLabel, leading, notice, empty, caption, phoneGrid, visiblePoolRootRef }: ExploreViewProps) {
  const wide = useMediaQuery(tableColumnsWideQuery);
  const [settings, updateSettings] = useExploreSettings(phoneGrid && !wide ? 'grid' : 'table');
  const [filterOpen, setFilterOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [filters, setFilters] = useState<ExploreFilters>({ ...emptyFilters });
  const [userSort, setUserSort] = useState<SortState>(null);
  /* The period chips: the home trending panel's windows, read from the same row fields (no extra request). */
  const [period, setPeriod] = useState<ChangeWindow>('24h');
  const watchlist = useWatchlist();
  const filterPanelId = useId();
  const settingsPanelId = useId();

  useEffect(() => { setUserSort(null); }, [sortResetKey]);

  const onPeriodChange = useCallback((next: ChangeWindow) => {
    setPeriod(next);
    /* Only price change follows the selected period. */
    setUserSort(current => {
      if (current === null) return current;
      if (current.key.startsWith('change')) return { key: `change${next}`, direction: current.direction };
      return current;
    });
  }, []);

  const sort = userSort ?? defaultSort;
  const onSort = useCallback((key: SortKey) => {
    setUserSort(current => cycleSort(current ?? defaultSort, key));
  }, [defaultSort]);

  const filtered = useMemo(() => applyFilters(rows, filters), [rows, filters]);
  const sorted = useMemo(() => sortRows(filtered, sort), [filtered, sort]);
  const filterCount = activeFilterCount(filters);
  const disclosure = sortDisclosure(sort, rows.length, filtered.length, filterCount, sourceLabel);
  const loadMore = moreError ? onRetryMore : onLoadMore;
  const isStarred = watchlist.check;
  const toggleStar = watchlist.toggle;
  const emptyView = rows.length > 0 && filtered.length === 0 && filterCount > 0 ? (
    <EmptyState
      variant="panel"
      icon={SlidersHorizontal}
      title="No coins match these filters"
      body="Try changing or clearing your filters"
      action={<Button variant="secondary" size="sm" onClick={() => setFilters({ ...emptyFilters })}>Clear filters</Button>}
      announce
    />
  ) : empty;

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <WatchlistNotice state={watchlist} />
      <ExploreToolbar
        leading={leading}
        filterOpen={filterOpen}
        filterCount={filterCount}
        filterPanelId={filterPanelId}
        onToggleFilter={() => setFilterOpen(open => !open)}
        view={settings.view}
        onViewChange={view => updateSettings({ view })}
        settingsOpen={settingsOpen}
        settingsPanelId={settingsPanelId}
        onToggleSettings={() => setSettingsOpen(open => !open)}
        period={period}
        onPeriodChange={onPeriodChange}
      />
      {filterOpen ? (
        <FilterPanel id={filterPanelId} filters={filters} onChange={setFilters} loadedCount={rows.length} matchCount={filtered.length} onClose={() => setFilterOpen(false)} />
      ) : null}
      {settingsOpen ? (
        <ColumnSettings id={settingsPanelId} settings={settings} onChange={updateSettings} onClose={() => setSettingsOpen(false)} />
      ) : null}
      {settings.view === 'grid' ? (
        <ExploreGrid
          rows={sorted}
          isStarred={isStarred}
          onToggleStar={toggleStar}
          loading={loading}
          hasMore={hasMore}
          loadingMore={loadingMore}
          moreError={moreError !== null}
          onLoadMore={loadMore}
          empty={emptyView}
          disclosure={disclosure}
          label={caption}
          period={period}
          notice={notice}
          visiblePoolRootRef={visiblePoolRootRef}
        />
      ) : (
        <ExploreTable
          rows={sorted}
          sort={sort}
          onSort={onSort}
          columns={settings.columns}
          density={settings.density}
          isStarred={isStarred}
          onToggleStar={toggleStar}
          loading={loading}
          hasMore={hasMore}
          loadingMore={loadingMore}
          moreError={moreError !== null}
          onLoadMore={loadMore}
          empty={emptyView}
          disclosure={disclosure}
          caption={caption}
          period={period}
          notice={notice}
          visiblePoolRootRef={visiblePoolRootRef}
        />
      )}
    </div>
  );
}
