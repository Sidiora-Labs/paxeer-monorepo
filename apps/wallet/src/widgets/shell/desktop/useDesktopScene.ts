'use client';

import { useMemo } from 'react';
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
