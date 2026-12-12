'use client';

import { cn } from '@/lib/utils';
import { ModalFrame, type ModalFrameProps } from './overlays';

/**
 * The one drag handle of every phone sheet: a 48 x 4 pill in the surface one step above
 * the sheet, 12 px below its top edge. Sheets that are bottom sheets at every width they
 * show at draw it always; the Sheet primitive, a centred dialog from md up, hides it there.
 */
export function SheetHandle({ phoneOnly = false }: { phoneOnly?: boolean }) {
  return (
    <span
      aria-hidden="true"
      data-slot="sheet-handle"
      data-sheet-handle=""
      className={cn(
        'mx-auto mt-3 block h-1 w-12 shrink-0 rounded-pill bg-surface-3',
        phoneOnly && 'md:hidden'
      )}
    />
  );
}

export function Sheet({ className, children, ...props }: ModalFrameProps) {
  return (
    <ModalFrame
      {...props}
      className={cn(
        // Below md the frame's own width cap and corners would beat the phone sheet rule, and so
        // would a caller's position utility: a top-layer dialog that is not fixed is placed against
        // the page, not the screen, and stops short of the screen's bottom edge.
        'sl-sheet sl-floating max-md:fixed max-md:max-w-full max-md:rounded-t-[var(--sl-radius-sheet)] max-md:rounded-b-none',
        className
      )}
      handle={<SheetHandle phoneOnly />}
    >
      {children}
    </ModalFrame>
  );
}
