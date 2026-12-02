'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, ChevronRight, ExternalLink } from 'lucide-react';
import { cn } from '@/lib/cn';
import { openExplorerPath, openExternalUrl } from '@/lib/security/navigation';
import { useShell } from '@/widgets/shell/useShell';
import { handPnsQuery } from '@/widgets/pns/handoff';
import type { DiscoverApp } from './discoverApps';
import { AppIcon } from './RankedTokenList';

/** Opens wallet pages through the shell and external apps in a new tab. */
export function useOpenApp(): (app: DiscoverApp) => void {
  const shell = useShell();
  return useCallback(
    (app: DiscoverApp) => {
      switch (app.target.kind) {
        case 'external':
          openExternalUrl(app.target.url);
          return;
        case 'explorer':
          openExplorerPath('');
          return;
        case 'names':
          handPnsQuery('', false);
          shell.push({ name: 'pns' });
          return;
        case 'surface':
          shell.openPage(app.target.href);
          return;
        default:
          return;
      }
    },
    [shell]
  );
}

/* ------------------------------------------------------------------ filter pill + popover menu */

export interface FilterOption<T extends string> {
  value: T;
  label: string;
  icon?: ReactNode;
}

/**
 * Filter pill (6.27) with a popover menu that holds a history entry `{overlay: id}`.
 * Kit gap (6.57): the kit menu manages its own open state and adds no history entry, so the popover is drawn here.
 */
export function FilterMenu<T extends string>({
  overlayId,
  label,
  text,
  options,
  value,
  onSelect,
  disabled = false,
  className,
}: {
  overlayId: string;
  /** Accessible name of the pill. */
  label: string;
  /** Visible pill text. */
  text: string;
  options: readonly FilterOption<T>[];
  value: T | null;
  onSelect: (value: T) => void;
  disabled?: boolean;
  className?: string;
}) {
  const shell = useShell();
  const open = shell.location.overlay === overlayId;
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const close = useRef<(() => void) | null>(null);
  const [place, setPlace] = useState<{ top: number; left: number } | null>(null);

  useEffect(() => {
    if (!open) {
      close.current = null;
      setPlace(null);
    }
  }, [open]);

  useLayoutEffect(() => {
    if (!open || !trigger.current) return;
    const rect = trigger.current.getBoundingClientRect();
    const width = Math.min(320, window.innerWidth - 32);
    const height = options.length * 52 + 8;
    setPlace({
      top: Math.max(16, Math.min(rect.bottom + 4, window.innerHeight - height - 16)),
      left: Math.max(16, Math.min(rect.left, window.innerWidth - width - 16)),
    });
  }, [open, options.length]);

  useEffect(() => {
    if (!open || !place) return;
    const items = panel.current?.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]');
    const selected = Array.from(items ?? []).find(
      (item) => item.getAttribute('aria-checked') === 'true'
    );
    (selected ?? items?.[0])?.focus();
  }, [open, place]);

  const dismiss = useCallback(() => {
    const done = close.current;
    close.current = null;
    if (done) done();
    else if (shell.location.overlay === overlayId) shell.pop();
    trigger.current?.focus();
  }, [shell, overlayId]);

  const choose = (next: T) => {
    dismiss();
    onSelect(next);
  };

  return (
    <>
      <button
        ref={trigger}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={label}
        disabled={disabled}
        onClick={() => {
          if (!open) close.current = shell.openOverlay(overlayId);
        }}
        className={cn('group inline-flex h-hit shrink-0 items-center outline-none', className)}
      >
        <span
          className={cn(
            'inline-flex h-control-sm items-center gap-2 rounded-full bg-pax-control px-3.5 text-subhead font-medium',
            'kbd:group-focus-visible:shadow-focus',
            disabled
              ? 'text-pax-disabled'
              : 'text-pax-primary group-active:bg-pax-state-pressed desktop:group-hover:bg-pax-state-hover'
          )}
        >
          {text}
          <ChevronDown aria-hidden="true" className="size-icon-xs" />
        </span>
      </button>
      {open &&
        place &&
        typeof document !== 'undefined' &&
        createPortal(
          <div data-discover-menu={overlayId}>
            <div
              aria-hidden="true"
              className="fixed inset-0 z-popover bg-pax-scrim desktop:bg-transparent"
              onClick={dismiss}
            />
            <div
              ref={panel}
              role="menu"
              aria-label={`${label} options`}
              style={{ top: place.top, left: place.left }}
              onKeyDown={(event) => {
                const items = Array.from(
                  event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]')
                );
                const index = items.indexOf(document.activeElement as HTMLButtonElement);
                if (event.key === 'Escape') {
                  event.preventDefault();
                  dismiss();
                } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                  event.preventDefault();
                  const step = event.key === 'ArrowDown' ? 1 : -1;
                  items[(index + step + items.length) % items.length]?.focus();
                } else if (event.key === 'Tab') {
                  dismiss();
                }
              }}
              className="fixed z-popover w-popover max-w-full overflow-hidden rounded-card bg-pax-raised-card py-1 text-pax-primary ring-1 ring-pax-separator"
            >
              {options.map((option) => {
                const selected = option.value === value;
                return (
                  <button
                    key={option.value}
                    type="button"
                    role="menuitemradio"
                    disabled={disabled}
                    aria-checked={selected}
                    onClick={() => choose(option.value)}
                    className="flex h-row-settings w-full items-center gap-3 px-gutter text-left text-body outline-none focus-visible:bg-pax-state-focus active:bg-pax-state-pressed desktop:hover:bg-pax-state-hover"
                  >
                    {option.icon && (
                      <span
                        aria-hidden="true"
                        className="inline-flex size-glyph shrink-0 text-pax-secondary [&_svg]:size-glyph"
                      >
                        {option.icon}
                      </span>
                    )}
                    <span className="min-w-0 flex-1 truncate">{option.label}</span>
                    {selected && (
                      <Check
                        aria-hidden="true"
                        className="size-glyph shrink-0 text-pax-action-text"
                      />
                    )}
                  </button>
                );
              })}
            </div>
          </div>,
          document.body
        )}
    </>
  );
}

/* ------------------------------------------------------------------ featured card */

/** Height of a featured slide: the row card height, within the 200 cap of featured artwork. */
const SLIDE_HEIGHT = 'h-[var(--size-card-row)]';

/** Featured app card (own markup inside a carousel card): one target labelled "Open <title>". */
export function FeaturedCard({
  app,
  index,
  count,
  onOpen,
}: {
  app: DiscoverApp;
  index: number;
  count: number;
  onOpen: (app: DiscoverApp) => void;
}) {
  return (
    <div
      role="group"
      aria-roledescription="slide"
      aria-label={`${index + 1} of ${count}`}
      className="flex min-h-[var(--size-card-row)]"
    >
      <button
        type="button"
        onClick={() => onOpen(app)}
        data-discover-app={app.id}
        aria-label={`Open ${app.title}`}
        className={cn(
          'flex size-full flex-col rounded-card bg-pax-card p-gutter text-left outline-none transition-colors duration-fast',
          'active:bg-pax-state-pressed desktop:hover:bg-pax-state-hover kbd:focus-visible:shadow-focus'
        )}
      >
        <span className="flex items-center gap-3">
          <AppIcon app={app} size={48} />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-body font-semibold text-pax-primary">
              {app.title}
            </span>
            <span className="block truncate text-footnote text-pax-secondary">{app.sub}</span>
          </span>
          <span
            aria-hidden="true"
            className="inline-flex h-control-sm shrink-0 items-center rounded-full bg-pax-control px-4 text-subhead font-semibold text-pax-primary"
          >
            Open
            {app.leaves ? (
              <ExternalLink className="ml-2 size-chevron" />
            ) : (
              <ChevronRight className="ml-2 size-chevron" />
            )}
          </span>
        </span>
        {app.about && <span className="mt-3 text-callout text-pax-secondary">{app.about}</span>}
      </button>
    </div>
  );
}

/** Image slide: no text, not focusable; a load failure leaves the card fill only. */
export function ImageSlide({
  src,
  alt,
  index,
  count,
}: {
  src: string;
  alt: string;
  index: number;
  count: number;
}) {
  const [failed, setFailed] = useState(false);
  return (
    <div
      role="group"
      aria-roledescription="slide"
      aria-label={`${index + 1} of ${count}`}
      className={cn(SLIDE_HEIGHT, 'overflow-hidden rounded-card bg-pax-card')}
    >
      {!failed && (
        <img
          src={src}
          alt={alt}
          draggable={false}
          onError={() => setFailed(true)}
          className="size-full object-cover"
        />
      )}
    </div>
  );
}
