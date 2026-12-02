'use client';

/**
 * The desktop toast stack: top end of the window, below the header, one message at a time.
 * A toast is a status message only: it carries no focusable control (no close, no
 * action), every toast leaves on its timer, and the pointer resting on the stack holds that timer.
 * It takes the shell's toasts through the kit's desktop sink. Its root is a body-level layer that
 * carries `data-overlay-keep`, so toasts stay readable while a dialog is open.
 */
import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { CheckCircle2, CircleAlert, Info } from 'lucide-react';
import { prefersReducedMotion } from '@/components/ui/overlay/layers';
import { MOTION_TOKENS_MS } from '@/theme/motion';
import type { ToastInput } from '../context';
import { setDesktopToastSink, SvgIcon, TOAST_MS } from '../kit';
import { useDesktopCopy } from './copy';
import { DESKTOP_VAR } from './presentation';
import { TOAST_EXIT, TOAST_MOTION_CSS } from './styles';
import { useDesktopReducedMotion } from './useDesktopScene';

export type DesktopToast = ToastInput & { id: string };

export const TOAST_VISIBLE = 1;

type Dismisser = (id: string) => void;
let dismisser: Dismisser | null = null;

/** Ends a desktop toast early (the handle of a toast calls it). */
export function dismissDesktopToast(id: string): void {
  dismisser?.(id);
}

function ToastIcon({ toast }: { toast: DesktopToast }) {
  if (toast.icon) return <SvgIcon name={toast.icon} className="size-glyph text-pax-secondary" />;
  if (toast.variant === 'success')
    return <CheckCircle2 aria-hidden="true" className="size-glyph text-pax-success" />;
  if (toast.variant === 'destructive')
    return <CircleAlert aria-hidden="true" className="size-glyph text-pax-danger" />;
  return <Info aria-hidden="true" className="size-glyph text-pax-info" />;
}

export function ToastStack(): JSX.Element | null {
  const copy = useDesktopCopy();
  const [toasts, setToasts] = useState<DesktopToast[]>([]);
  const [leaving, setLeaving] = useState<string | null>(null);
  const reduce = useDesktopReducedMotion();
  const timers = useRef(
    new Map<string, { left: number; started: number; handle: number | null; exiting: boolean }>()
  );
  const paused = useRef(false);
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  const dismiss = useCallback((id: string) => {
    const timer = timers.current.get(id);
    if (!timer || timer.exiting) return;
    if (timer?.handle != null) window.clearTimeout(timer.handle);
    const remove = () => {
      timers.current.delete(id);
      setToasts((all) => all.filter((t) => t.id !== id));
      setLeaving((current) => (current === id ? null : current));
    };
    if (prefersReducedMotion()) remove();
    else {
      timer.exiting = true;
      timer.handle = window.setTimeout(remove, MOTION_TOKENS_MS.page);
      setLeaving(id);
    }
  }, []);

  useEffect(() => {
    if (!reduce || !leaving) return;
    const timer = timers.current.get(leaving);
    if (timer?.handle != null) window.clearTimeout(timer.handle);
    timers.current.delete(leaving);
    setToasts((all) => all.filter((toast) => toast.id !== leaving));
    setLeaving(null);
  }, [reduce, leaving]);

  const run = useCallback(
    (id: string) => {
      const timer = timers.current.get(id);
      if (!timer || timer.exiting || paused.current) return;
      timer.started = Date.now();
      timer.handle = window.setTimeout(() => dismiss(id), timer.left);
    },
    [dismiss]
  );

  useEffect(() => {
    dismisser = dismiss;
    setDesktopToastSink((toast) => {
      timers.current.forEach((timer) => timer.handle != null && window.clearTimeout(timer.handle));
      timers.current.clear();
      setToasts([toast]);
      setLeaving(null);
      // No toast waits for an answer: an action passed by a caller is not drawn and does not hold it.
      const left = toast.duration !== undefined && toast.duration > 0 ? toast.duration : TOAST_MS;
      timers.current.set(toast.id, { left, started: 0, handle: null, exiting: false });
      run(toast.id);
    });
    const all = timers.current;
    return () => {
      setDesktopToastSink(null);
      if (dismisser === dismiss) dismisser = null;
      all.forEach((timer) => timer.handle != null && window.clearTimeout(timer.handle));
      all.clear();
    };
  }, [dismiss, run]);

  const pause = () => {
    if (paused.current) return;
    paused.current = true;
    timers.current.forEach((timer) => {
      if (timer.handle == null || timer.exiting) return;
      window.clearTimeout(timer.handle);
      timer.handle = null;
      timer.left = Math.max(0, timer.left - (Date.now() - timer.started));
    });
  };
  const resume = () => {
    if (!paused.current) return;
    paused.current = false;
    timers.current.forEach((_, id) => run(id));
  };

  const style = {
    zIndex: DESKTOP_VAR.zToast,
    top: `calc(${DESKTOP_VAR.header} + var(--space-4))`,
  } as CSSProperties;
  if (!mounted) return null;
  return createPortal(
    <section
      data-overlay-keep=""
      aria-label={copy.desktop.notifications}
      data-toast-stack=""
      className="pointer-events-none fixed end-4 flex w-toast max-w-[calc(100vw-2*var(--space-4))] flex-col gap-2"
      style={style}
      onPointerEnter={pause}
      onPointerLeave={resume}
    >
      <style>{TOAST_MOTION_CSS}</style>
      <div
        className="sr-only"
        role="alert"
        aria-live="assertive"
        aria-atomic="true"
        data-toast-error=""
      >
        {toasts[0]?.variant === 'destructive'
          ? [toasts[0].title, toasts[0].description].filter(Boolean).join(' ')
          : ''}
      </div>
      {toasts.slice(0, TOAST_VISIBLE).map((toast) => (
        <div
          key={toast.id}
          data-toast={toast.variant ?? 'default'}
          role="status"
          aria-live="polite"
          aria-atomic="true"
          data-state={leaving === toast.id ? 'closed' : 'open'}
          className={`pointer-events-auto flex min-w-0 items-start gap-3 rounded-card bg-pax-popover p-3 text-subhead text-pax-primary shadow-float ${reduce ? '' : leaving === toast.id ? TOAST_EXIT : 'animate-toast-enter'}`}
        >
          <span data-toast-icon="" className="flex min-h-6 shrink-0 items-center">
            <ToastIcon toast={toast} />
          </span>
          <div className="min-w-0 flex-1 py-0.5">
            <p data-toast-title="" className="break-words font-semibold">
              {toast.title}
            </p>
            {toast.description ? (
              <p data-toast-description="" className="break-words text-footnote text-pax-secondary">
                {toast.description}
              </p>
            ) : null}
          </div>
        </div>
      ))}
    </section>,
    document.body
  );
}
