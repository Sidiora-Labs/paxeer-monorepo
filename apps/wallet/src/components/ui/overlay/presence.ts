'use client';

import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { exitDuration } from './layers';

const useIsoLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect;

export type PresenceState = 'open' | 'closed';

/**
 * Keeps an overlay mounted while it leaves. `state` is `closed` on the first frame (so the enter transition
 * runs), `open` while shown and `closed` again while leaving; the overlay unmounts after the longest computed
 * transition of `motionRef`, at once under reduced motion. Nothing waits on an animation end event.
 */
export function usePresence(open: boolean, motionRef: RefObject<HTMLElement | null>) {
  const [mounted, setMounted] = useState(open);
  const [state, setState] = useState<PresenceState>('closed');
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useIsoLayoutEffect(() => {
    if (timer.current) {
      clearTimeout(timer.current);
      timer.current = null;
    }
    if (open) {
      setMounted(true);
      return;
    }
    setState('closed');
    const wait = exitDuration(motionRef.current);
    if (wait <= 0) {
      setMounted(false);
      return;
    }
    timer.current = setTimeout(() => {
      timer.current = null;
      setMounted(false);
    }, wait);
  }, [open]);

  useEffect(() => {
    if (!mounted || !open) return;
    // One frame in the closed state, then open: the enter transition starts from the closed style.
    let frame = 0;
    if (typeof requestAnimationFrame === 'function') {
      frame = requestAnimationFrame(() => setState('open'));
    } else {
      setState('open');
    }
    return () => {
      if (frame && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(frame);
    };
  }, [mounted, open]);

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    []
  );

  return { mounted, state };
}

/**
 * A container for one overlay, appended to `host` (default `document.body`) while `active`. A popover inside a
 * dialog passes the dialog's root so that it stays above the dialog and outside the inert page.
 */
export function useOverlayRoot(active: boolean, host?: () => HTMLElement | null) {
  const [node, setNode] = useState<HTMLDivElement | null>(null);
  const hostRef = useRef(host);
  hostRef.current = host;
  useIsoLayoutEffect(() => {
    if (!active || typeof document === 'undefined') return;
    const element = document.createElement('div');
    element.setAttribute('data-overlay-root', '');
    (hostRef.current?.() ?? document.body).appendChild(element);
    setNode(element);
    return () => {
      element.remove();
      setNode(null);
    };
  }, [active]);
  return node;
}
