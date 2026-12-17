'use client';
import { useId } from 'react';
import { Coins, LayoutGrid, List, Search, SlidersHorizontal } from 'lucide-react';
import { SegmentedControl } from '@/ui/primitives';
import { cn } from '@/lib/utils';
import { edgeFadeAttributes, edgeFadeClass, useScrollEdges } from '@/hooks/ui/use-scroll-edges';
import { bountiesContract, type Bounty, type BountyValuation } from './bounties-contract';

/**
 * Orders the list can take from the data it already reads. `listed` keeps the
 * order the service returns; the others need the reward valuation and the
 * deadline. The list carries no creation time, so there is no "newest" order.
 */
export type BountySort = 'listed' | 'reward' | 'ending';
export type BountyRewardFilter = 'all' | 'usdl' | 'token';
export type BountyView = 'list' | 'grid';

export const bountySortOptions: ReadonlyArray<{ id: BountySort; label: string }> = [
  { id: 'listed', label: 'Default' },
  { id: 'reward', label: 'Highest reward' },
  { id: 'ending', label: 'Ending soon' },
];

export const bountyRewardFilters: ReadonlyArray<{ id: BountyRewardFilter; label: string }> = [
  { id: 'all', label: 'All rewards' },
  { id: 'usdl', label: 'USDL rewards' },
  { id: 'token', label: 'Coin rewards' },
];

export interface BountyListControls {
  query: string;
  sort: BountySort;
  reward: BountyRewardFilter;
  view: BountyView;
  filtersOpen: boolean;
}

export const defaultBountyListControls: BountyListControls = { query: '', sort: 'listed', reward: 'all', view: 'list', filtersOpen: false };

function deadlineOf(bounty: Bounty): number {
  const parsed = bounty.deadlineAt ? Date.parse(bounty.deadlineAt) : Number.NaN;
  return Number.isNaN(parsed) ? Number.POSITIVE_INFINITY : parsed;
}

/**
 * Search, filter and order over the pages already loaded. Search matches the
 * title and the description; the reward filter reads the escrowed asset.
 */
export function arrangeBounties(
  items: readonly Bounty[],
  controls: Pick<BountyListControls, 'query' | 'sort' | 'reward'>,
  valuationOf: (bounty: Bounty) => BountyValuation | null,
  now: number = Date.now(),
): Bounty[] {
  const needle = controls.query.trim().toLowerCase();
  const kept = items.filter(bounty => {
    if (controls.reward !== 'all' && bountiesContract.rewardAssetKind(bounty.assetAddress) !== controls.reward) return false;
    if (!needle) return true;
    return bounty.title.toLowerCase().includes(needle) || bounty.description.toLowerCase().includes(needle);
  });
  if (controls.sort === 'reward') return bountiesContract.rankByValue(kept.map(bounty => ({ bounty, valuation: valuationOf(bounty) }))).map(row => row.bounty);
  if (controls.sort === 'ending') {
    const left = (bounty: Bounty) => {
      const deadline = deadlineOf(bounty);
      return deadline <= now ? Number.POSITIVE_INFINITY : deadline;
    };
    return [...kept].sort((a, b) => left(a) - left(b));
  }
  return kept;
}

const chip = 'inline-flex min-h-control-height-md shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xs border px-[calc(var(--sl-space-3)-var(--sl-edge-width))] text-sm font-semibold transition-colors duration-fast';
const chipOff = 'border-surface-3 bg-surface-1 text-text-muted hover:bg-surface-hover hover:text-text';
const chipOn = 'border-accent bg-accent-soft text-accent';

export interface BountiesControlsProps {
  value: BountyListControls;
  onChange(next: BountyListControls): void;
  className?: string;
}

/**
 * One control row under the tabs: search at the left; the orders, the
 * filters button and the list and grid toggle at the right. On phones the
 * search takes the full width and the filters button wraps below
 * the sort options when space runs out.
 */
export function BountiesControls({ value, onChange, className }: BountiesControlsProps) {
  const searchId = useId();
  const filtersId = useId();
  const sortRow = useScrollEdges<HTMLDivElement>();
  const filterRow = useScrollEdges<HTMLDivElement>(value.filtersOpen);
  const set = (patch: Partial<BountyListControls>) => onChange({ ...value, ...patch });
  const activeFilters = value.reward === 'all' ? 0 : 1;
  return (
    <div data-region="bounty-controls" className={cn('flex min-w-0 flex-col gap-2', className)}>
      <div className="flex min-w-0 flex-col gap-2 lg:flex-row lg:items-center lg:justify-between lg:gap-3">
        <label htmlFor={searchId} className="sr-only">Search bounties</label>
        <div className="sl-field flex min-h-control-height-md w-full min-w-0 items-center gap-2 rounded-xs bg-surface-1 px-3 lg:w-[23.75rem]">
          <Search aria-hidden="true" className="size-icon-md shrink-0 text-text-muted" />
          <input
            id={searchId}
            type="search"
            value={value.query}
            onChange={event => set({ query: event.target.value })}
            placeholder="Search bounties"
            autoComplete="off"
            spellCheck={false}
            className="min-w-0 flex-1 bg-transparent text-base text-text placeholder:text-text-faint"
          />
        </div>
        <div ref={sortRow.ref} {...edgeFadeAttributes(sortRow)} className={cn('-mx-4 flex min-w-0 flex-wrap items-center gap-2 overflow-x-auto lg:flex-nowrap scrollbar-none px-4 lg:mx-0 lg:overflow-visible lg:px-0', edgeFadeClass)}>
          <div role="group" aria-label="Sort bounties" className="flex flex-wrap items-center gap-2 lg:flex-nowrap">
            {bountySortOptions.map(option => (
              <button
                key={option.id}
                type="button"
                aria-pressed={value.sort === option.id}
                data-sort={option.id}
                onClick={() => set({ sort: option.id })}
                className={cn(chip, value.sort === option.id ? chipOn : chipOff)}
              >
                {option.label}
              </button>
            ))}
          </div>
          <button
            type="button"
            aria-expanded={value.filtersOpen}
            aria-controls={filtersId}
            data-filters-toggle=""
            onClick={() => set({ filtersOpen: !value.filtersOpen })}
            className={cn(chip, activeFilters > 0 || value.filtersOpen ? 'border-surface-3 bg-surface-2 text-text' : chipOff)}
          >
            <SlidersHorizontal aria-hidden="true" className="size-icon-md" />
            <span>Filters</span>
            {activeFilters > 0 ? <span data-numeric className="inline-flex h-5 items-center rounded-pill bg-surface-3 px-1.5 text-xs tabular-nums">{activeFilters}</span> : null}
          </button>
          <SegmentedControl<BountyView>
            label="Bounty layout"
            value={value.view}
            onChange={view => set({ view })}
            size="md"
            className="hidden shrink-0 rounded-xs lg:inline-flex"
            options={[
              { value: 'list', label: <List aria-hidden="true" className="size-icon-md" />, ariaLabel: 'List' },
              { value: 'grid', label: <LayoutGrid aria-hidden="true" className="size-icon-md" />, ariaLabel: 'Grid' },
            ]}
          />
        </div>
      </div>
      {/* One row like the orders: on phones it scrolls sideways under the page padding, the icon in the row. */}
      <div ref={filterRow.ref} {...edgeFadeAttributes(filterRow)} id={filtersId} hidden={!value.filtersOpen} role="group" aria-label="Reward filter" className={cn('-mx-4 flex min-w-0 flex-nowrap items-center gap-2 overflow-x-auto scrollbar-none px-4 lg:mx-0 lg:overflow-visible lg:px-0', edgeFadeClass)}>
        <Coins aria-hidden="true" className="size-icon-md shrink-0 text-text-muted" />
        {bountyRewardFilters.map(option => (
          <button
            key={option.id}
            type="button"
            aria-pressed={value.reward === option.id}
            onClick={() => set({ reward: option.id })}
            className={cn(chip, 'min-h-control-height-sm', value.reward === option.id ? chipOn : chipOff)}
          >
            {option.label}
          </button>
        ))}
      </div>
    </div>
  );
}
