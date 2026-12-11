'use client';
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { tabIds } from '@/ui/primitives/controls';

export interface WordOption<T extends string> {
  value: T;
  label: ReactNode;
  /** Accessible name and hover text when `label` is a short form. */
  ariaLabel?: string;
}

/** Index of the next option for an arrow / Home / End key, or null for any other key. */
export function nextWordIndex(key: string, index: number, count: number): number | null {
  if (count === 0) return null;
  if (key === 'ArrowRight' || key === 'ArrowDown') return (index + 1) % count;
  if (key === 'ArrowLeft' || key === 'ArrowUp') return (index - 1 + count) % count;
  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;
  return null;
}

/** Which ends of a tab row have words past them: `start` once it is scrolled, `end` while more words sit to the right. */
export function scrollEdges(box: { scrollLeft: number; clientWidth: number; scrollWidth: number }): { start: boolean; end: boolean } {
  return { start: box.scrollLeft > 1, end: box.scrollLeft + box.clientWidth < box.scrollWidth - 1 };
}

/**
 * Props for a tab row's scroller: it scrolls sideways by touch, wheel and keyboard focus without a
 * scrollbar in any engine, and marks each edge with words past it for the soft fade in home.css.
 */
function useTabScroller<T extends HTMLElement>(count: number) {
  const ref = useRef<T | null>(null);
  const [edges, setEdges] = useState({ start: false, end: false });
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const measure = () => {
      const next = scrollEdges(element);
      setEdges(current => (current.start === next.start && current.end === next.end ? current : next));
    };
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
  }, [count]);
  return {
    ref,
    'data-tab-scroller': '',
    'data-fade-start': edges.start ? '' : undefined,
    'data-fade-end': edges.end ? '' : undefined,
  };
}

/**
 * A panel's tab row: plain words 28 px apart (14 px semibold), the chosen word in the primary role
 * with a 2 px underline as wide as the word sitting on the row's hairline rule, the others muted.
 * The roles and keys are those of the segmented control it replaces: a radiogroup of radios with a
 * roving tab stop, arrows / Home / End move and select. `trailing` sits at the row's right end.
 */
export function WordTabs<T extends string>({ label, options, value, onChange, trailing, className }: {
  label: string;
  options: WordOption<T>[];
  value: T;
  onChange(value: NoInfer<T>): void;
  trailing?: ReactNode;
  className?: string;
}) {
  const refs = useRef<Array<HTMLButtonElement | null>>([]);
  const scroller = useTabScroller<HTMLDivElement>(options.length);

  function onKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const next = nextWordIndex(event.key, index, options.length);
    if (next === null) return;
    event.preventDefault();
    onChange(options[next].value);
    refs.current[next]?.focus();
  }

  return (
    <div data-word-tabs="" className={cn('sl-hairline flex h-11 shrink-0 items-stretch gap-2 px-4', className)}>
      <div {...scroller} role="radiogroup" aria-label={label} className="scrollbar-none flex min-w-0 flex-1 items-stretch gap-7 overflow-x-auto overflow-y-hidden @max-column-icon:gap-4">
        {options.map((option, index) => {
          const selected = option.value === value;
          return (
            <button
              key={option.value}
              ref={element => { refs.current[index] = element; }}
              type="button"
              role="radio"
              aria-checked={selected}
              aria-label={option.ariaLabel}
              title={option.ariaLabel}
              tabIndex={selected ? 0 : -1}
              onClick={() => onChange(option.value)}
              onKeyDown={event => onKeyDown(event, index)}
              className={cn(
                'relative inline-flex shrink-0 items-center whitespace-nowrap text-base font-semibold transition-colors duration-base',
                selected ? 'text-text' : 'text-text-muted hover:text-text',
              )}
            >
              {option.label}
              {selected ? <span aria-hidden="true" data-word-underline="" className="absolute inset-x-0 -bottom-px h-0.5 rounded-pill bg-text" /> : null}
            </button>
          );
        })}
      </div>
      {trailing ? <div className="flex shrink-0 items-center">{trailing}</div> : null}
    </div>
  );
}

/**
 * The phone home's feed switch: three large words (20 px bold, 20 px apart), the chosen one primary,
 * the others muted, with no underline and no rule. Same roles and keys as the tab strip it replaces:
 * a tablist whose tabs point at `${idPrefix}-panel-${id}`, arrows / Home / End move and activate.
 */
export function FeedWords<T extends string>({ label, tabs, active, onChange, idPrefix, trailing }: {
  label: string;
  tabs: { id: T; label: string }[];
  active: T;
  onChange(id: NoInfer<T>): void;
  idPrefix: string;
  trailing?: ReactNode;
}) {
  const refs = useRef<Array<HTMLButtonElement | null>>([]);
  const scroller = useTabScroller<HTMLDivElement>(tabs.length);

  function onKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    if (event.key === 'ArrowUp' || event.key === 'ArrowDown') return;
    const next = nextWordIndex(event.key, index, tabs.length);
    if (next === null) return;
    event.preventDefault();
    refs.current[next]?.focus();
    onChange(tabs[next].id);
  }

  return (
    <div data-feed-words="" className="flex min-h-control-height-lg shrink-0 items-center gap-2 px-4">
      <div {...scroller} role="tablist" aria-label={label} className="scrollbar-none flex min-w-0 flex-1 items-center gap-5 overflow-x-auto overflow-y-hidden">
        {tabs.map((tab, index) => {
          const selected = tab.id === active;
          const ids = tabIds(idPrefix, tab.id);
          return (
            <button
              key={tab.id}
              ref={element => { refs.current[index] = element; }}
              id={ids.tab}
              type="button"
              role="tab"
              aria-selected={selected}
              aria-controls={ids.panel}
              tabIndex={selected ? 0 : -1}
              onClick={() => onChange(tab.id)}
              onKeyDown={event => onKeyDown(event, index)}
              className={cn('shrink-0 whitespace-nowrap text-lg font-bold transition-colors duration-base', selected ? 'text-text' : 'text-text-muted hover:text-text')}
            >
              {tab.label}
            </button>
          );
        })}
      </div>
      {trailing}
    </div>
  );
}
