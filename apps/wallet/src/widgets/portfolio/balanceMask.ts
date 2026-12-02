'use client';

/**
 * Hide-balance flag for the session. It lives in memory only: it survives tab
 * switches and remounts, never a reload, and is never written to a store.
 * (The shell has no memory flag of its own; this module stands in for one.)
 */

import { useSyncExternalStore } from 'react';

let masked = false;
const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

const read = () => masked;

export function setBalanceMasked(next: boolean): void {
  if (masked === next) return;
  masked = next;
  listeners.forEach((listener) => listener());
}

export function toggleBalanceMask(): void {
  setBalanceMasked(!masked);
}

export function useBalanceMasked(): boolean {
  return useSyncExternalStore(subscribe, read, () => false);
}
