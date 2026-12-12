'use client';
import { useRef, type HTMLAttributes, type KeyboardEvent, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
import { cn } from '@/lib/utils';
import { edgeFadeAttributes, edgeFadeClass, useScrollEdges } from '@/hooks/ui/use-scroll-edges';
import { DropdownMenu } from '@/ui/primitives';

/* ------------------------------------------------------------------ card */

type CardElement = 'section' | 'div' | 'aside';

export interface LeaderboardCardProps extends HTMLAttributes<HTMLElement> {
  /** md: 16px corners (competition, side list); sm: 12px corners (standings). */
  radius?: 'md' | 'sm';
  as?: CardElement;
  /** Classes for the outer frame (layout in the parent: margins, width). */
  frameClassName?: string;
  children?: ReactNode;
}

const frameRadius = { md: 'rounded-md', sm: 'rounded-sm' } as const;
const surfaceRadius = {
  md: 'rounded-[calc(var(--sl-radius-md)-var(--sl-edge-width))]',
  sm: 'rounded-[calc(var(--sl-radius-sm)-var(--sl-edge-width))]',
} as const;

/**
 * One card: the hairline edge is the frame's own surface step showing for one
 * edge width around the card surface, so the card needs no border or shadow.
 */
export function LeaderboardCard({ radius = 'md', as: Element = 'div', frameClassName, className, children, ...rest }: LeaderboardCardProps) {
  return (
    <div data-card={radius} className={cn('min-w-0 bg-surface-3 p-[var(--sl-edge-width)]', frameRadius[radius], frameClassName)}>
      <Element {...rest} className={cn('min-w-0 bg-surface-1', surfaceRadius[radius], className)}>
        {children}
      </Element>
    </div>
  );
}

/* ------------------------------------------------------------------ menu */

export interface MenuChoice<T extends string> {
  value: T;
  label: string;
}

export interface LeaderboardMenuProps<T extends string> {
  /** Spoken name of the choice, e.g. "Ranking window". */
  label: string;
  value: T;
  options: MenuChoice<T>[];
  onChange: (value: T) => void;
  /** Short trigger text per value; defaults to the option label. */
  short?: Partial<Record<T, string>>;
  align?: 'start' | 'end';
  className?: string;
}

/** Small edged menu (28px, 8px corners) built on the dropdown primitive; the chosen entry and a chevron show on the trigger. */
export function LeaderboardMenu<T extends string>({ label, value, options, onChange, short, align = 'end', className }: LeaderboardMenuProps<T>) {
  const chosen = options.find(option => option.value === value);
  return (
    <DropdownMenu
      label={`${label}: ${chosen?.label ?? ''}`}
      menuLabel={label}
      size="sm"
      align={align}
      className={className}
      triggerClassName="h-control-height-sm min-h-control-height-sm gap-1 rounded-xs px-2.5 py-0 text-sm font-semibold text-text shadow-[inset_0_0_0_var(--sl-edge-width)_var(--sl-surface-3)]"
      trigger={(
        <>
          <span className="whitespace-nowrap">{short?.[value] ?? chosen?.label}</span>
          <ChevronDown aria-hidden="true" className="size-icon-md text-text-muted" />
        </>
      )}
      items={options.map(option => ({ id: option.value, label: option.label, selected: option.value === value, onSelect: () => onChange(option.value) }))}
    />
  );
}

/* ----------------------------------------------------------------- chips */

export interface SectionChip<T extends string> {
  id: T;
  label: string;
}

export interface SectionChipsProps<T extends string> {
  tabs: SectionChip<T>[];
  active: T;
  onChange: (id: T) => void;
  label: string;
  idPrefix: string;
  className?: string;
}

/**
 * The screen's sections as chips (28px, 8px corners, 13px semibold). Roles and
 * keyboard stay those of tabs with manual activation: arrows, Home and End move
 * focus, Enter or Space chooses.
 */
export function SectionChips<T extends string>({ tabs, active, onChange, label, idPrefix, className }: SectionChipsProps<T>) {
  const refs = useRef<Array<HTMLButtonElement | null>>([]);
  const row = useScrollEdges<HTMLDivElement>(tabs.length);
  function onKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    let next: number | null = null;
    if (event.key === 'ArrowRight') next = (index + 1) % tabs.length;
    else if (event.key === 'ArrowLeft') next = (index - 1 + tabs.length) % tabs.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = tabs.length - 1;
    else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      onChange(tabs[index].id);
      return;
    }
    if (next === null) return;
    event.preventDefault();
    refs.current[next]?.focus();
    refs.current[next]?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }
  return (
    <div ref={row.ref} {...edgeFadeAttributes(row)} role="tablist" aria-label={label} className={cn('scrollbar-none -m-1 flex min-w-0 items-center gap-2 overflow-x-auto overflow-y-hidden p-1', edgeFadeClass, className)}>
      {tabs.map((tab, index) => {
        const selected = tab.id === active;
        return (
          <button
            key={tab.id}
            ref={element => { refs.current[index] = element; }}
            id={`${idPrefix}-tab-${tab.id}`}
            type="button"
            role="tab"
            aria-selected={selected}
            aria-controls={`${idPrefix}-panel-${tab.id}`}
            tabIndex={selected ? 0 : -1}
            onClick={() => onChange(tab.id)}
            onKeyDown={event => onKeyDown(event, index)}
            className={cn(
              'inline-flex h-control-height-sm shrink-0 items-center whitespace-nowrap rounded-xs px-3 text-sm font-semibold transition-colors duration-fast',
              selected ? 'bg-surface-2 text-text' : 'bg-surface-1 text-text-muted hover:bg-surface-2 hover:text-text'
            )}
          >
            {tab.label}
          </button>
        );
      })}
    </div>
  );
}
