'use client';

import { useSyncExternalStore } from 'react';

/**
 * A step of this module that calls the provider in a way that locks the session on the way (adding a passkey
 * locks, then the PIN unlocks again) holds the lock back for that step, so the lock screen does not flash over
 * the step. It never unlocks anything: the gate only keeps showing what it showed before.
 */
let holds = 0;
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

export function holdLock(): () => void {
  holds += 1;
  emit();
  let released = false;
  return () => {
    if (released) return;
    released = true;
    holds -= 1;
    emit();
  };
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useLockHeld(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => holds > 0,
    () => false
  );
}
