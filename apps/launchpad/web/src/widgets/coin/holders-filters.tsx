'use client';
import { useId, type ReactNode } from 'react';
import { Search } from 'lucide-react';
import { Chip } from '@/ui/primitives';
import { cn } from '@/lib/utils';
import { edgeFadeAttributes, edgeFadeClass, useScrollEdges } from '@/hooks/ui/use-scroll-edges';

export type HolderFilter = 'all' | 'in-profit' | 'at-a-loss';
export interface HolderSearch { query: string; filter: HolderFilter }

/**
 * One row: the filter chips at the left, the search field (28 px high) at the right. The profit filters
 * ("In profit", "At a loss") are left out until holder profit is served; `pnlReason` stays for callers.
 */
export default function HoldersFilters({ value, onChange, chips }: { value: HolderSearch; onChange: (next: HolderSearch) => void; pnlReason?: string; chips?: ReactNode }) {
  const inputId = useId();
  const row = useScrollEdges<HTMLDivElement>();
  return <div data-holders-filters className="flex min-w-0 flex-wrap items-center gap-2">
    <div ref={row.ref} {...edgeFadeAttributes(row)} role="group" aria-label="Holder filters" className={cn('scrollbar-none flex min-w-0 items-center gap-2 overflow-x-auto overflow-y-hidden', edgeFadeClass)}>
      <Chip pressed={value.filter === 'all'} onClick={() => onChange({ ...value, filter: 'all' })}>All</Chip>
      {chips}
    </div>
    <label htmlFor={inputId} className="sr-only">Search holders</label>
    <div className="sl-field ml-auto flex h-control-height-sm w-full items-center gap-2 rounded-xs bg-surface-2 px-2.5 sm:w-48">
      <Search aria-hidden="true" className="size-icon-sm shrink-0 text-text-muted" />
      <input
        id={inputId}
        type="search"
        value={value.query}
        onChange={event => onChange({ ...value, query: event.target.value })}
        placeholder="Search holder or wallet"
        autoComplete="off"
        spellCheck={false}
        className="min-w-0 flex-1 bg-transparent text-sm text-text outline-none placeholder:text-text-faint"
      />
    </div>
  </div>;
}
