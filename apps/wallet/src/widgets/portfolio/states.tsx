'use client';

/**
 * Region states of the Wallet tab and the token page: each region (total, tokens, chart,
 * activity) carries its own loading, empty, partial and unavailable form, so one failing
 * source never takes the whole page.
 */

import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';

/** A 32 ghost pill (Try again, Show more, View all, Manage tokens on the desktop). */
export function GhostPill({
  children,
  onClick,
  leading,
  className,
  ...rest
}: {
  children: ReactNode;
  onClick?: () => void;
  leading?: ReactNode;
  className?: string;
  'aria-expanded'?: boolean;
  'aria-haspopup'?: 'dialog';
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      {...rest}
      className={cn(
        'relative inline-flex h-control-sm shrink-0 items-center gap-1.5 rounded-full px-3 text-subhead font-semibold text-pax-action-text outline-none',
        // 44 hit area around the 32 pill.
        "before:absolute before:inset-x-0 before:-inset-y-1.5 before:content-['']",
        'transition-colors duration-fast hover:bg-pax-state-hover active:bg-pax-state-pressed focus-visible:shadow-focus',
        className
      )}
    >
      {leading}
      {children}
    </button>
  );
}

/** Empty or unavailable: one line in the region and at most one action; keeps the region's place. */
export function RegionMessage({
  text,
  tone = 'empty',
  action,
  className,
}: {
  text: string;
  tone?: 'empty' | 'unavailable';
  action?: { label: string; onPress: () => void };
  className?: string;
}) {
  return (
    <div
      role={tone === 'unavailable' ? 'alert' : undefined}
      data-region-state={tone}
      className={cn('flex min-h-row-tall flex-col items-center justify-center gap-2 px-4 py-4 text-center', className)}
    >
      <p className={cn('text-subhead', tone === 'unavailable' ? 'text-pax-primary' : 'text-pax-secondary')}>
        {tone === 'unavailable' && (
          <span aria-hidden="true" className="me-2 inline-block size-dot rounded-full bg-pax-danger align-middle" />
        )}
        {text}
      </p>
      {action && <GhostPill onClick={action.onPress}>{action.label}</GhostPill>}
    </div>
  );
}

/** Partial: the region still shows what it has; one line says what is missing, with a retry. */
export function RegionNote({
  text,
  action,
  className,
}: {
  text: string;
  action?: { label: string; onPress: () => void };
  className?: string;
}) {
  return (
    <div role="status" data-region-state="partial" className={cn('flex items-center gap-2 px-1', className)}>
      <span aria-hidden="true" className="size-dot shrink-0 rounded-full bg-pax-warning" />
      <p className="min-w-0 flex-1 text-footnote text-pax-secondary">{text}</p>
      {action && <GhostPill onClick={action.onPress}>{action.label}</GhostPill>}
    </div>
  );
}

/** Loading rows of a row group: the final row height, icon disc and two lines. */
export function SkeletonRows({ count, icon = 40 }: { count: number; icon?: 32 | 40 }) {
  return (
    <ul aria-hidden="true" data-region-state="loading">
      {Array.from({ length: count }, (_, index) => (
        <li key={index} className="flex h-row items-center gap-3 px-4">
          <span
            className={cn(
              'shrink-0 animate-pulse rounded-full bg-pax-container-high',
              icon === 40 ? 'size-icon-40' : 'size-icon-32'
            )}
          />
          <span className="flex flex-1 flex-col gap-2">
            <span className="h-3 w-1/3 animate-pulse rounded-full bg-pax-container-high" />
            <span className="h-3 w-1/5 animate-pulse rounded-full bg-pax-container-high" />
          </span>
          <span className="h-3 w-16 animate-pulse rounded-full bg-pax-container-high" />
        </li>
      ))}
    </ul>
  );
}
