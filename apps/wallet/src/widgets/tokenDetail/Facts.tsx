'use client';

/** Label and value pairs of a token-page card, as one description list. */

import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';
import { Figure } from './Figure';

export interface Fact {
  label: ReactNode;
  value: ReactNode;
}

export function Facts({ facts, footnote }: { facts: readonly (Fact | false | null | undefined)[]; footnote?: string }) {
  const shown = facts.filter((fact): fact is Fact => Boolean(fact));
  return (
    <>
      <dl className="flex flex-col">
        {shown.map((fact, index) => (
          <div
            key={index}
            className={cn('flex min-h-control-md items-center justify-between gap-4', index > 0 && 'shadow-[inset_0_1px_0_var(--color-border-separator)]')}
          >
            <dt className="min-w-0 max-w-1/2 text-subhead text-pax-secondary [overflow-wrap:anywhere]">{fact.label}</dt>
            <dd className="flex min-w-0 flex-1 justify-end text-end text-subhead tabular-nums text-pax-primary">
              {/* A figure is fitted by the kit and compacted, never ended with "…". */}
              {typeof fact.value === 'string' ? <Figure role="fact" text={fact.value} className="text-end" /> : fact.value}
            </dd>
          </div>
        ))}
      </dl>
      {footnote && <p className="text-footnote text-pax-secondary">{footnote}</p>}
    </>
  );
}
