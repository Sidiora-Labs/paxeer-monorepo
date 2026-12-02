'use client';

import { useEffect, useSyncExternalStore } from 'react';

/**
 * Holds of the first-run frame. The frame is outside the shell and cannot call the shell's hold, so it keeps
 * its own: a step holds while the person has typed into a field or a sign-in request is on its way. A
 * watcher that would reload the page when the interface changes must not do so while `firstRunHeld()` is
 * true; it learns of changes through `subscribeFirstRunHold`, and the frame's `main` carries
 * `data-first-run-hold` while held (for a watcher that only reads the document).
 */
const holders = new Set<string>();
const listeners = new Set<() => void>();

function emit() {
  listeners.forEach((listener) => listener());
}

export function firstRunHeld(): boolean {
  return holders.size > 0;
}

export function subscribeFirstRunHold(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Holds under `reason` until the returned release is called. */
export function holdFirstRun(reason: string): () => void {
  holders.add(reason);
  emit();
  return () => {
    if (holders.delete(reason)) emit();
  };
}

/** Holds under `reason` while `active` is true and the component is mounted. */
export function useFirstRunHold(reason: string, active: boolean): void {
  useEffect(() => (active ? holdFirstRun(reason) : undefined), [reason, active]);
}

/** Whether any step holds now (re-renders on change). */
export function useFirstRunHeld(): boolean {
  return useSyncExternalStore(subscribeFirstRunHold, firstRunHeld, () => false);
}
