'use client';

import { cn } from '@/lib/utils';
import { ModalFrame, type ModalFrameProps } from './overlays';

export function Sheet({ className, children, ...props }: ModalFrameProps) {
  return (
    <ModalFrame
      {...props}
      className={cn('sl-sheet sl-floating', className)}
      handle={
        <span
          aria-hidden="true"
          data-slot="sheet-handle"
          className="mx-auto mt-2 block h-1 w-8 shrink-0 rounded-pill bg-text-faint md:hidden"
        />
      }
    >
      {children}
    </ModalFrame>
  );
}
