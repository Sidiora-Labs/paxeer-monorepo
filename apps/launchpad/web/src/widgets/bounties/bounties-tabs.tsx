'use client';
import { useEffect, useState } from 'react';
import { cn } from '@/lib/utils';
import { UnderlineTabs, type TabItem } from '@/ui/primitives';
import { tabIds } from '@/ui/primitives/controls';
import type { BountyListState } from './bounties-contract';

export type BountyTab = BountyListState | 'mine';
export const bountyTabs: readonly BountyTab[] = ['open', 'reviewing', 'paid', 'mine'];
export const bountiesTabPrefix = 'bounties';

export interface BountyTabCopy { label: string; title: string; subtitle: string; empty: string }

export const bountyTabCopy: Record<BountyTab, BountyTabCopy> = {
  open: { label: 'Bounties', title: 'Open bounties', subtitle: 'Tasks taking submissions right now', empty: 'No open bounties yet' },
  reviewing: { label: 'Reviewing', title: 'Under review', subtitle: 'Submissions are closed, the creator is picking winners', empty: 'Nothing under review right now' },
  paid: { label: 'Paid', title: 'Paid out', subtitle: 'Bounties that paid their winners', empty: 'No bounties paid out yet' },
  mine: { label: 'Mine', title: 'Your bounties', subtitle: 'Bounties you created', empty: "You haven't created a bounty yet" },
};

export function isBountyTab(value: string | null | undefined): value is BountyTab {
  return typeof value === 'string' && (bountyTabs as readonly string[]).includes(value);
}

export interface CompleteList { complete: boolean; items: readonly unknown[] }

/**
 * Tab counts from real totals only: Bounties uses the IF_BOUNTIES_STATS open
 * count when served, else a complete open list; Paid and the active tab use a
 * complete list (every page loaded, no further cursor). Anything else shows no
 * badge rather than a partial number.
 */
export function bountyTabCounts(input: { statsOpenCount: number | null; open: CompleteList; paid: CompleteList; reviewing?: CompleteList; active: { tab: BountyTab; complete: boolean; count: number } }): Partial<Record<BountyTab, number>> {
  const result: Partial<Record<BountyTab, number>> = {};
  if (input.active.complete) result[input.active.tab] = input.active.count;
  if (input.paid.complete) result.paid = input.paid.items.length;
  if (input.reviewing?.complete) result.reviewing = input.reviewing.items.length;
  if (input.statsOpenCount !== null) result.open = input.statsOpenCount;
  else if (input.open.complete) result.open = input.open.items.length;
  return result;
}

export interface BountiesTabsProps {
  active: BountyTab;
  onChange(tab: BountyTab): void;
  /** Only real totals: a count is passed when the page is complete and has no further cursor. */
  counts?: Partial<Record<BountyTab, number>>;
  /**
   * No wallet connected: Mine shows the lock and the caller opens sign-in.
   * Arrow keys, Home and End only focus the locked tab; Enter, Space or a click open sign-in.
   */
  mineLocked?: boolean;
  className?: string;
}

/** Soft 32 px fades over the tab row's edges that have tabs past them (the row itself scrolls sideways). */
const fadeClass = {
  end: '[&>[role=tablist][data-fade-end]]:[mask-image:linear-gradient(to_right,var(--sl-scrim)_calc(100%-var(--sl-space-8)),transparent)]',
  start: '[&>[role=tablist][data-fade-start]]:[mask-image:linear-gradient(to_left,var(--sl-scrim)_calc(100%-var(--sl-space-8)),transparent)]',
  both: '[&>[role=tablist][data-fade-start][data-fade-end]]:[mask-image:linear-gradient(to_right,transparent,var(--sl-scrim)_var(--sl-space-8),var(--sl-scrim)_calc(100%-var(--sl-space-8)),transparent)]',
};

/**
 * Marks the tab row's edges that have tabs past them (`data-fade-start`, `data-fade-end` on the tablist),
 * kept current on scroll and resize, so a phone shows that "Mine" and the others are off screen.
 */
function useTabRowEdges() {
  const [edges, setEdges] = useState({ start: false, end: false });
  useEffect(() => {
    const list = document.getElementById(tabIds(bountiesTabPrefix, bountyTabs[0]).tab)?.parentElement;
    if (!list) return;
    const measure = () => {
      const next = { start: list.scrollLeft > 1, end: list.scrollLeft + list.clientWidth < list.scrollWidth - 1 };
      list.toggleAttribute('data-fade-start', next.start);
      list.toggleAttribute('data-fade-end', next.end);
      setEdges(current => (current.start === next.start && current.end === next.end ? current : next));
    };
    measure();
    list.addEventListener('scroll', measure, { passive: true });
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null;
    observer?.observe(list);
    window.addEventListener('resize', measure);
    return () => {
      list.removeEventListener('scroll', measure);
      observer?.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, []);
  return edges;
}

export function BountiesTabs({ active, onChange, counts = {}, mineLocked = false, className }: BountiesTabsProps) {
  const edges = useTabRowEdges();
  const tabs: TabItem<BountyTab>[] = bountyTabs.map(id => {
    const locked = id === 'mine' && mineLocked;
    return { id, label: bountyTabCopy[id].label, count: counts[id], locked, activateOnFocus: !locked };
  });
  const fade = edges.start && edges.end ? fadeClass.both : edges.end ? fadeClass.end : edges.start ? fadeClass.start : null;
  return <UnderlineTabs tabs={tabs} active={active} onChange={onChange} label="Bounty lists" idPrefix={bountiesTabPrefix} className={cn(fade, className)} />;
}
