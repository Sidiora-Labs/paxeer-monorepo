'use client';

import { useCallback, useEffect, useRef, type ReactNode } from 'react';
import { AlertTriangle } from 'lucide-react';
import { Avatar, Skeleton } from '@/components/ui';
import { cn } from '@/lib/cn';
import { ShellPinnedActions } from '@/widgets/shell/ShellPinnedActions';
import { useShell } from '@/widgets/shell/useShell';
import { nameInitials } from './namesController';

/** A sheet of this flow kept in history as a shell overlay: open, show and hide. */
export function useNamesOverlay(id: string) {
  const shell = useShell();
  const open = shell.location.overlay === id;
  const close = useRef<(() => void) | null>(null);
  const release = useRef<(() => void) | null>(null);
  const { hold } = shell;
  useEffect(() => {
    if (!open) return;
    release.current = hold('names-form');
    return () => {
      release.current?.();
      release.current = null;
    };
  }, [open, hold]);
  useEffect(() => {
    if (!open) close.current = null;
  }, [open]);
  const show = useCallback(() => {
    if (shell.location.overlay !== id) close.current = shell.openOverlay(id);
  }, [shell, id]);
  const latest = useRef(shell);
  latest.current = shell;
  const hide = useCallback(() => {
    release.current?.();
    release.current = null;
    const done = close.current;
    close.current = null;
    if (done) done();
    // Opened by another mount of this frame (the page re-rendered while it was open): close it through history.
    else if (latest.current.location.overlay === id) latest.current.pop();
  }, [id]);
  return { open, show, hide };
}

/** First `head` and last `tail` characters of an address or hash. */
export function cut(value: string, head: number, tail: number): string {
  if (!value || value.length <= head + tail + 3) return value;
  return `${value.slice(0, head)}...${value.slice(-tail)}`;
}

export function NameAvatar({ name, size = 40 }: { name: string; size?: 32 | 40 | 64 }) {
  return <Avatar size={size} initials={nameInitials(name)} />;
}

/** Inline error box of a failed action or read: destructive container, 20 icon, what happened. */
export function ErrorBox({
  title,
  children,
  className,
}: {
  title?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      role="alert"
      className={cn(
        'flex items-start gap-3 rounded-notice bg-pax-danger-container px-gutter py-3 text-pax-danger',
        className
      )}
    >
      <AlertTriangle aria-hidden="true" className="mt-0.5 size-glyph shrink-0" />
      <div className="min-w-0">
        {title && <p className="text-subhead font-semibold">{title}</p>}
        <p className="break-words text-subhead">{children}</p>
      </div>
    </div>
  );
}

export function NameRowSkeleton() {
  return (
    <div aria-hidden="true" className="flex min-h-row items-center gap-3 px-gutter">
      <Skeleton className="size-icon-40 shrink-0 rounded-full" tone="card" />
      <div className="flex-1 space-y-2">
        <Skeleton className="h-4 w-32 rounded-full" tone="card" />
        <Skeleton className="h-3 w-24 rounded-full" tone="card" />
      </div>
    </div>
  );
}

/** Section title above a group: 13 uppercase muted, wraps. */
export function SectionTitle({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <h3
      className={cn(
        'px-gutter text-footnote font-semibold uppercase tracking-label text-pax-secondary desktop:px-0',
        className
      )}
    >
      {children}
    </h3>
  );
}

/**
 * The closing actions of a names page: pinned above the tab bar on the phone, at the end of the form on the
 * desktop (a desktop page has no pinned area).
 */
export function NamesActions({
  children,
  footnote,
}: {
  children: ReactNode;
  footnote?: ReactNode;
}) {
  const shell = useShell();
  if (shell.interface === 'desktop') {
    return (
      <div className="mt-section">
        {children}
        {footnote && <p className="mt-2 text-footnote text-pax-tertiary">{footnote}</p>}
      </div>
    );
  }
  return <ShellPinnedActions footnote={footnote}>{children}</ShellPinnedActions>;
}
