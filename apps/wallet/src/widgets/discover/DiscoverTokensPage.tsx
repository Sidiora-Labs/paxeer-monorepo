'use client';

import { useCallback, useEffect, useState } from 'react';
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight } from 'lucide-react';
import { Button } from '@/components/ui';
import { cn } from '@/lib/cn';
import { useOnlineStatus } from '@/hooks/useOnlineStatus';
import { useShell, useShellHeader } from '@/widgets/shell/useShell';
import { FilterMenu } from './DiscoverParts';
import {
  CATEGORY_OPTIONS,
  DISCOVER_DISCLAIMER,
  useDiscoverTokensPage,
  useOpenDiscoverRow,
  useRefetchOnReconnect,
} from './DiscoverWidget';
import {
  categoryLabel,
  DEFAULT_CATEGORY,
  DISCOVER_SORTS,
  DISCOVER_TOKEN_WORDING,
  EXPLORER_SORTS,
  sortRows,
  useDiscoverCategory,
  type DiscoverSort,
  type DiscoverViewRow,
  type SortDirection,
} from './discoverTokens';
import { RankedTokenList, RankingTable } from './RankedTokenList';

function sortLabel(sort: DiscoverSort): string {
  return DISCOVER_SORTS.find((entry) => entry.value === sort)?.label ?? 'Rank';
}

/** Rows per page of the desktop table. */
const PAGE_SIZE = 20;

/** Pushed page `discover-tokens`: the ranked list of up to 50 rows with category and sort choices. */
export function DiscoverTokensPage() {
  const shell = useShell();
  const desktop = shell.interface === 'desktop';
  const online = useOnlineStatus();
  const openRow = useOpenDiscoverRow();
  const [rankingCategory, setRankingCategory] = useDiscoverCategory();
  const tokens = useDiscoverTokensPage(rankingCategory);
  const [sort, setSort] = useState<DiscoverSort>('rank');
  const [direction, setDirection] = useState<SortDirection>('desc');
  const [page, setPage] = useState(0);
  const explorer = tokens.source === 'explorer';
  const activeSort: DiscoverSort =
    explorer && !EXPLORER_SORTS.includes(sort) ? EXPLORER_SORTS[0] : sort;

  useRefetchOnReconnect(online, tokens.refetch);
  useShellHeader({ variant: 'pushed', title: 'Token rankings' }, []);
  useEffect(() => setPage(0), [rankingCategory, activeSort, direction]);

  const choose = (next: DiscoverSort) => {
    setSort(next);
    setDirection(next === 'name' ? 'asc' : 'desc');
  };
  const flip = () => setDirection((value) => (value === 'desc' ? 'asc' : 'desc'));
  // The table header: the active column flips, another column sorts by itself.
  const sortBy = (next: DiscoverSort) => (next === activeSort ? flip() : choose(next));
  const order = useCallback(
    (rows: readonly DiscoverViewRow[]) => sortRows(rows, activeSort, direction),
    [activeSort, direction]
  );
  const sortable = explorer ? EXPLORER_SORTS : DISCOVER_SORTS.map((entry) => entry.value);
  const sortOptions = DISCOVER_SORTS.filter(
    (entry) => !explorer || EXPLORER_SORTS.includes(entry.value)
  );
  const Arrow = direction === 'desc' ? ArrowDown : ArrowUp;
  const flipLabel = `Sort by ${sortLabel(activeSort)}, ${direction === 'desc' ? 'default order' : 'reversed'}`;

  const filters = (
    <div className="flex flex-wrap items-center gap-3">
      <FilterMenu
        overlayId="discover-tokens-category"
        label={`Category: ${categoryLabel(rankingCategory)}`}
        text={categoryLabel(rankingCategory)}
        options={CATEGORY_OPTIONS}
        value={rankingCategory}
        onSelect={setRankingCategory}
        disabled={explorer}
      />
      {!desktop && (
        <>
          <FilterMenu
            overlayId="discover-tokens-sort"
            label={`Sort: ${sortLabel(activeSort)}`}
            text={sortLabel(activeSort)}
            options={sortOptions}
            value={activeSort}
            onSelect={choose}
          />
          <button
            type="button"
            onClick={flip}
            aria-label={flipLabel}
            className="inline-flex size-hit items-center justify-center rounded-full text-pax-secondary outline-none transition-colors duration-fast active:bg-pax-state-pressed desktop:hover:bg-pax-state-hover kbd:focus-visible:shadow-focus"
          >
            <Arrow aria-hidden="true" className="size-icon-sm" />
          </button>
        </>
      )}
    </div>
  );

  if (desktop) {
    return (
      <div data-view="discover-tokens" className="pb-section">
        <div className="mb-4">{filters}</div>
        <RankedTokenList
          tokens={tokens}
          count={50}
          online={online}
          onOpen={openRow}
          categoryEmpty={rankingCategory !== DEFAULT_CATEGORY}
          order={order}
          table={(rows) => {
            const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
            const current = Math.min(page, pages - 1);
            const first = current * PAGE_SIZE;
            return (
              <>
                <RankingTable
                  rows={rows.slice(first, first + PAGE_SIZE)}
                  onOpen={openRow}
                  sort={activeSort}
                  direction={direction}
                  onSort={sortBy}
                  sortable={sortable}
                />
                {pages > 1 && (
                  <nav
                    aria-label="Pages"
                    data-discover-pager=""
                    className="mt-4 flex items-center justify-between gap-3"
                  >
                    <p className="text-footnote tabular-nums text-pax-secondary" aria-live="polite">
                      {first + 1}–{Math.min(first + PAGE_SIZE, rows.length)} of {rows.length}
                    </p>
                    <div className="flex items-center gap-2">
                      <Button
                        variant="secondary"
                        size="compact"
                        leading={<ChevronLeft aria-hidden="true" />}
                        disabled={current === 0}
                        onClick={() => setPage(current - 1)}
                      >
                        Previous
                      </Button>
                      <Button
                        variant="secondary"
                        size="compact"
                        disabled={current >= pages - 1}
                        onClick={() => setPage(current + 1)}
                      >
                        Next
                        <ChevronRight aria-hidden="true" className="size-icon-sm" />
                      </Button>
                    </div>
                  </nav>
                )}
              </>
            );
          }}
        />
        <p className="mt-section text-footnote text-pax-tertiary">{DISCOVER_DISCLAIMER}</p>
      </div>
    );
  }

  return (
    <div data-view="discover-tokens" className="pb-section">
      <div className={cn('mb-3 mt-2 px-gutter')}>{filters}</div>
      <div
        data-discover-columns=""
        className="mx-gutter flex min-h-control-sm items-center justify-between gap-4 px-gutter text-footnote text-pax-secondary"
      >
        <span>{DISCOVER_TOKEN_WORDING.tokenHeading}</span>
        <span>
          {sortLabel(activeSort === 'rank' || activeSort === 'name' ? 'price' : activeSort)}
        </span>
      </div>
      <RankedTokenList
        metric={activeSort}
        className="px-gutter"
        tokens={tokens}
        count={50}
        online={online}
        onOpen={openRow}
        categoryEmpty={rankingCategory !== DEFAULT_CATEGORY}
        order={order}
      />
      <p className="mt-section px-gutter text-center text-footnote text-pax-tertiary">
        {DISCOVER_DISCLAIMER}
      </p>
    </div>
  );
}
