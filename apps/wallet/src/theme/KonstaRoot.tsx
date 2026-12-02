'use client';

import { App } from 'konsta/react';
import { type ReactNode, useSyncExternalStore } from 'react';

/** The library look the document asks for: material on Android, iOS otherwise; the desktop interface is iOS without touch effects. */
export type KonstaLook = 'ios' | 'material' | 'desktop';

/** Reads `html[data-platform]` and `html[data-interface]` (written before paint by the shell, R20, R26). */
export function readKonstaLook(
  root: HTMLElement | null = typeof document === 'undefined' ? null : document.documentElement
): KonstaLook {
  if (!root) return 'ios';
  if (root.dataset.interface === 'desktop') return 'desktop';
  return root.dataset.platform === 'android' ? 'material' : 'ios';
}

function subscribe(onChange: () => void) {
  if (typeof MutationObserver === 'undefined') return () => undefined;
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['data-platform', 'data-interface'],
  });
  return () => observer.disconnect();
}

export function KonstaRoot({ children }: { children: ReactNode }) {
  const look = useSyncExternalStore(
    subscribe,
    () => readKonstaLook(),
    () => 'ios' as const
  );
  return (
    <App
      theme={look === 'material' ? 'material' : 'ios'}
      dark
      safeAreas
      materialTouchRipple={look === 'material'}
      iosHoverHighlight={false}
      data-konsta-look={look}
      className="static min-h-0"
      style={{ display: 'contents' }}
    >
      {children}
    </App>
  );
}
