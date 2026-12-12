'use client';
import { useRef, type KeyboardEvent, type ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { UnderlineTabs } from '@/ui/primitives';

export type CalloutFeedKind = 'hot' | 'latest' | 'coin';

export const feedTitles: Record<CalloutFeedKind, string> = {
  hot: 'Hot callouts',
  latest: 'Latest callouts',
  coin: 'This coin',
};

export interface FeedSelectorProps {
  value: CalloutFeedKind;
  onChange: (value: CalloutFeedKind) => void;
  /** Whether the "This coin" feed is offered (only on a coin page). */
  coinAvailable: boolean;
  /** Shared id prefix so the feed list can name its tab (`${idPrefix}-panel-${value}`). */
  idPrefix?: string;
  /** Drawn at the right end of the head row (a two-way choice). */
  trailing?: ReactNode;
  className?: string;
}

/**
 * The feed's head row: the feeds as plain words 12 px apart, the chosen one in primary text with a
 * 2 px underline on a full-width hairline rule, and an optional choice at the right. At the calls
 * column's desktop width the three words fit; a narrower column scrolls them with an edge fade.
 */
export function FeedSelector({ value, onChange, coinAvailable, idPrefix, trailing, className }: FeedSelectorProps) {
  const kinds: CalloutFeedKind[] = coinAvailable ? ['hot', 'latest', 'coin'] : ['hot', 'latest'];
  return (
    <UnderlineTabs
      label="Callout feeds"
      tabs={kinds.map(kind => ({ id: kind, label: <span className="font-semibold">{feedTitles[kind]}</span> }))}
      active={value}
      onChange={onChange}
      idPrefix={idPrefix}
      trailing={trailing}
      words
      className={className}
    />
  );
}

export interface FeedChoiceOption<T extends string> { value: T; label: string; ariaLabel?: string }

export interface FeedChoiceChipsProps<T extends string> {
  label: string;
  options: readonly FeedChoiceOption<T>[];
  value: T;
  onChange: (value: T) => void;
  className?: string;
}

/**
 * A two-way choice at the right of a feed's head row, as chips: 28 px high, 8 px radius, 8 px
 * apart, filled one step lighter than the card; the chosen chip one more step with primary text.
 */
export function FeedChoiceChips<T extends string>({ label, options, value, onChange, className }: FeedChoiceChipsProps<T>) {
  const refs = useRef<Array<HTMLButtonElement | null>>([]);
  function onKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const delta = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 0;
    if (delta === 0) return;
    event.preventDefault();
    const next = (index + delta + options.length) % options.length;
    onChange(options[next].value);
    refs.current[next]?.focus();
  }
  return (
    <div role="radiogroup" aria-label={label} className={cn('flex shrink-0 items-center gap-2', className)}>
      {options.map((option, index) => {
        const selected = option.value === value;
        return (
          <button
            key={option.value}
            ref={node => { refs.current[index] = node; }}
            type="button"
            role="radio"
            aria-checked={selected}
            aria-label={option.ariaLabel}
            tabIndex={selected ? 0 : -1}
            onClick={() => onChange(option.value)}
            onKeyDown={event => onKeyDown(event, index)}
            className={cn(
              'inline-flex h-control-height-sm items-center justify-center whitespace-nowrap rounded-xs px-3 text-sm font-semibold transition-colors duration-fast',
              selected ? 'bg-surface-3 text-text' : 'bg-surface-2 text-text-muted hover:bg-surface-hover hover:text-text',
            )}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
