'use client';

import { AnimatePresence } from 'framer-motion';
import { useToast } from './use-toast';
import { ToastItem } from './toast';

/**
 * Global toast viewport. Mount once at the root layout under <body>.
 * One toast at a time. The phone shell writes `--shell-toast-bottom` on `html` while it is mounted (tab page,
 * pinned band, sheet, keyboard); elsewhere the toast sits at the tab clearance above the bottom inset.
 */
export function Toaster() {
  const { toasts, dismiss } = useToast();

  return (
    <div data-ui="toaster"
      className="pointer-events-none fixed inset-x-4 bottom-[var(--shell-toast-bottom,calc(var(--safe-area-bottom)+var(--size-tab-clearance)))] z-toast mx-auto flex max-w-toast flex-col gap-2">
      <AnimatePresence initial={false}>
        {toasts.map((t) => (
          <ToastItem key={t.id} toast={t} onClose={() => dismiss(t.id)} />
        ))}
      </AnimatePresence>
    </div>
  );
}
