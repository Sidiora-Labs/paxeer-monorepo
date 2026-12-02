'use client';

/** Label and value pairs of a token-page card, as one description list. */

import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';

export interface Fact {
  label: ReactNode;
  value: ReactNode;
}

export function Facts({
  facts,
  footnote,
}: {
  facts: readonly (Fact | false | null | undefined)[];
  footnote?: string;
}) {
  const shown = facts.filter((fact): fact is Fact => Boolean(fact));
  return (
    <>
      <dl className="flex flex-col">
        {shown.map((fact, index) => (
          <div
            key={index}
            className={cn(
              'flex min-h-control-md flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2',
              index > 0 && 'shadow-[inset_0_1px_0_var(--color-border-separator)]'
            )}
          >
            <dt className="min-w-0 flex-1 basis-32 text-subhead text-pax-secondary [overflow-wrap:anywhere]">
              {fact.label}
            </dt>
            <dd className="min-w-0 flex-1 basis-32 break-words text-end text-subhead tabular-nums text-pax-primary [overflow-wrap:anywhere]">
              <span data-role="fact">{fact.value}</span>
            </dd>
          </div>
        ))}
      </dl>
      {footnote && <p className="text-footnote text-pax-secondary">{footnote}</p>}
    </>
  );
}
