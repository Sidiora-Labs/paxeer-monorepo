'use client';

import { useState } from 'react';
import { motion } from 'framer-motion';
import { AlertCircle, AlertTriangle, CheckCircle2, Info } from 'lucide-react';
import { cn } from '@/lib/cn';
import type { ToasterToast } from './use-toast';
import { MOTION_TOKENS_MS, motionEaseOut } from '@/theme/motion';
import { Spinner } from './feedback';
import { FOCUS, TYPE } from './kit-styles';

interface ToastItemProps {
  toast: ToasterToast;
  onClose: () => void;
}

const VARIANT_ICON = {
  default: Info,
  success: CheckCircle2,
  warning: AlertTriangle,
  destructive: AlertCircle,
} as const;
const VARIANT_INK = {
  default: 'text-pax-info',
  success: 'text-pax-success',
  warning: 'text-pax-warning',
  destructive: 'text-pax-danger',
} as const;

const enter = { duration: MOTION_TOKENS_MS['popup-in'] / 1000, ease: motionEaseOut };
const leave = { duration: MOTION_TOKENS_MS['popup-out'] / 1000, ease: motionEaseOut };

/**
 * Toast (B-5, K-17): a neutral glass capsule (the raised card without blur on Android) with the float shadow,
 * the status icon in its tone colour and 15 primary text; never an accent or destructive fill. One at a time,
 * 2000 ms, polite; an error is announced assertively. Action toast: trailing text button, no auto-hide. Swipe
 * down dismisses.
 */
export function ToastItem({ toast, onClose }: ToastItemProps) {
  const variant = toast.variant ?? 'default';
  const Icon = VARIANT_ICON[variant];
  const destructive = variant === 'destructive';
  const tall = Boolean(toast.description || toast.action);
  const [busy, setBusy] = useState(false);

  return (
    <motion.div
      layout
      data-ui="toast"
      data-variant={variant}
      initial={{ opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0, transition: enter }}
      exit={{ opacity: 0, y: 16, transition: leave }}
      drag="y"
      dragConstraints={{ top: 0, bottom: 0 }}
      dragElastic={{ top: 0, bottom: 0.6 }}
      onDragEnd={(_, info) => {
        if (info.offset.y > 24 || info.velocity.y > 400) onClose();
      }}
      className={cn(
        'pointer-events-auto mx-auto flex w-full max-w-toast items-center gap-3 pl-4 text-pax-primary shadow-float',
        'bg-pax-glass backdrop-blur-[var(--size-glass-blur)] android:bg-pax-raised-card android:backdrop-blur-none',
        tall ? 'min-h-row rounded-card py-3' : 'min-h-hit rounded-full py-2.5',
        toast.actionButton ? 'pr-1' : 'pr-4'
      )}
      role={destructive ? 'alert' : 'status'}
      aria-live={destructive ? 'assertive' : 'polite'}
    >
      <Icon aria-hidden="true" className={cn('size-glyph shrink-0', VARIANT_INK[variant])} />
      <div className={cn('min-w-0 flex-1', TYPE.subhead)}>
        {toast.title && <div className="break-words font-medium">{toast.title}</div>}
        {toast.description && <div className="break-words text-pax-secondary">{toast.description}</div>}
        {toast.action && <div className="pt-1">{toast.action}</div>}
      </div>
      {toast.actionButton && (
        <button
          type="button"
          aria-busy={busy || undefined}
          disabled={busy}
          onClick={async () => {
            const result = toast.actionButton?.onClick();
            if (result && typeof (result as Promise<unknown>).then === 'function') {
              setBusy(true);
              try {
                await result;
              } catch {
                // The caller reports its own failure; the toast leaves either way.
              }
            }
            onClose();
          }}
          className={cn(
            'inline-flex h-hit shrink-0 items-center rounded-full px-3 text-pax-action-text active:bg-pax-state-pressed',
            FOCUS,
            TYPE.subhead,
            'font-semibold'
          )}
        >
          {busy && <Spinner size={16} className="mr-2" />}
          {toast.actionButton.label}
        </button>
      )}
    </motion.div>
  );
}
