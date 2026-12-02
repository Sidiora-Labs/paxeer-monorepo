'use client';

/**
 * Titled inset group of compact fact rows (44): label 15 secondary at the start, value 15 strong at the end, an
 * optional info mark after the label and an optional trailing control (copy). With large text the value wraps under
 * the label instead of being pushed out of the group. Used by the swap review, the swap
 * result and the transaction detail.
 */
import type { ReactNode } from 'react';
import { FactsCard } from '@/components/ui';
import { shortForm, TYPE } from '@/components/ui/kit-styles';
import { cn } from '@/lib/cn';

export const shortHash = shortForm;

export interface Fact {
  label: string;
  value: ReactNode;
  tone?: 'warning' | 'danger' | 'success';
  mono?: boolean;
  info?: { label: string; onClick: () => void };
  trailing?: ReactNode;
}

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
    <section data-ui="facts-group" className={cn('w-full', className)}>
      {title && <h3 className={cn('mb-2 px-4 text-pax-secondary', TYPE.eyebrow)}>{title}</h3>}
      <FactsCard
        rows={facts.map((fact) => ({
          label: fact.label,
          info: fact.info,
          emphasis: true,
          tone: fact.tone === 'success' ? undefined : fact.tone,
          value: (
            <span className="relative ml-auto flex min-w-0 max-w-full flex-wrap items-center justify-end gap-1">
              <span
                className={cn(
                  'min-w-0 break-words text-right tabular-nums',
                  fact.mono && 'font-mono',
                  fact.tone === 'success' && 'text-pax-success'
                )}
              >
                {fact.value}
              </span>
              {fact.trailing}
            </span>
          ),
        }))}
      />
    </section>
  );
}
