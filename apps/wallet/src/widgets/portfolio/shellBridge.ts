'use client';

/**
 * Overlay and toast access that works inside the shell and outside it (unit
 * cases mount the views without a shell). Inside the shell, overlays live in
 * history state and toasts go through the shell's toaster.
 */

import { useCallback, useContext, useRef, useState } from 'react';
import { toast as kitToast } from '@/components/ui/use-toast';
import { ShellCoreContext } from '@/widgets/shell/context';

export interface WalletToast {
  title: string;
  variant?: 'default' | 'success' | 'destructive';
}

export function useWalletToast(): (input: WalletToast) => void {
  const core = useContext(ShellCoreContext);
  return useCallback(
    (input: WalletToast) => {
      if (core) core.toast(input);
      else kitToast({ title: input.title, variant: input.variant });
    },
    [core]
  );
}

export function useViewOverlay(id: string): { isOpen: boolean; open: () => void; close: () => void } {
  const core = useContext(ShellCoreContext);
  const [localOpen, setLocalOpen] = useState(false);
  const closeRef = useRef<(() => void) | null>(null);
  const isOpen = core ? core.location.overlay === id : localOpen;
  const open = useCallback(() => {
    if (core) closeRef.current = core.openOverlay(id);
    else setLocalOpen(true);
  }, [core, id]);
  const close = useCallback(() => {
    if (!core) {
      setLocalOpen(false);
      return;
    }
    const closeOverlay = closeRef.current;
    closeRef.current = null;
    closeOverlay?.();
  }, [core]);
  return { isOpen, open, close };
}

/** Runs a navigation after the action sheet's own history back has landed. */
export function afterSheetClose(action: () => void): void {
  setTimeout(action, 0);
}

