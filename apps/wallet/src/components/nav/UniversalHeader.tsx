'use client';

import type { ReactNode } from 'react';
import { ShellHeader, fallbackBackTarget, standaloneBack } from './ShellHeader';

export interface UniversalHeaderProps {
  title: string;
  showBack?: boolean;
  onBack?: () => void;
  rightAction?: ReactNode;
}

/**
 * Header of the pages outside the shell (`/account*`): a wrapper over the
 * standalone pushed `ShellHeader`. Without `onBack`, back goes through history
 * or to the page's fallback target.
 */
export function UniversalHeader({
  title,
  showBack = true,
  onBack,
  rightAction,
}: UniversalHeaderProps) {
  const back = () => {
    if (onBack) onBack();
    else standaloneBack(fallbackBackTarget(window.location.pathname));
  };
  return (
    <ShellHeader
      variant="pushed"
      title={title}
      trailing={rightAction}
      onBack={showBack ? back : undefined}
    />
  );
}
