'use client';

import { useMemo, useSyncExternalStore } from 'react';
import { prefersReducedMotion } from '@/components/ui/overlay/layers';
import { desktopPresentation } from '../registerShellRoute';
import { useShellCore } from '../useShell';
import { desktopAnchor, useDesktopAnchors } from './anchors';
import { presentLocation, type DesktopScene } from './presentation';

/** The desktop scene of the shell's current location. */
export function useDesktopScene(): DesktopScene {
  const { location } = useShellCore();
  const anchors = useDesktopAnchors();
  return useMemo(
    () => presentLocation(location, desktopPresentation, { anchors, anchorOf: desktopAnchor }),
    [location, anchors]
  );
}

function subscribeMotion(listener: () => void): () => void {
  const query = window.matchMedia?.('(prefers-reduced-motion: reduce)');
  query?.addEventListener('change', listener);
  const observer = new MutationObserver(listener);
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['data-motion'],
  });
  return () => {
    query?.removeEventListener('change', listener);
    observer.disconnect();
  };
}

export function useDesktopReducedMotion(): boolean {
  return useSyncExternalStore(subscribeMotion, prefersReducedMotion, () => true);
}
