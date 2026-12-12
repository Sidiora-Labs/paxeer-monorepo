'use client';

import { ChevronDown, FileDown, LayoutGrid, ListFilter, Table2 } from 'lucide-react';
import { DropdownMenu, IconButton, SegmentedControl, SelectPill, type MenuItem } from '@/ui/primitives';
import { cn } from '@/lib/utils';
import { edgeFadeAttributes, edgeFadeClass, useScrollEdges } from '@/hooks/ui/use-scroll-edges';
import { UsdlBadge } from './holder-reward-token-card';
import { activeFilterCount, sortOptions, type HolderRewardsFilters, type HolderRewardsOrder, type HolderRewardsSortKey } from './holder-rewards-presentation';

export type HolderRewardsViewMode = 'table' | 'grid';

export interface HolderRewardsControlsProps {
  order: HolderRewardsOrder;
  onSortChange(key: HolderRewardsSortKey): void;
  view: HolderRewardsViewMode;
  onViewChange(view: HolderRewardsViewMode): void;
  filters: HolderRewardsFilters;
  onFiltersChange(filters: HolderRewardsFilters): void;
  /** Exports the rows currently shown; null disables the button (nothing loaded yet). */
  onExport: (() => void) | null;
}

export function filterMenuItems(filters: HolderRewardsFilters, onChange: (filters: HolderRewardsFilters) => void): MenuItem[] {
  return [
    { id: 'strategy-all', group: 'Fee strategy', label: 'All coins', selected: !filters.activeOnly, onSelect: () => onChange({ ...filters, activeOnly: false }) },
    { id: 'strategy-active', group: 'Fee strategy', label: 'Still paying holders', selected: filters.activeOnly, onSelect: () => onChange({ ...filters, activeOnly: true }) },
    { id: 'mcap-any', group: 'Market cap', label: 'Any', selected: !filters.pricedOnly, onSelect: () => onChange({ ...filters, pricedOnly: false }) },
    { id: 'mcap-priced', group: 'Market cap', label: 'Has a market cap', selected: filters.pricedOnly, onSelect: () => onChange({ ...filters, pricedOnly: true }) },
  ];
}

/** Rewards are paid in USDL only, so the pairing menu offers the one pair there is. */
export function pairMenuItems(): MenuItem[] {
  return [{ id: 'pair-usdl', group: 'Paired with', label: 'USDL', selected: true, onSelect: () => {} }];
}

/** Bordered 32 px menu trigger: hairline edge, 8 px corners, transparent fill, chevron at the end. */
const menuTrigger = 'h-8 min-h-8 shrink-0 whitespace-nowrap rounded-xs border border-surface-3 bg-transparent px-3 text-text';

/**
 * Sort and pairing menus on the left; the table and grid toggle, filters and CSV export on the right. Bordered
 * 32 px menus and squares on the canvas, no container. Below sm the row wraps instead of scrolling: sort (without
 * its visible "Sort by:" prefix) and pairing on the first row, the view toggle, filters and export on the second,
 * right aligned. From sm up it is one row.
 */
export default function HolderRewardsControls({ order, onSortChange, view, onViewChange, filters, onFiltersChange, onExport }: HolderRewardsControlsProps) {
  const active = activeFilterCount(filters);
  const row = useScrollEdges<HTMLDivElement>();
  return (
    <div ref={row.ref} {...edgeFadeAttributes(row)} role="toolbar" aria-label="List controls" className={cn('scrollbar-none relative flex min-w-0 flex-wrap items-center gap-2 sm:flex-nowrap sm:overflow-x-auto', edgeFadeClass)}>
      <SelectPill
        className="w-max max-w-full shrink-0 whitespace-nowrap sm:max-w-none max-sm:[&_label]:sr-only [&>.sl-field]:min-h-8 [&>.sl-field]:rounded-xs [&>.sl-field]:bg-transparent"
        label="Sort by"
        showLabel
        options={sortOptions.map(option => ({ value: option.value, label: option.label }))}
        value={order.key}
        onChange={onSortChange}
      />
      <DropdownMenu
        label="Paired with USDL"
        menuLabel="Paired with"
        size="sm"
        items={pairMenuItems()}
        triggerClassName={menuTrigger}
        trigger={(
          <>
            <span className="font-normal text-text-faint">Paired with</span>
            <UsdlBadge />
            <ChevronDown aria-hidden="true" className="size-icon-md text-text-muted" />
          </>
        )}
      />
      <div className="ml-auto flex shrink-0 items-center justify-end gap-2">
        <SegmentedControl
          label="View"
          value={view}
          onChange={onViewChange}
          className="gap-0 rounded-xs bg-surface-1 p-0 [&>button]:size-8 [&>button]:rounded-xs [&>button]:px-0 [&>button]:py-0"
          options={[
            { value: 'table', icon: <Table2 />, label: <span className="sr-only">Table</span>, ariaLabel: 'Table view' },
            { value: 'grid', icon: <LayoutGrid />, label: <span className="sr-only">Grid</span>, ariaLabel: 'Grid view' },
          ]}
        />
        <DropdownMenu
          label={active > 0 ? `Filters, ${active} active` : 'Filters'}
          menuLabel="Filters"
          align="end"
          size="sm"
          items={filterMenuItems(filters, onFiltersChange)}
          triggerClassName={menuTrigger}
          trigger={(
            <>
              <ListFilter aria-hidden="true" className="size-icon-md text-text-muted" />
              <span>Filters</span>
              {active > 0 ? <span data-numeric className="inline-flex size-4 items-center justify-center rounded-pill bg-accent text-2xs text-on-accent">{active}</span> : null}
              <ChevronDown aria-hidden="true" className="size-icon-md text-text-muted" />
            </>
          )}
        />
        <IconButton
          label="Download as CSV"
          icon={<FileDown />}
          variant="ghost"
          size="sm"
          className="h-8 w-8 rounded-xs border-surface-3 text-text-muted [&_svg]:size-icon-md"
          disabled={onExport === null}
          onClick={onExport ?? undefined}
        />
      </div>
    </div>
  );
}
