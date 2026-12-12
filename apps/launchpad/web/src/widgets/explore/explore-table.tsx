'use client';
import { useRef, type ReactNode } from 'react';
import { useVisible } from './use-visible';
import { ChevronRight, Info } from 'lucide-react';
import { useScrollEdges } from '@/hooks/ui/use-scroll-edges';
import { cn } from '@/lib/utils';
import { marketLimits } from '@/page-modules/token/market-session';
import { LoadMore, SortHeader, Tooltip } from '@/ui/primitives';
import type { ChangeWindow } from '@/core/market/pool-stats-display';
import {
  columnHint,
  columnLabel,
  columnSortKey,
  densityRowClass,
  useColumnOrder,
  type ColumnVisibility,
  type Density,
  type OptionalColumn,
} from './column-settings';
import { athUnavailableReason, ExploreRow, stickyCoinCell } from './explore-row';
import type { SortKey, SortState } from './sort';
import type { ExploreRow as ExploreRowData } from './use-explore-rows';

export interface ExploreTableProps {
  rows: ExploreRowData[];
  sort: SortState;
  onSort: (key: SortKey) => void;
  columns: ColumnVisibility;
  density: Density;
  isStarred: (poolAddress: string) => boolean;
  onToggleStar: (poolAddress: string) => void;
  /** First page still loading. */
  loading: boolean;
  hasMore: boolean;
  loadingMore: boolean;
  moreError: boolean;
  onLoadMore: () => void;
  /** Rendered inside the table when there are no rows and nothing is loading. */
  empty: ReactNode;
  /** Visible sort / filter disclosure under the header. */
  disclosure: string | null;
  caption: string;
  /** Statistics window of the period columns (change, volume, traders, trades). */
  period?: ChangeWindow;
  /** Shown inside the card above the coins, e.g. to say the list is a fallback. */
  notice?: ReactNode;
}

/** The coin cell is w-40 (md:w-60, xl:min-w-60) plus px-3; the header holds that width when no rows render. */
const coinHeaderMinWidth = 'min-w-46 md:min-w-66';

/**
 * True while columns sit past the scroller's right edge (a phone shows the first three or four):
 * drives the edge cue. Measured on scroll and resize, like the home board's scroll rail.
 */
function useMoreToTheRight(rowCount: number) {
  const { ref, end } = useScrollEdges<HTMLDivElement>(rowCount);
  return { ref, more: end };
}

function SkeletonRows({
  count,
  columns,
  density,
}: {
  count: number;
  columns: ColumnVisibility;
  density: Density;
}) {
  const specs = useColumnOrder(true);
  return (
    <>
      {Array.from({ length: count }).map((_, index) => (
        <tr
          key={index}
          aria-hidden="true"
          className={cn(
            densityRowClass[density],
            'border-b border-surface-3 last:border-b-0',
          )}
        >
          {/* Reserve the rest of the page without hydrating hundreds of animated cells. */}
          {index >= 12 ? (
            <td colSpan={specs.length} className="px-3">
              <div className="[@media(max-width:834px)]:min-h-[calc(var(--sl-touch-target-min)+var(--sl-leading-xs))]" />
            </td>
          ) : specs.map((spec) => {
            if (spec.id in columns && !columns[spec.id as OptionalColumn]) return null;
            return (
              <td key={spec.id + spec.responsive} className={cn('px-3 align-middle', spec.responsive, spec.id === 'coin' && stickyCoinCell)}>
                {spec.id === 'coin' ? (
                  <span className="flex min-h-[calc(var(--sl-leading-sm)+var(--sl-leading-xs))] [@media(max-width:834px)]:min-h-[calc(var(--sl-touch-target-min)+var(--sl-leading-xs))] w-40 items-center gap-3 md:w-60 xl:w-auto xl:min-w-60">
                    <span className="sl-skeleton size-control-height-md shrink-0 rounded-coin" />
                    <span className="flex flex-1 flex-col gap-1.5">
                      <span className="sl-skeleton h-3 w-2/3" />
                      <span className="sl-skeleton h-2.5 w-1/3" />
                    </span>
                  </span>
                ) : spec.id === 'graph' ? (
                  <span className="sl-skeleton block h-10 w-[110px]" />
                ) : spec.id === 'star' ? null : (
                  <span
                    className={cn(
                      'sl-skeleton inline-block h-3',
                      spec.align === 'right' ? 'w-12' : 'w-16',
                    )}
                  />
                )}
              </td>
            );
          })}
        </tr>
      ))}
    </>
  );
}

export function ExploreTable({
  rows,
  sort,
  onSort,
  columns,
  density,
  isStarred,
  onToggleStar,
  loading,
  hasMore,
  loadingMore,
  moreError,
  onLoadMore,
  empty,
  disclosure,
  caption,
  period = '24h',
  notice,
}: ExploreTableProps) {
  const scroller = useMoreToTheRight(rows.length);
  const specs = useColumnOrder(loading);
  // Keep the reserve until the user approaches it. A deferred render still
  // created every query observer during the initial round of live updates.
  const tail = useRef<HTMLTableRowElement>(null);
  const showTail = useVisible(tail, '100px', !loading && rows.length > 12);
  const footer = (
    <>
      {disclosure ? (
        <p role="status" className="px-3 py-2 text-xs text-text-faint">
          {disclosure}
        </p>
      ) : null}
      {!loading && rows.length > 0 && (hasMore || moreError) ? (
        <LoadMore
          onLoadMore={onLoadMore}
          hasMore={hasMore || moreError}
          loading={loadingMore}
          error={moreError}
          label="Load more"
        />
      ) : null}
    </>
  );

  return (
    <div aria-label="Coin rankings" className="min-w-0 overflow-hidden rounded-sm border border-surface-3 bg-surface-1">
      {notice ? <div data-explore-notice="" className="p-3 pb-0">{notice}</div> : null}
      <div className="relative">
        {/* relative clips the sr-only header text; inline-size containment keeps the table's width out of the page's intrinsic size, so it scrolls here instead of widening the page */}
        <div
          ref={scroller.ref}
          role="region"
          aria-label="Coin rankings table"
          tabIndex={0}
          className="relative overflow-x-auto scroll-px-3 [contain:inline-size] focus-visible:outline-2 focus-visible:outline-focus"
        >
          <table className="w-full table-auto [&_svg]:max-w-none">
            <caption className="sr-only">{caption}</caption>
            <thead>
              <tr className="border-b border-surface-3">
                {specs.map((spec) => {
                  if (spec.id in columns && !columns[spec.id as OptionalColumn]) return null;
                  const text = columnLabel(spec, period);
                  const hint = columnHint(spec, period);
                  const sortKey = columnSortKey(spec, period);
                  const label =
                    spec.id === 'star' ? (
                      <span className="sr-only">{spec.label}</span>
                    ) : spec.id === 'ath' ? (
                      <span className="inline-flex items-center gap-1">
                        <span>{text}</span>
                        <Tooltip content={athUnavailableReason}>
                          <button
                            type="button"
                            aria-label="About all-time high"
                            className="inline-flex size-4 items-center justify-center rounded-xs text-text-faint hover:text-text focus-visible:outline-2 focus-visible:outline-focus"
                          >
                            <Info aria-hidden="true" className="size-3" />
                          </button>
                        </Tooltip>
                      </span>
                    ) : (
                      <>
                        <span aria-hidden={hint ? true : undefined}>{text}</span>
                        {hint ? <span className="sr-only">{hint}</span> : null}
                      </>
                    );
                  return (
                    <SortHeader
                      key={spec.id + spec.responsive}
                      label={label}
                      align={spec.align}
                      width={spec.width === 'auto' ? undefined : spec.width}
                      sort={
                        sortKey && sort && sort.key === sortKey ? sort.direction : null
                      }
                      onSort={sortKey ? () => onSort(sortKey) : undefined}
                      className={cn(
                        /* Sentence case, 13 px, muted (primary while it orders the rows). */
                        'whitespace-nowrap bg-surface-1 text-sm font-medium',
                        sortKey && sort?.key === sortKey ? 'text-text' : 'text-text-muted',
                        sortKey && sort?.key !== sortKey && '[&_button_svg]:invisible',
                        spec.id === 'coin' && coinHeaderMinWidth,
                        spec.id === 'coin' && stickyCoinCell,
                        spec.responsive,
                      )}
                    />
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <SkeletonRows
                  count={marketLimits.rankingPage}
                  columns={columns}
                  density={density}
                />
              ) : rows.length === 0 ? null : (
                rows.map((row, index) => !showTail && index >= 12 ? (
                  <tr ref={index === 12 ? tail : undefined} key={row.poolAddress} aria-hidden="true" className={cn(densityRowClass[density], "border-b border-surface-3 last:border-b-0")}>
                    <td colSpan={specs.length} className="px-3"><div className="[@media(max-width:834px)]:min-h-[calc(var(--sl-touch-target-min)+var(--sl-leading-xs))]" /></td>
                  </tr>
                ) : (
                  <ExploreRow
                    key={row.poolAddress}
                    row={row}
                    columns={columns}
                    density={density}
                    period={period}
                    starred={isStarred(row.poolAddress)}
                    onToggleStar={onToggleStar}
                  />
                ))
              )}
            </tbody>
          </table>
        </div>
        {/* Edge cue: more columns past the right edge fade out under a chevron; it goes once the last column is in view. */}
        <div
          aria-hidden="true"
          data-scroll-cue=""
          hidden={!scroller.more}
          className="pointer-events-none absolute inset-y-0 right-0 flex w-10 items-start justify-end bg-linear-to-l from-surface-1 to-transparent pt-2.5 text-text-muted"
        >
          <ChevronRight className="size-icon-sm" />
        </div>
      </div>
      {/* The notice stays below the headers and outside the horizontal scroller (and its edge cue). */}
      {!loading && rows.length === 0 ? (
        <div data-explore-empty className="border-t border-surface-3">
          {empty}
        </div>
      ) : null}
      {footer}
    </div>
  );
}
