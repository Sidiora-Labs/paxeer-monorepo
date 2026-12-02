'use client';

import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';

/**
 * Column of a Security page: 16 below the band, groups 24 apart, the bottom pad (with room for a pinned
 * action area when asked). On the desktop the pane or dialog supplies its own padding, so the column is
 * flush there. `fill` makes it a column of the page's full height.
 */
export function SecurityColumn({
  name,
  pinnedPad = false,
  fill = false,
  children,
}: {
  name: string;
  pinnedPad?: boolean;
  /** The column takes the page's full height (a step like Set PIN anchors its keypad at the foot). */
  fill?: boolean;
  children: ReactNode;
}) {
  return (
    <div
      data-security-page={name}
      className={cn(
        'flex flex-col gap-section px-gutter pt-gutter',
        fill && 'min-h-full flex-1',
        pinnedPad
          ? 'pb-[calc(env(safe-area-inset-bottom)+var(--size-button)+var(--space-gutter)*3)]'
          : 'pb-[calc(env(safe-area-inset-bottom)+var(--space-gutter))]',
        'desktop:px-0 desktop:pb-0'
      )}
    >
      {children}
    </div>
  );
}
