'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

/** R19: a revealed secret hides again after this long. */
export const REVEAL_MS = 60_000;

export type HideReason = 'timer' | 'blur' | 'hidden' | 'leave' | 'user';

interface Clock {
  setTimeout(run: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

interface Events {
  addEventListener(type: string, listener: () => void): void;
  removeEventListener(type: string, listener: () => void): void;
}

/**
 * The hide-again rule of a secret behind a reveal cover, free of React: hides after `ms`, when the window loses
 * focus, when the page is hidden or left. `dispose()` hides too (a step that unmounts).
 */
export function createRevealTimer(options: {
  onChange: (revealed: boolean, reason: HideReason | null) => void;
  ms?: number;
  clock?: Clock;
  win?: Events;
  doc?: Events & { readonly visibilityState?: string };
}) {
  const ms = options.ms ?? REVEAL_MS;
  const clock: Clock = options.clock ?? {
    setTimeout: (run, wait) => globalThis.setTimeout(run, wait),
    clearTimeout: (handle) => globalThis.clearTimeout(handle as ReturnType<typeof setTimeout>),
  };
  const win = options.win ?? (typeof window === 'undefined' ? undefined : window);
  const doc = options.doc ?? (typeof document === 'undefined' ? undefined : document);
  let revealed = false;
  let handle: unknown = null;

  const stop = () => {
    if (handle !== null) clock.clearTimeout(handle);
    handle = null;
  };
  const hide = (reason: HideReason) => {
    stop();
    if (!revealed) return;
    revealed = false;
    options.onChange(false, reason);
  };
  const onBlur = () => hide('blur');
  const onLeave = () => hide('leave');
  const onVisibility = () => {
    if (doc?.visibilityState === 'hidden') hide('hidden');
  };
  win?.addEventListener('blur', onBlur);
  win?.addEventListener('pagehide', onLeave);
  doc?.addEventListener('visibilitychange', onVisibility);

  return {
    reveal() {
      stop();
      revealed = true;
      handle = clock.setTimeout(() => hide('timer'), ms);
      options.onChange(true, null);
    },
    hide: () => hide('user'),
    get revealed() {
      return revealed;
    },
    dispose() {
      win?.removeEventListener('blur', onBlur);
      win?.removeEventListener('pagehide', onLeave);
      doc?.removeEventListener('visibilitychange', onVisibility);
      stop();
      revealed = false;
    },
  };
}

/** Reveal state of one secret for the life of the calling step. */
export function useRevealTimer(ms: number = REVEAL_MS) {
  const [state, setState] = useState<{ revealed: boolean; reason: HideReason | null }>({
    revealed: false,
    reason: null,
  });
  const timer = useRef<ReturnType<typeof createRevealTimer> | null>(null);
  useEffect(() => {
    const created = createRevealTimer({ ms, onChange: (revealed, reason) => setState({ revealed, reason }) });
    timer.current = created;
    return () => {
      created.dispose();
      timer.current = null;
    };
  }, [ms]);
  const reveal = useCallback(() => timer.current?.reveal(), []);
  const hide = useCallback(() => timer.current?.hide(), []);
  return { revealed: state.revealed, hiddenBy: state.reason, reveal, hide };
}
