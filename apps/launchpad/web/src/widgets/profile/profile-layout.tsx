'use client';

import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

export interface ProfileLayoutProps {
  /** Left card: the person (banner, avatar, name, figures, actions, small cards). */
  person: ReactNode;
  /** Middle card: portfolio value, chart and the tabbed lists. */
  money: ReactNode;
  /** Right card: top trades (and the owner's account panel); omitted when absent. */
  right?: ReactNode;
  /** Accessible name of the right card. */
  rightLabel?: string;
  className?: string;
}

/** One step lighter than the page, a hairline edge, a 12 px radius, no shadow. */
const card = 'relative flex min-w-0 flex-col rounded-sm border border-surface-3 bg-surface-1';

// Keep the same space through session recovery, portfolio loading and the empty owner view.
export const ownerCardSizes = 'max-md:[&>[data-profile-col=person]]:min-h-[583px] max-md:[&>[data-profile-col=money]:not(:has([aria-controls$="-portfolio-chart"][aria-expanded=false]))]:min-h-[439px]';

/**
 * Profile cards: three columns (30 / 37 / 30) from xl, two between md and xl
 * (person left, money and the right card stacked on the right), and one column
 * on a phone in the order person, money, right card.
 */
export default function ProfileLayout({ person, money, right, rightLabel = 'Top trades', className }: ProfileLayoutProps) {
  const hasRight = right !== undefined && right !== null;
  return (
    <div className="w-full min-w-0 p-1.5">
      <div
        data-profile-layout
        className={cn(
          'grid w-full grid-cols-1 items-start gap-1.5',
          hasRight ? 'md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] md:grid-rows-[auto_1fr] xl:grid-cols-[minmax(0,30fr)_minmax(0,37fr)_minmax(0,30fr)] xl:grid-rows-1' : 'md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] xl:grid-cols-[minmax(0,30fr)_minmax(0,37fr)]',
          className,
        )}
      >
        <div data-profile-col="person" className={cn(card, 'md:col-start-1 md:row-start-1', hasRight && 'md:row-span-2 xl:row-span-1')}>{person}</div>
        <div data-profile-col="money" className={cn(card, 'md:col-start-2 md:row-start-1')}>{money}</div>
        {hasRight ? (
          <aside data-profile-col="right" aria-label={rightLabel} className={cn(card, 'gap-2 md:col-start-2 md:row-start-2 xl:col-start-3 xl:row-start-1')}>{right}</aside>
        ) : null}
      </div>
    </div>
  );
}
