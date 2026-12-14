'use client';
import type { KeyboardEvent, ReactNode } from 'react';
import { Columns3, LayoutGrid, ListFilter, Rows3 } from 'lucide-react';
import { changeWindows, type ChangeWindow } from '@/core/market/pool-stats-display';
import { cn } from '@/lib/utils';
import { SelectPill } from '@/ui/primitives';
import type { ViewMode } from './column-settings';

export interface ExploreToolbarProps {
  /** Left slot: preset tabs on /explore, a heading or count on /watchlist. */
  leading?: ReactNode;
  filterOpen: boolean;
  filterCount: number;
  filterPanelId: string;
  onToggleFilter: () => void;
  view: ViewMode;
  onViewChange: (view: ViewMode) => void;
  settingsOpen: boolean;
  settingsPanelId: string;
  onToggleSettings: () => void;
  /** Statistics window the period columns show (the home trending panel's 5m / 1h / 6h / 24h windows). */
  period?: ChangeWindow;
  onPeriodChange?: (period: ChangeWindow) => void;
}

/* 28 px controls with an 8 px radius on a surface one step above the page; the chosen one a step lighter. */
const toolClass = 'relative inline-flex border size-control-height-sm shrink-0 items-center justify-center rounded-xs text-text-muted transition-colors duration-fast hover:bg-surface-hover hover:text-text focus-visible:outline-2 focus-visible:outline-focus [&_svg]:size-icon-md';
const chipClass = 'inline-flex h-control-height-sm shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-xs border px-2.5 text-sm font-semibold transition-colors duration-fast hover:bg-surface-hover hover:text-text focus-visible:outline-2 focus-visible:outline-focus [&_svg]:size-icon-md';
const toolPressed = 'border-transparent bg-surface-3 text-text';
const toolIdle = 'border-transparent bg-surface-2 text-text-muted';

const navigationKeys = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'];

/** Arrow keys, Home and End move the choice within a radio group and focus the chosen radio. */
function radioKeys<T extends string>(values: readonly T[], current: T, choose: (value: T) => void) {
  return (event: KeyboardEvent<HTMLButtonElement>) => {
    if (!navigationKeys.includes(event.key)) return;
    event.preventDefault();
    const index = values.indexOf(current);
    const step = event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 1;
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? values.length - 1 : (index + step + values.length) % values.length;
    choose(values[next]);
    event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="radio"]')[next]?.focus();
  };
}

const periodOptions = changeWindows.map(value => ({ value, text: value, label: value }));

/** Tabs on the left over a hairline rule; period chips, filter, layout and column controls on the right. */
export function ExploreToolbar({ leading, filterOpen, filterCount, filterPanelId, onToggleFilter, view, onViewChange, settingsOpen, settingsPanelId, onToggleSettings, period, onPeriodChange }: ExploreToolbarProps) {
  const layouts = ['grid', 'table'] as const;
  return (
    <div data-explore-toolbar="" className="relative flex min-w-0 flex-wrap items-center gap-2 md:min-h-10">
      <div className="flex min-w-max flex-1 self-stretch empty:hidden">{leading}</div>
      <div data-explore-controls="" className="ms-auto flex shrink-0 items-center gap-2 md:gap-2">
        {period && onPeriodChange ? (
          <>
            <div role="radiogroup" aria-label="Period" className="hidden items-center gap-2 md:flex">
              {changeWindows.map(value => (
                <button key={value} type="button" role="radio" aria-checked={period === value} tabIndex={period === value ? 0 : -1}
                  onClick={() => onPeriodChange(value)}
                  onKeyDown={radioKeys(changeWindows, period, onPeriodChange)}
                  className={cn(chipClass, 'px-2', period === value ? toolPressed : toolIdle)}>
                  {value}
                </button>
              ))}
            </div>
            <div className="md:hidden">
              <SelectPill label="Period" options={periodOptions} value={period} onChange={onPeriodChange} size="sm" compact className="h-control-height-sm rounded-xs bg-surface-2 [&_select::picker-icon]:block" />
            </div>
          </>
        ) : null}
        <button
          type="button"
          aria-label={filterCount > 0 ? `Filter, ${filterCount} active` : 'Filter'}
          title="Filter"
          aria-expanded={filterOpen}
          aria-controls={filterPanelId}
          aria-pressed={filterCount > 0 || undefined}
          onClick={onToggleFilter}
          className={cn(toolClass, filterOpen || filterCount > 0 ? toolPressed : toolIdle)}
        >
          <ListFilter aria-hidden="true" />
          {filterCount > 0 ? (
            <span aria-hidden="true" data-numeric className="absolute -right-1 -top-1 inline-flex h-4 min-w-4 items-center justify-center rounded-pill bg-accent px-1 text-2xs font-bold tabular-nums text-on-accent">{filterCount}</span>
          ) : null}
        </button>
        <div role="radiogroup" aria-label="Layout" className="inline-flex items-center rounded-xs bg-surface-2">
          {([{ value: 'grid', label: 'Grid', Icon: LayoutGrid }, { value: 'table', label: 'Table', Icon: Rows3 }] as const).map(({ value, label, Icon }) => (
            <button key={value} type="button" role="radio" aria-label={label} title={label}
              aria-checked={view === value} tabIndex={view === value ? 0 : -1}
              onClick={() => onViewChange(value)}
              onKeyDown={radioKeys(layouts, view, onViewChange)}
              className={cn(chipClass, 'w-control-height-sm px-0 md:w-auto md:px-2.5', view === value ? toolPressed : 'border-transparent text-text-muted')}>
              <Icon aria-hidden="true" />
              <span className="hidden md:inline">{label}</span>
            </button>
          ))}
        </div>
        <button
          type="button"
          aria-label="Column settings"
          title="Column settings"
          aria-pressed={settingsOpen}
          aria-expanded={settingsOpen}
          aria-controls={settingsPanelId}
          onClick={onToggleSettings}
          className={cn(toolClass, settingsOpen ? toolPressed : toolIdle)}
        >
          <Columns3 aria-hidden="true" />
        </button>
      </div>
      {/* The hairline rule under the whole row; the chosen tab's underline sits on it. */}
      <span aria-hidden="true" data-tab-rule="" className="pointer-events-none absolute inset-x-0 bottom-0 hidden h-px bg-surface-3 md:block" />
    </div>
  );
}
