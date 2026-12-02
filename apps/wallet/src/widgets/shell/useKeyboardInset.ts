'use client';

import { useEffect, useState } from 'react';

/** Height the on-screen keyboard takes from the layout viewport, in px (0 when none). */
export function keyboardInset(
  innerHeight: number,
  viewportHeight: number,
  viewportTop: number
): number {
  return Math.max(0, Math.round(innerHeight - viewportHeight - viewportTop));
}

export const KEYBOARD_INSET_VAR = '--shell-keyboard-inset';

let mounted = 0;

/**
 * Follows the on-screen keyboard through the visual viewport, writes its height as
 * `--shell-keyboard-inset` on `html` and returns it in px. Needs no shell provider: the shell's
 * layout and every page outside the shell mount it; the variable goes when the last user unmounts.
 */
export function useKeyboardInset(): number {
  const [inset, setInset] = useState(0);
  useEffect(() => {
    const root = document.documentElement;
    mounted += 1;
    const viewport = window.visualViewport;
    let frame = 0;
    const revealFocus = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const focused = document.activeElement;
        if (
          focused instanceof HTMLElement &&
          focused.matches('input, textarea, select, [contenteditable="true"]') &&
          !focused.closest('[inert], [hidden]')
        ) {
          focused.scrollIntoView({ block: 'nearest' });
        }
      });
    };
    const read = () => {
      const next = viewport
        ? keyboardInset(window.innerHeight, viewport.height, viewport.offsetTop)
        : 0;
      root.style.setProperty(KEYBOARD_INSET_VAR, `${next}px`);
      setInset(next);
      if (next > 0) revealFocus();
    };
    read();
    viewport?.addEventListener('resize', read);
    viewport?.addEventListener('scroll', read);
    document.addEventListener('focusin', read);
    window.addEventListener('resize', read);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener('focusin', read);
      window.removeEventListener('resize', read);
      viewport?.removeEventListener('resize', read);
      viewport?.removeEventListener('scroll', read);
      mounted -= 1;
      if (mounted === 0) root.style.removeProperty(KEYBOARD_INSET_VAR);
    };
  }, []);
  return inset;
}
