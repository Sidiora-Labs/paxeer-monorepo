'use client';

/**
 * One frame of the desktop interface: the route's view (`FrameContent presentation="bare"`)
 * inside its frame context, whether it is shown as a page, a settings pane, a dialog page or a
 * popover. Frames that are not shown stay mounted (their state survives) but hidden and inert.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, type ReactNode } from 'react';
import { tabbables } from '@/components/ui/overlay/layers';
import { cn } from '@/lib/cn';
import { FrameContext, type FrameInfo, type FrameKind } from '../context';
import { ErrorBoundary } from '../kit';
import type { ShellFrame } from '../navigator';
import { FrameContent } from '../ShellFrame';
import { useShellCore } from '../useShell';

const useIsoLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect;

/** React 18 has no `inert` prop: the attribute is set on the element. */
export function setInert(element: HTMLElement | null, inert: boolean): void {
  if (!element) return;
  if (inert) element.setAttribute('inert', '');
  else element.removeAttribute('inert');
}

export function focusDesktopFrame(
  frame: HTMLElement,
  title: HTMLElement | null,
  saved?: HTMLElement | null
): void {
  const target =
    canRestoreDesktopFocus(saved) && frame.contains(saved)
      ? saved
      : (tabbables(frame).find(
          (element) =>
            canRestoreDesktopFocus(element) &&
            element.matches('input, select, textarea, [contenteditable="true"]')
        ) ?? title);
  target?.focus({ preventScroll: true });
}

export function canRestoreDesktopFocus(
  target: HTMLElement | null | undefined
): target is HTMLElement {
  return Boolean(
    target?.isConnected &&
      !target.matches(':disabled, [aria-disabled="true"]') &&
      !target.closest('[hidden], [inert]')
  );
}

export function DesktopFrame(p: {
  frame: ShellFrame;
  kind: FrameKind;
  isTop: boolean;
  sheetId: string | null;
  shown: boolean;
  /** Drawn before the view (the page heading row). */
  before?: ReactNode;
  className?: string;
  /** Extra attributes the render check reads. */
  attrs?: Record<string, string | undefined>;
}): JSX.Element {
  const { registerFrame } = useShellCore();
  const ref = useRef<HTMLDivElement | null>(null);
  const { frame, kind, isTop, sheetId } = p;
  useIsoLayoutEffect(() => {
    registerFrame(frame.id, ref.current);
    return () => registerFrame(frame.id, null);
  }, [frame.id, registerFrame]);
  useIsoLayoutEffect(() => setInert(ref.current, !p.shown), [p.shown]);
  const info = useMemo<FrameInfo>(
    () => ({ id: frame.id, kind, isTop, sheetId, route: frame.route, scrollRef: ref }),
    [frame.id, frame.route, kind, isTop, sheetId]
  );
  return (
    <div
      ref={ref}
      data-desktop-frame=""
      data-frame-id={frame.id}
      data-frame-kind={kind}
      hidden={!p.shown}
      className={cn('min-w-0', p.className)}
      {...p.attrs}
    >
      <FrameContext.Provider value={info}>
        {p.before}
        <ErrorBoundary>
          <FrameContent route={frame.route} presentation="bare" />
        </ErrorBoundary>
      </FrameContext.Provider>
    </div>
  );
}
