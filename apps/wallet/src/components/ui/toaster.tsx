'use client';

import { AnimatePresence } from 'framer-motion';
import { useToast } from './use-toast';
import { ToastItem } from './toast';
import { ToastRegion } from './primitives';

/**
 * Global toast viewport. Mount once at the root layout under <body>.
 * One toast at a time. The phone shell writes `--shell-toast-bottom` on `html` while it is mounted (tab page,
 * pinned band, sheet, keyboard); elsewhere the toast sits at the tab clearance above the bottom inset.
 */
export function Toaster() {
  const { toasts, dismiss } = useToast();

  return (
    <ToastRegion>
      <AnimatePresence initial={false}>
        {toasts.map((t) => (
          <ToastItem key={t.id} toast={t} onClose={() => dismiss(t.id)} />
        ))}
      </AnimatePresence>
    </ToastRegion>
  );
}
