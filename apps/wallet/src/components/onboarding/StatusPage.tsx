import type { ReactNode } from 'react';
import { IconDisc } from '@/components/ui/identity';
import type { DiscRole } from '@/components/ui/kit-styles';
import { cn } from '@/lib/cn';

/**
 * A status page outside the shell in the page empty-state form: a 96 disc with a 48 glyph, a 17 title, a
 * 17 muted sentence of at most 320 and one inline action. Phone: the group sits at 40 % of the viewport
 * height on the raised surface. Desktop: the same group in a centred card of 420 on the page surface.
 * Used by the auth callback (loading and failure) and the offline fallback. Renders without providers.
 */
export function StatusPage({
  view,
  role = 'accent',
  glyph,
  title,
  titleRef,
  message,
  messageRole,
  action,
  busy = false,
}: {
  view: string;
  /** Tone of the disc. */
  role?: DiscRole;
  /** The glyph inside the disc (drawn at 48), or a spinner while the page waits. */
  glyph: ReactNode;
  title: string;
  /** Receives the title, which takes focus (for an announcement) without drawing a ring. */
  titleRef?: (element: HTMLHeadingElement | null) => void;
  message?: ReactNode;
  messageRole?: 'alert';
  /** One inline action (a 52 fill button on the phone, 48 on desktop). */
  action?: ReactNode;
  busy?: boolean;
}) {
  return (
    <main
      data-view={view}
      aria-busy={busy || undefined}
      className={cn(
        'relative mx-auto min-h-dvh w-full max-w-column bg-pax-surface text-pax-primary',
        'desktop:flex desktop:max-w-none desktop:items-center desktop:justify-center desktop:bg-pax-page desktop:px-4'
      )}
    >
      <div
        data-slot="status-card"
        className={cn(
          'flex flex-col items-center px-4 pt-[calc(40dvh_-_var(--size-empty-disc)_/_2)] text-center',
          'desktop:w-full desktop:max-w-form-narrow desktop:rounded-card desktop:bg-pax-card desktop:p-6 desktop:pt-10'
        )}
      >
        <span data-slot="status-disc" className="inline-flex">
          <IconDisc role={role} size={96}>
            {glyph}
          </IconDisc>
        </span>
        <h1
          ref={titleRef}
          tabIndex={titleRef ? -1 : undefined}
          // The heading takes focus only so a screen reader announces it; it is not a control, so no ring.
          className="mt-6 text-title font-semibold text-pax-strong focus:outline-none focus-visible:outline-none"
        >
          {title}
        </h1>
        {message && (
          <p role={messageRole} className="mt-2 max-w-copy-320 text-body text-pax-secondary">
            {message}
          </p>
        )}
        {action && <div className="mt-6 w-full max-w-copy-320 desktop:max-w-none">{action}</div>}
      </div>
    </main>
  );
}
