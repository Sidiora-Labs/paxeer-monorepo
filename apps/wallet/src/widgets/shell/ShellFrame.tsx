'use client';

/**
 * One frame of the shell: a scroll container `div[data-shell-frame]` holding one
 * route's view, its error boundary, and the status slot when it is the top surface.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, type CSSProperties, type ReactNode } from 'react';
import { headerHeight } from '@/components/nav/ShellHeader';
import type { ShellRoute } from '@/domains/shell';
import { FrameContext, type FrameInfo, type FrameKind, type HeaderConfig } from './context';
import { BackgroundStatus, ErrorBoundary } from './kit';
import { shellPageComponent, shellRouteDefinition } from './registerShellRoute';
import type { ShellFrame as ShellFrameValue } from './navigator';
import { useShellChrome, useShellCore } from './useShell';

/**
 * The view a route shows: its page component when it has a page, else its root component.
 * `presentation` says who frames it: `phone` (default) inside a phone frame, which pads for
 * the phone header and the tab bar; `bare` inside a desktop page, dialog, popover or pane,
 * which adds no padding of its own. The content itself is the same in both.
 */
export function FrameContent({
  route,
  presentation = 'phone',
}: {
  route: ShellRoute;
  presentation?: 'phone' | 'bare';
}) {
  const page = 'page' in route ? route.page : undefined;
  const Component = page
    ? shellPageComponent(route.name, page)
    : shellRouteDefinition(route.name)?.component;
  if (!Component) return null;
  return presentation === 'bare' ? (
    <div data-shell-content="bare" className="contents">
      <Component route={route} />
    </div>
  ) : (
    <Component route={route} />
  );
}

/** Header config of a frame when its view has set none. */
export function defaultHeader(kind: FrameKind): HeaderConfig {
  switch (kind) {
    case 'tab-root':
      return { variant: 'root-account' };
    case 'pushed':
      return { variant: 'pushed' };
    case 'sheet-root':
      return { variant: 'sheet-root' };
    default:
      return { variant: 'sheet-pushed' };
  }
}

export interface FrameProps {
  frame: ShellFrameValue;
  kind: FrameKind;
  isTop: boolean;
  /** The frame is shown on the top surface (top sheet frame or top stack frame without sheets). */
  topSurface: boolean;
  sheetId: string | null;
  header: HeaderConfig;
  /** Extra children drawn before the scroll container (the frame's header). */
  before?: ReactNode;
}

export function Frame({ frame, kind, isTop, topSurface, sheetId, header, before }: FrameProps) {
  const core = useShellCore();
  const chrome = useShellChrome();
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const { registerFrame, setScrolledFor } = core;

  useLayoutEffect(() => {
    registerFrame(frame.id, scrollRef.current);
    return () => registerFrame(frame.id, null);
  }, [frame.id, registerFrame]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const read = () => setScrolledFor(frame.id, el.scrollTop > 0);
    read();
    el.addEventListener('scroll', read, { passive: true });
    return () => el.removeEventListener('scroll', read);
  }, [frame.id, setScrolledFor]);

  // Frames under the top one stay mounted but out of reach.
  const covered = !topSurface;
  useLayoutEffect(() => {
    const el = wrapperRef.current;
    if (!el) return;
    if (covered) el.setAttribute('inert', '');
    else el.removeAttribute('inert');
  }, [covered]);

  const info = useMemo<FrameInfo>(
    () => ({ id: frame.id, kind, isTop, sheetId, route: frame.route, scrollRef }),
    [frame.id, frame.route, isTop, kind, sheetId]
  );

  const inSheet = sheetId !== null;
  const pinned = chrome.pinned[frame.id] ?? 0;
  const bottomBase = inSheet || chrome.tabBarHidden
    ? 'env(safe-area-inset-bottom, 0px)'
    : 'var(--shell-tabbar-h)';
  const paddingBottom = pinned
    ? `calc(${bottomBase} + 16px + ${pinned}px + 16px)`
    : `calc(${bottomBase} + 16px)`;
  const paddingTop = header.hidden ? undefined : headerHeight(header);

  const style: CSSProperties = {
    height: inSheet ? '100%' : '100dvh',
    overflowY: 'auto',
    overscrollBehaviorY: 'contain',
    paddingTop,
    paddingBottom,
  };

  // The frame directly under a pushed page stays visible during the push transition.
  const hiddenStyle: CSSProperties = isTop
    ? { visibility: 'visible' }
    : { visibility: 'hidden', transition: 'visibility 0s linear 400ms' };

  return (
    <FrameContext.Provider value={info}>
      <div
        ref={wrapperRef}
        aria-hidden={covered ? 'true' : undefined}
        data-frame-id={frame.id}
        data-frame-kind={kind}
        className="absolute inset-0"
        style={inSheet ? undefined : hiddenStyle}
      >
        {before}
        <div ref={scrollRef} data-shell-frame="" style={style}>
          {topSurface ? (
            <div data-shell-status="" className="px-4 pt-2 empty:hidden">
              <BackgroundStatus />
            </div>
          ) : null}
          <ErrorBoundary key={frame.id}>
            <FrameContent route={frame.route} />
          </ErrorBoundary>
        </div>
      </div>
    </FrameContext.Provider>
  );
}
