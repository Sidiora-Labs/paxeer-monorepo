'use client';

/**
 * Titled inset group of compact fact rows (44): label 15 secondary at the start, value 15 strong at the end, an
 * optional info mark after the label and an optional trailing control (copy). With large text the value wraps under
 * the label instead of being pushed out of the group. Used by the swap review, the swap
 * result and the transaction detail.
 */
import type { ReactNode } from 'react';
import { Info } from 'lucide-react';
import { IconButton } from '@/components/ui';
import { TYPE } from '@/components/ui/kit-styles';
import { cn } from '@/lib/cn';

/** 6…4 short form of a hash. */
export function shortHash(hash: string): string {
  return hash.length > 12 ? `${hash.slice(0, 6)}\u2026${hash.slice(-4)}` : hash;
}

export interface Fact {
  label: string;
  value: ReactNode;
  tone?: 'warning' | 'danger' | 'success';
  mono?: boolean;
  info?: { label: string; onClick: () => void };
  trailing?: ReactNode;
}

const TONE = {
  warning: 'text-pax-warning',
  danger: 'text-pax-error',
  success: 'text-pax-success',
} as const;

export function FactsGroup({
  title,
  facts,
  className,
}: {
  title?: string;
  facts: readonly Fact[];
  className?: string;
}) {
  return (
    <section className={cn('w-full', className)}>
      {title && <h3 className={cn('mb-2 px-4 text-pax-subtle', TYPE.eyebrow)}>{title}</h3>}
      <dl
        data-ui="facts-group"
        className="flex flex-col gap-px overflow-hidden rounded-16 bg-pax-surface"
      >
        {facts.map((fact) => (
          <div
            key={fact.label}
            className={cn(
              'flex min-h-row-compact flex-wrap items-center justify-between gap-x-3 bg-pax-card pl-4',
              fact.trailing ? 'pr-1' : 'pr-4'
            )}
          >
            <dt className={cn('flex min-w-0 max-w-full items-center text-pax-subtle', TYPE.rowSub)}>
              {fact.label}
              {fact.info && (
                <IconButton
                  label={fact.info.label}
                  glyph={16}
                  onClick={fact.info.onClick}
                  className="-my-3 text-pax-mid"
                >
                  <Info aria-hidden="true" />
                </IconButton>
              )}
            </dt>
            <dd className="relative ml-auto flex min-w-0 max-w-full items-center justify-end gap-1">
              <span
                className={cn(
                  'min-w-0 truncate text-right tabular-nums',
                  TYPE.rowSubStrong,
                  fact.mono && 'font-mono',
                  fact.tone ? TONE[fact.tone] : 'text-pax-light'
                )}
              >
                {fact.value}
              </span>
              {fact.trailing}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
