'use client';

import { useSyncExternalStore } from 'react';
import type { SetupHost } from './types';

/**
 * While a setup flow runs, the provider moves the connection through "signed out" to "ready" as it writes the
 * wallet. The screen that hosts the flow must not swap under it (the PIN, passkey and done steps follow the
 * write). A flow holds its host here; the shell widget keeps the branch it shows while a hold exists.
 */
const holds = new Map<number, SetupHost>();
const listeners = new Set<() => void>();
let next = 1;
let snapshot: SetupHost | null = null;

function publish() {
  const values = [...holds.values()];
  snapshot = values.includes('first-run') ? 'first-run' : values.includes('shell') ? 'shell' : null;
  for (const listener of listeners) listener();
}

/** Holds the hosting screen of a setup flow; returns release(), harmless when called again. */
export function holdSetup(host: SetupHost): () => void {
  const id = next;
  next += 1;
  holds.set(id, host);
  publish();
  return () => {
    if (holds.delete(id)) publish();
  };
}

/** The host a running setup flow holds, or null. */
export function setupHeld(): SetupHost | null {
  return snapshot;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The host a running setup flow holds, or null (re-renders on change). */
export function useSetupHold(): SetupHost | null {
  return useSyncExternalStore(subscribe, setupHeld, () => null);
}
