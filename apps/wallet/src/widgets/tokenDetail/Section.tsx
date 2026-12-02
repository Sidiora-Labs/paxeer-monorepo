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
        'mx-4 flex flex-col gap-2 overflow-hidden rounded-card bg-pax-card p-4 desktop:mx-0',
        className
      )}
    >
      <div className="flex min-h-control-sm items-center justify-between gap-2">
        <h2 id={id} className="text-title font-semibold text-pax-strong">
          {title}
        </h2>
        {action}
      </div>
      {children}
    </section>
  );
}
