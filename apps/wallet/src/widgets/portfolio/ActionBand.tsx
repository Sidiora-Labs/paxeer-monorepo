'use client';

/**
 * The one action band of the Wallet tab and the token page.
 *
 * Phone: round controls of 48 with a 13 label under each, evenly spread.
 * Desktop: pills of 44 with the label beside the icon; the primary action is filled.
 */

import type { ReactNode } from 'react';
import { SvgIcon } from '@/components/ui/SvgIcon';
import { cn } from '@/lib/cn';

/** The band's glyph: 24 in the phone's round control, 20 in a desktop pill. */
export function BandIcon({ name }: { name: string }) {
  return <SvgIcon name={name} className="size-icon-lg desktop:size-icon-md" />;
}

export interface BandAction {
  id: string;
  label: string;
  icon: ReactNode;
  onPress: () => void;
  /** Filled on the desktop. */
  primary?: boolean;
  disabled?: boolean;
}

export function ActionBand({
  actions,
  label,
  className,
  stretch = false,
  mark,
}: {
  actions: readonly BandAction[];
  /** Accessible name of the group. */
  label: string;
  className?: string;
  /** Desktop: the pills share the width evenly (the token page's balance card). */
  stretch?: boolean;
  /** Stable mark per action (`<mark>-<id>`), given only to the band that is shown. */
  mark?: string;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      data-action-band=""
      className={cn(
        // At large text the controls wrap to a second line rather than breaking a label inside a word.
        'flex flex-wrap justify-around gap-2 px-4',
        'desktop:flex-wrap desktop:justify-start desktop:px-0',
        stretch && 'desktop:flex-nowrap',
        className
      )}
    >
      {actions.map((action) => (
        <button
          key={action.id}
          type="button"
          onClick={action.onPress}
          disabled={action.disabled}
          aria-disabled={action.disabled || undefined}
          data-primary={action.primary ? '' : undefined}
          data-role={mark ? `${mark}-${action.id}` : undefined}
          className={cn(
            'group flex min-w-fit flex-1 basis-0 flex-col items-center gap-2 outline-none disabled:cursor-not-allowed',
            'desktop:h-hit desktop:flex-none desktop:basis-auto desktop:flex-row desktop:gap-2 desktop:rounded-full desktop:px-5',
            'desktop:bg-pax-container-high desktop:text-pax-primary desktop:transition-colors desktop:duration-fast',
            'desktop:hover:bg-pax-container-higher desktop:focus-visible:shadow-focus',
            action.primary && 'desktop:bg-pax-fill desktop:text-pax-on-fill desktop:hover:bg-pax-fill-pressed',
            stretch && 'desktop:min-w-0 desktop:flex-1 desktop:basis-0 desktop:justify-center desktop:px-3'
          )}
        >
          <span
            aria-hidden="true"
            className={cn(
              'flex size-control-lg items-center justify-center rounded-full bg-pax-container-high text-pax-action-text',
              'transition-colors duration-fast group-active:bg-pax-container-higher group-focus-visible:shadow-focus',
              'group-disabled:text-pax-disabled',
              'desktop:size-auto desktop:bg-transparent desktop:text-current desktop:group-focus-visible:shadow-none'
            )}
          >
            {action.icon}
          </span>
          <span
            className={cn(
              'max-w-full text-center text-footnote font-medium text-pax-primary group-disabled:text-pax-disabled',
              'desktop:whitespace-nowrap desktop:text-subhead desktop:font-semibold desktop:text-current'
            )}
          >
            {action.label}
          </span>
        </button>
      ))}
    </div>
  );
}
