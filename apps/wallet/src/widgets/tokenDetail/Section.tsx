'use client';

import { useId, type ReactNode } from 'react';
import { cn } from '@/lib/cn';

/**
 * A token-page card: inset 16 on the phone, radius of the card token, padding 16, gap 8,
 * a 17 semibold title with an optional trailing control.
 */
export function DetailSection({
  title,
  children,
  className,
  action,
}: {
  title: string;
  children: ReactNode;
  className?: string;
  action?: ReactNode;
}) {
  const id = useId();
  return (
    <section
      aria-labelledby={id}
      className={cn(
        'mx-4 flex min-w-0 flex-col gap-2 rounded-card bg-pax-card p-4 desktop:mx-0',
        className
      )}
    >
      <div className="flex min-h-control-sm min-w-0 flex-wrap items-center justify-between gap-2">
        <h2
          id={id}
          className="min-w-0 break-words text-title font-semibold text-pax-strong [overflow-wrap:anywhere]"
        >
          {title}
        </h2>
        {action}
      </div>
      {children}
    </section>
  );
}
