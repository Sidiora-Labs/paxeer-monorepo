'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

/** A revealed secret hides again after this long (R19). */
export const REVEAL_MS = 60_000;

/**
 * Holds a revealed secret in component state for the time of the step only. It hides again on `hide()`,
 * after `REVEAL_MS`, when the window loses focus, when the page turns hidden or is left, and on unmount.
 * Nothing is written anywhere else.
 */
export function useSecretReveal<T>(ms: number = REVEAL_MS): {
  value: T | null;
  revealed: boolean;
  reveal(value: T): void;
  hide(): void;
} {
  const [value, setValue] = useState<T | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mounted = useRef(true);

  const stop = useCallback(() => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
  }, []);

  const hide = useCallback(() => {
    stop();
    if (mounted.current) setValue(null);
  }, [stop]);

  const reveal = useCallback(
    (next: T) => {
      if (!mounted.current) return;
      stop();
      setValue(() => next);
      timer.current = setTimeout(() => {
        timer.current = null;
        if (mounted.current) setValue(null);
      }, ms);
    },
    [ms, stop]
  );

  const revealed = value !== null;

  useEffect(() => {
    if (!revealed) return;
    const onHidden = () => {
      if (document.visibilityState === 'hidden') hide();
    };
    window.addEventListener('blur', hide);
    window.addEventListener('pagehide', hide);
    document.addEventListener('visibilitychange', onHidden);
    return () => {
      window.removeEventListener('blur', hide);
      window.removeEventListener('pagehide', hide);
      document.removeEventListener('visibilitychange', onHidden);
    };
  }, [revealed, hide]);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      stop();
    };
  }, [stop]);

  return { value, revealed, reveal, hide };
}
