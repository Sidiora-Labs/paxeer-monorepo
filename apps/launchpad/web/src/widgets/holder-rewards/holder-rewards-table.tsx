'use client';

import { displayCoinText } from '@/utils/coin-text';
import { useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronRight, HandCoins, ListFilter } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { Unsupported } from '@/core/market/unsupported';
import { Button, EmptyState, LoadMore, Tooltip } from '@/ui/primitives';
import { CoinIdentity, holderRewardsCardClass, RankMark } from './holder-reward-coin-cell';
import { launchHolderRewardsHref } from './holder-rewards-header';
import { airdropText, coinHref, holdersPaidText, mcapText, rewardsText, rewardsValueText, nextOrder, usdlAmountParts, type HolderRewardRow, type HolderRewardsOrder, type HolderRewardsSortKey } from './holder-rewards-presentation';

/** Result of the single on-chain `getAirdropBalance` read for the row under the pointer. */
export type AirdropHover =
  | { pool: string; status: 'pending' }
  | { pool: string; status: 'ready'; balance: bigint }
  | { pool: string; status: 'error'; message: string };

export interface HolderRewardsTableProps {
  rows: readonly HolderRewardRow[];
  order: HolderRewardsOrder;
  onOrderChange(order: HolderRewardsOrder): void;
  loading?: boolean;
  /** Rows were loaded but the active filters hide all of them. */
  filtered?: boolean;
  hasMore: boolean;
  loadingMore?: boolean;
  loadMoreFailed?: boolean;
  onLoadMore(): void;
  pricesUnavailable?: Unsupported | null;
  pricesPending?: boolean;
  hoveredPool?: string | null;
  onHoverPool?(pool: string | null): void;
  airdrop?: AirdropHover | null;
  className?: string;
}

const columns: ReadonlyArray<{ key: HolderRewardsSortKey; label: string; width: string }> = [
  { key: 'rewards', label: 'Holder rewards', width: 'w-40 max-sm:w-32' },
  { key: 'mcap', label: 'Market cap', width: 'w-32' },
  { key: 'holders', label: 'Holders paid', width: 'w-32' },
];

/**
 * Below md the rank and coin columns stay put while the figures scroll sideways under them. Below sm the table is
 * the scroller's width plus the two last columns (16rem), so the rewards column sits whole right after the coin.
 */
const tableWidth = 'min-w-170 max-sm:min-w-[calc(100%+16rem)]';
const fixedRank = 'max-md:sticky max-md:left-0 max-md:z-[1] max-md:bg-surface-1';
const fixedCoin = 'max-md:sticky max-md:left-10 max-md:z-[1] max-md:bg-surface-1';
const fixedRowCell = 'max-md:transition-colors max-md:group-hover:bg-surface-hover max-md:group-focus-within:bg-surface-hover';

/** Sortable column head with the active direction beside its label. */
function ColumnHead({ label, sr, sort, onSort, className }: { label: string; sr?: string; sort: 'asc' | 'desc' | null; onSort(): void; className?: string }) {
  const Icon = sort === 'asc' ? ArrowUp : sort === 'desc' ? ArrowDown : ArrowUpDown;
  return (
    <th scope="col" aria-sort={sort === 'asc' ? 'ascending' : sort === 'desc' ? 'descending' : undefined} className={cn('h-8 px-3 text-sm font-normal', sort ? 'text-text' : 'text-text-muted', className)}>
      <button type="button" onClick={onSort} data-keeps-size className="sl-hit-area relative ml-auto flex h-full items-center justify-end gap-1 rounded-xs transition-colors hover:text-text focus-visible:bg-surface-3 focus-visible:underline">
        <span className="whitespace-nowrap">{label}{sr ? <span className="sr-only"> {sr}</span> : null}</span>
        <Icon aria-hidden="true" className={cn('size-3', sort ? 'text-text' : 'opacity-0 group-hover/head:opacity-60')} />
        <span className="sr-only">{sort === 'asc' ? ', sorted ascending' : sort === 'desc' ? ', sorted descending' : ', sortable'}</span>
      </button>
    </th>
  );
}

function AirdropLine({ airdrop }: { airdrop: AirdropHover }) {
  if (airdrop.status === 'pending') return <span role="status" className="text-2xs text-text-faint">Loading pending airdrop...</span>;
  if (airdrop.status === 'error') return <span role="status" className="text-2xs text-text-faint" >Pending airdrop not available yet</span>;
  return <span role="status" data-numeric className="text-2xs tabular-nums text-text-muted">Pending airdrop {airdropText(airdrop.balance)}</span>;
}

/** True while columns sit past the scroller's right edge: drives the edge fade, as on the explore table. */
function useMoreToTheRight(rowCount: number) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [more, setMore] = useState(false);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const measure = () => setMore(element.scrollLeft + element.clientWidth < element.scrollWidth - 1);
    measure();
    element.addEventListener('scroll', measure, { passive: true });
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null;
    observer?.observe(element);
    window.addEventListener('resize', measure);
    return () => {
      element.removeEventListener('scroll', measure);
      observer?.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [rowCount]);
  return { ref, more };
}

function RowsSkeleton() {
  return (
    <tr aria-hidden="true" className="h-table-row-comfortable">
      <td className={cn('px-3', fixedRank)}><span className="sl-skeleton block h-3 w-4" /></td>
      <td className={cn('px-3', fixedCoin)}>
        <span className="flex items-center gap-3">
          <span className="sl-skeleton size-avatar-lg rounded-coin" />
          <span className="flex flex-1 flex-col gap-2"><span className="sl-skeleton h-3 w-32 max-w-full" /><span className="sl-skeleton h-3 w-20 max-w-full" /></span>
        </span>
      </td>
      <td className="px-3"><span className="sl-skeleton ml-auto block h-3 w-20" /></td>
      <td className="px-3"><span className="sl-skeleton ml-auto block h-3 w-16" /></td>
      <td className="px-3"><span className="sl-skeleton ml-auto block h-3 w-12" /></td>
    </tr>
  );
}

/**
 * Ranked holder-rewards table in one card: a 32 px head row, 56 px rows with hairline rules between them. The
 * coin name carries the row link overlay while the copy and external-link buttons stay above it. On a phone every
 * column stays; the rank and coin columns are fixed and the figures scroll sideways.
 */
export default function HolderRewardsTable({
  rows,
  order,
  onOrderChange,
  loading = false,
  filtered = false,
  hasMore,
  loadingMore = false,
  loadMoreFailed = false,
  onLoadMore,
  pricesUnavailable = null,
  pricesPending = false,
  hoveredPool = null,
  onHoverPool,
  airdrop = null,
  className,
}: HolderRewardsTableProps) {
  const empty = !loading && rows.length === 0 && !filtered;
  // With no rows the card holds the state panel alone: no head row and no table width to scroll.
  const blank = !loading && rows.length === 0;
  const scroller = useMoreToTheRight(blank ? 0 : rows.length || 1);
  return (
    <div aria-busy={loading || loadingMore || undefined} className={cn('flex min-w-0 flex-col gap-3', className)}>
      <div data-holder-rewards-table-card className={cn(holderRewardsCardClass, 'relative overflow-hidden')}>
      {blank ? null : (
      <div ref={scroller.ref} className="relative min-w-0 max-w-full overflow-x-auto">
      <table className={cn('w-full table-fixed', tableWidth)}>
        <caption className="sr-only">Holder rewards coins ranked by {order.key === 'age' ? 'creation time' : order.key === 'mcap' ? 'market cap' : order.key === 'holders' ? 'holders paid' : 'rewards distributed'}, {order.direction === 'desc' ? 'highest first' : 'lowest first'}</caption>
        <thead>
          <tr className="group/head sl-hairline">
            <th scope="col" className={cn('h-8 w-10 px-1 text-center text-sm font-normal text-text-muted md:w-12', fixedRank)}>#</th>
            <th scope="col" className={cn('h-8 px-3 text-left text-sm font-normal text-text-muted', fixedCoin)}>Coin</th>
            {columns.map(column => (
              <ColumnHead
                key={column.key}
                label={column.label}
                sr={column.key === 'mcap' ? 'in dollars' : undefined}
                sort={order.key === column.key ? order.direction : null}
                onSort={() => onOrderChange(nextOrder(order, column.key))}
                className={column.width}
              />
            ))}
          </tr>
        </thead>
        <tbody onMouseLeave={onHoverPool ? () => onHoverPool(null) : undefined}>
          {loading && rows.length === 0 ? <RowsSkeleton /> : null}
          {rows.map((rawRow, index) => {
            const row = { ...rawRow, name: displayCoinText(rawRow.name, rawRow.tokenAddress), symbol: displayCoinText(rawRow.symbol, rawRow.tokenAddress) };
            const distributed = usdlAmountParts(row.pool.distributedRaw);
            const hovered = hoveredPool === row.poolAddress;
            const mcap = row.mcapRaw === null ? null : mcapText(row.mcapRaw);
            return (
              <tr
                key={row.poolAddress}
                className={cn('group relative h-table-row-comfortable transition-colors duration-fast sl-hairline last:border-b-0 hover:bg-surface-hover focus-within:bg-surface-hover', hovered && 'bg-surface-hover')}
                onMouseEnter={onHoverPool ? () => onHoverPool(row.poolAddress) : undefined}
                onFocus={onHoverPool ? () => onHoverPool(row.poolAddress) : undefined}
              >
                <td className={cn('px-1 text-center align-middle', fixedRank, fixedRowCell)}><RankMark rank={index + 1} /></td>
                <td className={cn('min-w-0 px-3 py-1.5 align-middle', fixedCoin, fixedRowCell)}>
                  <CoinIdentity
                    name={row.name}
                    symbol={row.symbol}
                    image={row.image}
                    tokenAddress={row.tokenAddress}
                    href={coinHref(row.poolAddress)}
                    createdAt={row.pool.createdAt}
                    links={row.links}
                    strategyActive={row.pool.strategyActive}
                    summary={`, ${rewardsText(row.pool.distributedRaw)} distributed to holders${mcap ? `, market cap ${mcap}` : ', market cap not available yet'}, ${holdersPaidText(row.pool.holdersPaid)} holders paid`}
                  />
                </td>
                <td className="px-3 text-right align-middle">
                  <div className="flex flex-col items-end gap-0.5">
                    <span data-figure="rewards" data-numeric className="whitespace-nowrap text-md font-semibold tabular-nums text-success">{rewardsValueText(row.pool.distributedRaw)}</span>
                    <span data-figure="rewards-amount" data-numeric className="whitespace-nowrap text-sm tabular-nums text-text-muted">{distributed.amount} {distributed.unit}</span>
                    {hovered && airdrop && airdrop.pool === row.poolAddress ? <AirdropLine airdrop={airdrop} /> : null}
                  </div>
                </td>
                <td className="px-3 text-right align-middle">
                  {mcap ? (
                    <span data-figure="mcap" data-numeric className="whitespace-nowrap text-md font-semibold tabular-nums text-text">{mcap}</span>
                  ) : pricesUnavailable ? (
                    <Tooltip content="Market cap not available yet">
                      <span className="text-text-faint" aria-label="Market cap not available yet">{'\u2014'}</span>
                    </Tooltip>
                  ) : (
                    <span className="text-text-faint" aria-label={pricesPending ? 'Loading market cap' : 'Market cap not available yet'}>{'\u2014'}</span>
                  )}
                </td>
                <td className="px-3 text-right align-middle">
                  <span data-figure="holders" data-numeric className="whitespace-nowrap text-md font-semibold tabular-nums text-text">{holdersPaidText(row.pool.holdersPaid)}</span>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      </div>
      )}
      {/* Edge cue: more columns past the right edge fade out under a chevron; it goes once the last column is in view. */}
      {blank ? null : (
        <div
          aria-hidden="true"
          data-scroll-cue=""
          hidden={!scroller.more}
          className="pointer-events-none absolute inset-y-0 right-0 flex w-10 items-start justify-end bg-linear-to-l from-surface-1 to-transparent pt-2.5 text-text-muted"
        >
          <ChevronRight className="size-icon-sm" />
        </div>
      )}
      {empty ? (
        <EmptyState
          icon={HandCoins}
          title="No holder rewards paid yet"
          body="Coins that pay holders show up here after their first payout"
          action={<Button variant="secondary" size="sm" href={launchHolderRewardsHref}>Launch one</Button>}
        />
      ) : null}
      {filtered ? (
        <EmptyState
          icon={ListFilter}
          title="No coins match these filters"
          body="Clear a filter or load more coins"
        />
      ) : null}
      </div>
      {rows.length > 0 || hasMore ? (
        <>
          {hasMore && rows.length > 0 ? <p className="px-1 text-xs text-text-faint">Ranked across the {rows.length} coins shown</p> : null}
          <LoadMore hasMore={hasMore} loading={loadingMore} error={loadMoreFailed} onLoadMore={onLoadMore} auto={false} />
        </>
      ) : null}
    </div>
  );
}
