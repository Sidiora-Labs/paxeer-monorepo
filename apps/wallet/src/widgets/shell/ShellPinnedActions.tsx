'use client';

import {
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';
import { keyboardMotion } from '@/theme/motion';
import { useInterface } from '@/theme/interface';
import { FrameContext, ShellChromeContext, ShellCoreContext } from './context';
import { CHROME, PinnedActions } from './kit';
import { useKeyboardInset } from './useKeyboardInset';
import { usePinnedArea, usePinnedPlacement } from './useShell';

interface PinnedProps {
  children: ReactNode;
  footnote?: ReactNode;
  accessory?: ReactNode;
}

/** Follows the rendered height of an element, in px. */
function useHeight(ref: React.RefObject<HTMLElement | null>): number {
  const [height, setHeight] = useState(0);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const measure = () => setHeight(Math.round(element.getBoundingClientRect().height));
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref]);
  return height;
}

/** The band's fixed layer: the phone column and the given bottom edge. */
function bandStyle(bottom: string, zIndex: string | number, hidden: boolean): CSSProperties {
  return {
    position: 'fixed',
    left: 0,
    right: 0,
    marginInline: 'auto',
    width: '100%',
    maxWidth: CHROME.column,
    bottom,
    zIndex,
    visibility: hidden ? 'hidden' : 'visible',
    transition: `bottom var(--motion-keyboard) cubic-bezier(${keyboardMotion.ease.join(', ')})`,
  };
}

/** Desktop: the band is the last row of its card, in flow. */
function InFlow({ children, footnote, accessory }: PinnedProps) {
  return (
    <div data-shell-pinned="" data-pinned-mode="flow">
      <PinnedActions variant="inline" footnote={footnote} accessory={accessory}>
        {children}
      </PinnedActions>
    </div>
  );
}

const BAND_SURFACE =
  "relative before:pointer-events-none before:absolute before:inset-x-0 before:-top-6 before:h-6 before:content-['']";
const PAGE_SURFACE =
  'bg-pax-page before:bg-[linear-gradient(to_bottom,transparent,var(--color-surface-page))]';
const SHEET_SURFACE =
  'bg-pax-raised-sheet before:bg-[linear-gradient(to_bottom,transparent,var(--color-raised-sheet))]';

/** In the shell: the shell places the band, reserves the frame's bottom pad and hides it when covered. */
function InShell({ children, footnote, accessory }: PinnedProps) {
  const frame = useContext(FrameContext);
  const box = useRef<HTMLDivElement>(null);
  const height = useHeight(box);
  usePinnedArea(height);
  const placement = usePinnedPlacement();
  return (
    <div
      ref={box}
      data-shell-pinned=""
      data-pinned-mode="shell"
      aria-hidden={placement.hidden ? 'true' : undefined}
      style={{
        ...bandStyle(placement.bottom, CHROME.zPinned, placement.hidden),
        position: placement.position,
      }}
    >
      <PinnedActions
        variant="inline"
        footnote={footnote}
        accessory={accessory}
        className={`${BAND_SURFACE} ${frame?.sheetId ? SHEET_SURFACE : PAGE_SURFACE}`}
      >
        {children}
      </PinnedActions>
    </div>
  );
}

/**
 * Outside the shell: the band stands 16 above the safe edge (8 above the keyboard) and a spacer
 * in flow keeps the page's last content clear of it.
 */
function Standalone({ children, footnote, accessory }: PinnedProps) {
  const box = useRef<HTMLDivElement>(null);
  const height = useHeight(box);
  const keyboard = useKeyboardInset();
  const bottom =
    keyboard > 0
      ? `calc(${keyboard}px + ${CHROME.gap})`
      : `calc(${CHROME.safeBottom} + ${CHROME.gutter})`;
  return (
    <>
      <div
        aria-hidden="true"
        data-shell-pinned-spacer=""
        style={{
          height:
            keyboard > 0
              ? `calc(var(--shell-keyboard-inset, 0px) + ${height}px + ${CHROME.gap})`
              : `calc(${height}px + ${CHROME.gutter} + ${CHROME.gutter} + ${CHROME.safeBottom})`,
        }}
      />
      <div
        ref={box}
        data-shell-pinned=""
        data-pinned-mode="page"
        style={bandStyle(bottom, CHROME.zPinned, false)}
      >
        <PinnedActions
          variant="inline"
          footnote={footnote}
          accessory={accessory}
          className={`${BAND_SURFACE} ${PAGE_SURFACE}`}
        >
          {children}
        </PinnedActions>
      </div>
    </>
  );
}

/**
 * The pinned bottom action band of the caller's page: one band above the tab bar, the safe edge
 * or the keyboard (8 above it). Inside the shell the shell places and measures it; on a page
 * outside the shell it places itself; on the desktop interface it is the last row of its card.
 * The kit draws its shape.
 */
export function ShellPinnedActions(props: PinnedProps) {
  const core = useContext(ShellCoreContext);
  const chrome = useContext(ShellChromeContext);
  const iface = useInterface();
  if ((core?.interface ?? iface) === 'desktop') return <InFlow {...props} />;
  if (core && chrome) return <InShell {...props} />;
  return <Standalone {...props} />;
}
