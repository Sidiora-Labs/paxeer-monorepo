'use client';

/**
 * Two columns of a wide page: the main column takes the rest, the side column 396 or 480.
 * Below 1024 wide they reflow once into one column (the side first when `sideFirstBelowSplit`,
 * for a page whose side column is its main action, such as the swap form).
 * `sideFirstInDom` puts the side column first in the document and the keyboard order; where it
 * shows on screen does not change (grid placement, not document order).
 */
import type { CSSProperties, ReactNode } from 'react';
import { cn } from '@/lib/cn';
import { DESKTOP_VAR } from './presentation';

export function TwoColumn(p: {
  main: ReactNode;
  side: ReactNode;
  sideWidth?: 396 | 480;
  gap?: 32 | 48;
  sideFirstBelowSplit?: boolean;
  sideFirstInDom?: boolean;
}): JSX.Element {
  const sideWidth = p.sideWidth ?? 396;
  const style = { '--two-column-side': DESKTOP_VAR.side[sideWidth] } as CSSProperties;
  const sideFirst = Boolean(p.sideFirstBelowSplit);
  const main = (
    <div
      key="main"
      data-column="main"
      className={cn(
        'min-w-0 lg:col-start-1 lg:row-start-1',
        sideFirst ? 'order-2' : 'order-1',
        'lg:order-none'
      )}
    >
      {p.main}
    </div>
  );
  const side = (
    <div
      key="side"
      data-column="side"
      className={cn(
        'min-w-0 lg:col-start-2 lg:row-start-1',
        sideFirst ? 'order-1' : 'order-2',
        'lg:order-none'
      )}
    >
      {p.side}
    </div>
  );
  return (
    <div
      data-two-column=""
      data-side-width={sideWidth}
      className={cn(
        'grid min-w-0 grid-cols-1 gap-6',
        p.gap === 48 ? 'lg:gap-column-gap' : 'lg:gap-gutter-desktop xl:gap-column-gap',
        'lg:grid-cols-[minmax(0,1fr)_var(--two-column-side)] lg:items-start'
      )}
      style={style}
    >
      {p.sideFirstInDom ? [side, main] : [main, side]}
    </div>
  );
}
