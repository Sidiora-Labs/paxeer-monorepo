'use client';

import type { HTMLAttributes, ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';
import { cn } from '@/lib/cn';

/**
 * Row group of the discover, names and contacts views: one rounded card (r20, desktop r24) on the card surface,
 * rows of 56 (or 72 for two-line rows), hairlines that start after the leading media. The kit's `ListGroup`
 * still draws the earlier gap-separated group; these views use this one until the kit's group follows the
 * same recipe.
 */
export function RowGroup({
  label,
  children,
  className,
  title,
  surface = 'card',
}: {
  /** Accessible name of the list (when no visible title names it). */
  label?: string;
  /** Section title above the group (13 uppercase, muted). */
  title?: string;
  children: ReactNode;
  className?: string;
  /** `card` on a page; `raised` inside a sheet (the card colour would match the sheet). */
  surface?: 'card' | 'raised';
}) {
  return (
    <section className={cn('w-full', className)}>
      {title && (
        <h3 className="mb-2 px-gutter text-footnote font-semibold uppercase tracking-label text-pax-secondary">
          {title}
        </h3>
      )}
      <ul
        aria-label={label ?? title}
        className={cn(
          'overflow-hidden rounded-card',
          surface === 'raised' ? 'bg-pax-raised-card' : 'bg-pax-card'
        )}
      >
        {children}
      </ul>
    </section>
  );
}

/**
 * The hairline above a row's content part, drawn as a pseudo-element on the separator colour (the kit's way: no
 * edge utilities). The first row of a group draws none.
 */
const HAIRLINE_ABOVE =
  "relative before:pointer-events-none before:absolute before:inset-x-0 before:top-0 before:h-px before:bg-pax-separator before:content-['']";

export const ROW_HAIRLINE = `${HAIRLINE_ABOVE} group-first/row:before:hidden`;

/** The same hairline for rows that are direct children of their list (`first:` instead of the row group). */
export const ROW_HAIRLINE_FIRST = `${HAIRLINE_ABOVE} first:before:hidden`;

/** A hairline below (table header rows). */
export const HAIRLINE_BELOW =
  "relative after:pointer-events-none after:absolute after:inset-x-0 after:bottom-0 after:h-px after:bg-pax-separator after:content-['']";

type DataProps = { [key: `data-${string}`]: string | boolean | undefined };

/**
 * One row of a `RowGroup`. With `onClick` the whole row is one button; the hairline sits on the content part, so
 * it starts after the leading media.
 */
export function GroupRow({
  media,
  title,
  sub,
  trailing,
  chevron = false,
  onClick,
  label,
  tall = false,
  className,
  titleClassName,
  ...rest
}: {
  media?: ReactNode;
  title: ReactNode;
  sub?: ReactNode;
  trailing?: ReactNode;
  chevron?: boolean;
  onClick?: () => void;
  /** Accessible name of the row's button. */
  label?: string;
  tall?: boolean;
  className?: string;
  titleClassName?: string;
} & DataProps &
  Pick<HTMLAttributes<HTMLElement>, 'aria-current' | 'aria-label'>) {
  const body = (
    <>
      {media && <span className="flex shrink-0 items-center">{media}</span>}
      <span
        className={cn(
          'flex min-w-[50cqw] flex-1 flex-wrap items-center gap-x-3 self-stretch pr-gutter py-2',
          ROW_HAIRLINE
        )}
      >
        <span className="min-w-[50cqw] flex-1">
          <span
            className={cn(
              'block whitespace-normal break-words text-body text-pax-primary',
              titleClassName
            )}
          >
            {title}
          </span>
          {sub && (
            <span className="block whitespace-normal break-words text-footnote text-pax-secondary">
              {sub}
            </span>
          )}
        </span>
        {trailing && (
          <span className="ml-auto min-w-0 max-w-full [&>*]:max-w-full">{trailing}</span>
        )}
      </span>
      {chevron && (
        <ChevronRight
          aria-hidden="true"
          className="mr-gutter size-chevron shrink-0 text-pax-tertiary"
        />
      )}
    </>
  );
  const base = cn(
    '@container flex w-full flex-wrap items-center gap-x-3 pl-gutter text-left',
    tall ? 'min-h-row-tall' : 'min-h-row',
    className
  );
  return (
    <li className="group/row">
      {onClick ? (
        <button
          type="button"
          aria-label={label}
          onClick={onClick}
          className={cn(
            base,
            'outline-none transition-colors duration-fast active:bg-pax-state-pressed desktop:hover:bg-pax-state-hover',
            'kbd:focus-visible:shadow-focus-inset'
          )}
          {...rest}
        >
          {body}
        </button>
      ) : (
        <div className={base} {...rest}>
          {body}
        </div>
      )}
    </li>
  );
}
