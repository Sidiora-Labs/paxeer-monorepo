'use client';

import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';
import { ROLE_INK, ROLE_SOFT, type DiscRole } from './kit-styles';

// Kept apart from `identity.tsx` so the pieces that draw a disc (dialogs, sheets, notices) do not load the token
// icon catalogue and the network constants with it.

/* ------------------------------------------------------------------ tinted icon disc (6.35) */

const DISC_SIZE = {
  32: 'size-8 [&_svg]:size-4',
  40: 'size-10 [&_svg]:size-5',
  56: 'size-14 [&_svg]:size-8',
  80: 'size-20 [&_svg]:size-10',
  96: 'size-empty-disc [&_svg]:size-empty-glyph',
} as const;

export function IconDisc({
  role = 'accent',
  size = 40,
  children,
  className,
}: {
  role?: DiscRole;
  size?: 32 | 40 | 56 | 80 | 96;
  children: ReactNode;
  className?: string;
}) {
  return (
    <span
      aria-hidden="true"
      data-role={role}
      className={cn(
        'inline-flex shrink-0 items-center justify-center rounded-full',
        DISC_SIZE[size],
        ROLE_SOFT[role],
        ROLE_INK[role],
        className
      )}
    >
      {children}
    </span>
  );
}
