'use client';

import type { ReactNode } from 'react';
import { Progressbar } from 'konsta/react';
import { AlertCircle, AlertTriangle, Check, CheckCircle2, Info, XCircle } from 'lucide-react';
import { cn } from '@/lib/cn';
import { FOCUS, HIT, ROLE_INK, ROLE_SOFT, TYPE, type StatusRole } from './kit-styles';

/**
 * Spinner (6.46): ring 20 or 32, stroke 2, 270 degree arc in the host text colour, 800 ms rotation; with reduced
 * motion it pulses instead. Own markup: the library preloader draws spokes, not a ring.
 */
export function Spinner({
  size = 20,
  label,
  className,
}: {
  size?: 16 | 20 | 32 | 40;
  /** Accessible name; without it the spinner is decorative. */
  label?: string;
  className?: string;
}) {
  const radius = (size - 2) / 2;
  const circumference = 2 * Math.PI * radius;
  return (
    <span
      data-ui="spinner"
      role={label ? 'progressbar' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      className={cn('inline-flex shrink-0 items-center justify-center text-current', className)}
      style={{ width: size, height: size }}
    >
      <svg
        viewBox={`0 0 ${size} ${size}`}
        width={size}
        height={size}
        className="animate-[spin_800ms_linear_infinite] motion-reduce:animate-[pulse_1.2s_ease-in-out_infinite]"
        aria-hidden="true"
      >
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="currentColor"
          strokeWidth={2}
          strokeLinecap="round"
          strokeDasharray={`${circumference * 0.75} ${circumference}`}
        />
      </svg>
    </span>
  );
}

/** Progress bar (6.47): track 4 on the neutral ink, accent fill, determinate only. Wraps the library bar. */
export function Progress({
  value,
  label,
  className,
}: {
  /** 0 to 1. */
  value: number;
  label: string;
  className?: string;
}) {
  const clamped = Math.min(1, Math.max(0, value));
  return (
    <div
      data-ui="progress"
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(clamped * 100)}
      className={cn('w-full', className)}
    >
      <Progressbar
        progress={clamped}
        colors={{
          trackBgIos: 'bg-pax-tertiary',
          trackBgMaterial: 'bg-pax-tertiary',
          activeBgIos: 'bg-pax-fill',
          activeBgMaterial: 'bg-pax-fill',
        }}
        className="h-1! w-full"
      />
    </div>
  );
}

const NOTICE_ICON = {
  warning: AlertTriangle,
  info: Info,
  error: AlertCircle,
  success: CheckCircle2,
} as const;
const NOTICE_FILL = {
  warning: 'bg-pax-warning-container',
  info: 'bg-pax-info-container',
  error: 'bg-pax-danger-container',
  success: 'bg-pax-success-container',
} as const;
const NOTICE_INK = {
  warning: 'text-pax-warning',
  info: 'text-pax-info',
  error: 'text-pax-danger',
  success: 'text-pax-success',
} as const;

/**
 * Notice (B-6, K-16): at least 44 high, r12, the solid tone container, a 20 icon in the tone colour, a 15 medium
 * title, body text in primary, an optional trailing text action or info control. `stale` is the stale banner
 * (K-26): the warning tone in one line. Extra `data-*` attributes go to the root.
 */
export function Notice({
  tone,
  title,
  children,
  action,
  info,
  stale = false,
  className,
  ...data
}: {
  tone: 'warning' | 'info' | 'error' | 'success';
  title?: string;
  children?: ReactNode;
  /** Optional trailing text button. */
  action?: { label: string; onClick: () => void };
  /** Optional trailing info control (an `InfoButton`). */
  info?: ReactNode;
  /** Stale banner form. */
  stale?: boolean;
  className?: string;
} & { [key: `data-${string}`]: string | undefined }) {
  const Icon = NOTICE_ICON[tone];
  return (
    <div
      data-ui="notice"
      data-tone={tone}
      {...data}
      role={tone === 'error' ? 'alert' : 'note'}
      className={cn(
        'flex min-h-notice w-full gap-3 rounded-notice px-4',
        stale || !children ? 'items-center py-2.5' : 'items-start py-3',
        NOTICE_FILL[tone],
        className
      )}
    >
      <Icon aria-hidden="true" className={cn('size-glyph shrink-0', NOTICE_INK[tone])} />
      <div className="min-w-0 flex-1">
        {title && <p className={cn(TYPE.subhead, 'font-medium text-pax-primary')}>{title}</p>}
        {children && (
          <div
            className={cn(TYPE.subhead, title ? 'mt-0.5 text-pax-secondary' : 'text-pax-primary')}
          >
            {children}
          </div>
        )}
      </div>
      {info}
      {action && (
        <button
          type="button"
          data-ui="notice-action"
          onClick={action.onClick}
          className={cn(
            HIT,
            FOCUS,
            TYPE.rowSubStrong,
            'shrink-0 self-center rounded-6 text-pax-action-text active:bg-pax-state-pressed'
          )}
        >
          {action.label}
        </button>
      )}
    </div>
  );
}

/** Step indicator (6.53): N bar segments, 4 tall, gap 4; done and current in accent. */
export function StepIndicator({
  current,
  total,
  label,
  className,
}: {
  /** 1-based current step. */
  current: number;
  total: number;
  /** Accessible text, e.g. "Step 2 of 4"; built by the caller from its wording file. */
  label: string;
  className?: string;
}) {
  return (
    <div
      data-ui="step-indicator"
      role="img"
      aria-label={label}
      className={cn('flex w-full gap-1', className)}
    >
      {Array.from({ length: total }, (_, index) => (
        <span
          key={index}
          className={cn(
            'h-1 flex-1 rounded-full',
            index < current ? 'bg-pax-fill' : 'bg-pax-tertiary'
          )}
        />
      ))}
    </div>
  );
}

/** Dot pager (6.52): decorative, swipe only. */
export function DotPager({
  count,
  active,
  className,
}: {
  count: number;
  active: number;
  className?: string;
}) {
  return (
    <div aria-hidden="true" className={cn('flex justify-center gap-2', className)}>
      {Array.from({ length: count }, (_, index) => (
        <span
          key={index}
          data-active={index === active || undefined}
          className={cn(
            'size-2 rounded-full transition-colors motion-reduce:transition-none duration-normal',
            index === active ? 'bg-pax-strong' : 'bg-pax-tertiary'
          )}
        />
      ))}
    </div>
  );
}

const STATUS_GLYPH: Record<StatusRole, typeof Check> = {
  success: Check,
  danger: XCircle,
  warning: AlertTriangle,
  info: Info,
};

/** Status pill: 32 tall floating confirmation ("Copied"), muted fill in the role colour, never a target. */
export function StatusPill({
  role = 'success',
  glyph,
  children,
  className,
}: {
  role?: StatusRole;
  /** Replaces the role glyph (an offline glyph for a connection state). */
  glyph?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  const Glyph = STATUS_GLYPH[role];
  return (
    <div
      role="status"
      data-ui="status-pill"
      className={cn(
        'pointer-events-none z-toast inline-flex min-h-control-sm items-center gap-2 rounded-full px-3 [&_svg]:size-icon-sm [&_svg]:shrink-0',
        TYPE.rowSubStrong,
        ROLE_SOFT[role],
        ROLE_INK[role],
        className
      )}
    >
      {glyph ? <span aria-hidden="true">{glyph}</span> : <Glyph aria-hidden="true" />}
      {children}
    </div>
  );
}

/** Field status line: glyph 16 + 15/20 in the role colour under a field, with an optional trailing text button. */
export function FieldStatus({
  state,
  children,
  action,
  id,
  className,
}: {
  state: 'success' | 'danger' | 'checking';
  children: ReactNode;
  action?: { label: string; onClick: () => void };
  id?: string;
  className?: string;
}) {
  const ink =
    state === 'success'
      ? 'text-pax-success'
      : state === 'danger'
        ? 'text-pax-danger'
        : 'text-pax-secondary';
  return (
    <div
      id={id}
      aria-live="polite"
      data-ui="field-status"
      className={cn('mt-2 flex items-center gap-2 px-1', TYPE.rowSub, ink, className)}
    >
      {state === 'checking' ? (
        <Spinner size={16} />
      ) : state === 'success' ? (
        <Check aria-hidden="true" className="size-4 shrink-0" />
      ) : (
        <AlertCircle aria-hidden="true" className="size-4 shrink-0" />
      )}
      <span className="min-w-0 flex-1">{children}</span>
      {action && (
        <button
          type="button"
          onClick={action.onClick}
          className={cn(
            HIT,
            FOCUS,
            TYPE.rowSubStrong,
            'shrink-0 rounded-6 text-pax-action-text active:opacity-60'
          )}
        >
          {action.label}
        </button>
      )}
    </div>
  );
}
