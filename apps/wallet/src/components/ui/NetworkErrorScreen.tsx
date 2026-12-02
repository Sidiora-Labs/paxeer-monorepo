'use client';

import { motionEase } from '@/theme/motion';

import { motionDurations } from '@/theme/motion';

import { motion } from 'framer-motion';
import { WifiOff, RefreshCw, AlertTriangle, Clock } from 'lucide-react';
import { cn } from '@/lib/cn';
import { Notice } from './feedback';
import { TYPE } from './kit-styles';
import { Button } from './primitives';

type NetworkErrorVariant = 'offline' | 'api' | 'ratelimit' | 'timeout';

interface NetworkErrorScreenProps {
  variant?: NetworkErrorVariant;
  onRetry?: () => void;
  retryLabel?: string;
  message?: string;
  countdownSeconds?: number;
  fullScreen?: boolean;
}

const VARIANT_CONFIG: Record<
  NetworkErrorVariant,
  {
    icon: React.ComponentType<{ className?: string }>;
    title: string;
    subtitle: string;
    iconClass: string;
    bgClass: string;
  }
> = {
  offline: {
    icon: WifiOff,
    title: 'No connection',
    subtitle: 'Check your internet connection and try again.',
    iconClass: 'text-pax-warning',
    bgClass: 'bg-pax-warning-container',
  },
  api: {
    icon: AlertTriangle,
    title: 'Something went wrong',
    subtitle: 'Could not load data. Cached info may be shown.',
    iconClass: 'text-pax-danger',
    bgClass: 'bg-pax-danger-container',
  },
  ratelimit: {
    icon: Clock,
    title: 'Too many requests',
    subtitle: 'Please wait a moment before trying again.',
    iconClass: 'text-pax-warning',
    bgClass: 'bg-pax-warning-container',
  },
  timeout: {
    icon: Clock,
    title: 'Request timed out',
    subtitle: 'The server took too long to respond.',
    iconClass: 'text-pax-secondary',
    bgClass: 'bg-pax-control',
  },
};

export function NetworkErrorScreen({
  variant = 'api',
  onRetry,
  retryLabel = 'Try Again',
  message,
  countdownSeconds,
  fullScreen = false,
}: NetworkErrorScreenProps) {
  const cfg = VARIANT_CONFIG[variant];
  const Icon = cfg.icon;

  const content = (
    <motion.div
      initial={{ opacity: 0, y: 'var(--space-2)' }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: motionDurations.slow, ease: motionEase }}
      role="alert"
      className="flex flex-col items-center justify-center px-4 py-10 text-center"
    >
      <span className={cn('flex size-20 items-center justify-center rounded-full', cfg.bgClass)}>
        <Icon className={cn('size-10', cfg.iconClass)} />
      </span>
      <p className={cn('mt-6 text-pax-strong', TYPE.title2)}>{cfg.title}</p>
      <p className={cn('mt-3 max-w-[311px] text-pax-secondary', TYPE.callout)}>{message || cfg.subtitle}</p>
      {countdownSeconds !== undefined && countdownSeconds > 0 && (
        <p className={cn('mt-2 tabular-nums text-pax-warning', TYPE.footnote)}>Retry in {countdownSeconds}s</p>
      )}
      {onRetry && (!countdownSeconds || countdownSeconds === 0) && (
        <Button size="block" leading={<RefreshCw />} onClick={onRetry} className="mt-8">
          {retryLabel}
        </Button>
      )}
    </motion.div>
  );

  if (fullScreen) {
    return (
      <div className="fixed inset-0 z-page-sheet flex items-center justify-center bg-pax-page px-4">
        <div className="w-full max-w-column">{content}</div>
      </div>
    );
  }

  return content;
}

/** Inline error box for list refresh failures: the error variant of the notice (6.41). */
export function ErrorBanner({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <motion.div
      initial={{ opacity: 0, height: 0 }}
      animate={{ opacity: 1, height: 'auto' }}
      exit={{ opacity: 0, height: 0 }}
      className="mx-4 my-2"
    >
      <Notice tone="error" action={onRetry ? { label: 'Retry', onClick: onRetry } : undefined}>
        {message}
      </Notice>
    </motion.div>
  );
}
