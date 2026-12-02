'use client';

import { type ReactNode, useId, useState } from 'react';
import { AlertCircle, Info } from 'lucide-react';
import { cn } from '@/lib/cn';
import { FOCUS, TYPE } from './kit-styles';
import { Button, Dialog } from './primitives';

/* ------------------------------------------------------------------ card template (B-15, K-7) */

/**
 * Card template: 16 from the page edges, radius 20, padding 16, gap 8; a 17 semibold title with an optional info
 * control and a trailing slot. Inside a sheet it takes the raised card.
 */
export function Card({
  title,
  info,
  trailing,
  surface = 'card',
  inset = true,
  children,
  className,
  ...data
}: {
  title?: ReactNode;
  /** An `InfoButton` placed after the title. */
  info?: ReactNode;
  /** A control at the end of the title row ("See all"). */
  trailing?: ReactNode;
  surface?: 'card' | 'raised';
  /** Keep the 16 page margin (false inside a column that already has it). */
  inset?: boolean;
  children?: ReactNode;
  className?: string;
} & { [key: `data-${string}`]: string | undefined }) {
  const titleId = useId();
  return (
    <section
      data-ui="card"
      aria-labelledby={title ? titleId : undefined}
      className={cn(
        'flex min-w-0 flex-col gap-2 rounded-card p-4',
        surface === 'raised' ? 'bg-pax-raised-card' : 'bg-pax-card',
        inset && 'mx-4',
        className
      )}
      {...data}
    >
      {(title || trailing) && (
        <div className="flex min-h-hit flex-wrap items-center gap-x-2 -my-2">
          {title && (
            <h2 id={titleId} className={cn('min-w-0 break-words text-pax-primary', TYPE.title)}>
              {title}
            </h2>
          )}
          {info}
          {trailing && <div className="ml-auto flex shrink-0 items-center">{trailing}</div>}
        </div>
      )}
      {children}
    </section>
  );
}

/* ------------------------------------------------------------------ info control (B-16, K-18, K-27) */

/**
 * Info control: a 20 glyph in a 44 target that opens a 300 dialog with one Close. `partial` adds the 8 warning
 * dot (the figure it explains is partial).
 */
export function InfoButton({
  label,
  title,
  children,
  partial = false,
  closeLabel = 'Close',
  className,
}: {
  /** Accessible name of the control ("About this figure"). */
  label: string;
  /** Title of the dialog. */
  title: string;
  /** Body of the dialog. */
  children: ReactNode;
  partial?: boolean;
  closeLabel?: string;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        data-ui="info"
        aria-label={label}
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
        className={cn(
          'relative -m-3 inline-flex size-hit shrink-0 items-center justify-center rounded-full text-pax-tertiary active:bg-pax-state-pressed [&_svg]:size-icon-sm',
          FOCUS,
          className
        )}
      >
        <Info aria-hidden="true" />
        {partial && (
          <span
            aria-hidden="true"
            data-partial="true"
            className="absolute right-2.5 top-2.5 size-dot rounded-full bg-pax-warning"
          />
        )}
      </button>
      <Dialog open={open} onClose={() => setOpen(false)} title={title}>
        <div className={cn('text-pax-secondary', TYPE.subhead)}>{children}</div>
        <Button size="block" variant="secondary" className="mt-6" onClick={() => setOpen(false)}>
          {closeLabel}
        </Button>
      </Dialog>
    </>
  );
}

/* ------------------------------------------------------------------ region states (B-17, K-20, K-28) */

/**
 * State of one region of a page (a card, a list): `empty` is one 15 secondary sentence in its place;
 * `unavailable` names the source with a destructive glyph and offers "Try again". The rest of the page stays.
 */
export function RegionState({
  kind,
  children,
  source,
  onRetry,
  retryLabel = 'Try again',
  retrying = false,
  className,
}: {
  kind: 'empty' | 'unavailable';
  /** The sentence ("No activity yet", "Prices are unavailable"). */
  children: ReactNode;
  /** Unavailable: the name of the source that failed. */
  source?: ReactNode;
  onRetry?: () => void;
  retryLabel?: string;
  retrying?: boolean;
  className?: string;
}) {
  if (kind === 'empty') {
    return (
      <p data-ui="region-state" data-kind="empty" className={cn('px-4 py-6 text-center text-pax-secondary', TYPE.subhead, className)}>
        {children}
      </p>
    );
  }
  return (
    <div
      role="status"
      data-ui="region-state"
      data-kind="unavailable"
      className={cn('flex flex-col items-center gap-2 px-4 py-6 text-center', className)}
    >
      <AlertCircle aria-hidden="true" className="size-glyph text-pax-danger" />
      <p className={cn('text-pax-primary', TYPE.subhead)}>{children}</p>
      {source && <p className={cn('text-pax-secondary', TYPE.footnote)}>{source}</p>}
      {onRetry && (
        <Button variant="text" loading={retrying} onClick={onRetry}>
          {retryLabel}
        </Button>
      )}
    </div>
  );
}
