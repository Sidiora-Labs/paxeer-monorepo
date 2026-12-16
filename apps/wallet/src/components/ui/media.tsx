'use client';

import { type PointerEvent, type ReactNode, useRef, useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { X } from 'lucide-react';
import { cn } from '@/lib/cn';
import { IconButton } from './controls';
import { FOCUS, TYPE } from './kit-styles';

/* ------------------------------------------------------------------ chart block (6.38) */

export function PriceChart({
  points,
  trend,
  label,
  loading = false,
  empty,
  onScrub,
  scrubLabel,
  height = 200,
  className,
}: {
  points: readonly number[];
  trend: 'up' | 'down' | 'flat';
  /** Accessible summary of the range. */
  label: string;
  loading?: boolean;
  /** Footnote shown under a flat line when there is no data. */
  empty?: ReactNode;
  /** Scrub position as a point index, or null when released. */
  onScrub?: (index: number | null) => void;
  /** Time label above the scrub line. */
  scrubLabel?: (index: number) => ReactNode;
  height?: number;
  className?: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [scrub, setScrub] = useState<number | null>(null);
  if (loading) {
    return (
      <div
        aria-hidden="true"
        className={cn('w-full bg-[var(--color-overlay-shimmer)]', className)}
        style={{ height }}
      />
    );
  }
  const width = 375;
  const series = points.length > 1 ? points : [0, 0];
  const min = Math.min(...series);
  const max = Math.max(...series);
  const span = max - min || 1;
  const x = (index: number) => (index / (series.length - 1)) * width;
  const y = (value: number) =>
    points.length > 1 && max !== min ? 8 + (1 - (value - min) / span) * (height - 16) : height / 2;
  const path = series
    .map((value, index) => `${index ? 'L' : 'M'}${x(index).toFixed(2)},${y(value).toFixed(2)}`)
    .join(' ');
  const stroke =
    points.length < 2 || trend === 'flat'
      ? 'var(--color-text-tertiary)'
      : trend === 'up'
        ? 'var(--color-status-success)'
        : 'var(--color-status-danger)';
  const move = (clientX: number) => {
    const rect = box.current?.getBoundingClientRect();
    if (!rect || points.length < 2) return;
    const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    const index = Math.round(ratio * (series.length - 1));
    setScrub(index);
    onScrub?.(index);
  };
  const release = () => {
    setScrub(null);
    onScrub?.(null);
  };
  return (
    <div className={cn('w-full', className)}>
      <div
        ref={box}
        role="img"
        aria-label={label}
        data-ui="price-chart"
        className="relative w-full touch-pan-y select-none"
        style={{ height }}
        onPointerDown={(event) => move(event.clientX)}
        onPointerMove={(event) =>
          (event.buttons || event.pointerType === 'mouse') && move(event.clientX)
        }
        onPointerUp={release}
        onPointerLeave={release}
      >
        <svg
          viewBox={`0 0 ${width} ${height}`}
          preserveAspectRatio="none"
          className="size-full overflow-visible"
        >
          <path
            d={path}
            fill="none"
            stroke={stroke}
            strokeWidth={2}
            vectorEffect="non-scaling-stroke"
            strokeLinejoin="round"
          />
        </svg>
        {scrub !== null && (
          <>
            <span
              aria-hidden="true"
              className="absolute inset-y-0 w-px bg-pax-tertiary"
              style={{ left: `${(scrub / (series.length - 1)) * 100}%` }}
            />
            <span
              aria-hidden="true"
              className="absolute size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full shadow-[0_0_0_2px_var(--color-surface-raised)]"
              style={{
                left: `${(scrub / (series.length - 1)) * 100}%`,
                top: `${(y(series[scrub]) / height) * 100}%`,
                background: stroke,
              }}
            />
            {scrubLabel && (
              <span
                className={cn(
                  'absolute -top-5 -translate-x-1/2 whitespace-nowrap text-pax-secondary',
                  TYPE.footnote
                )}
                style={{ left: `${(scrub / (series.length - 1)) * 100}%` }}
              >
                {scrubLabel(scrub)}
              </span>
            )}
          </>
        )}
      </div>
      {points.length < 2 && empty && (
        <p className={cn('mt-2 text-center text-pax-tertiary', TYPE.footnote)}>{empty}</p>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ QR card (6.39) */

export function QrCard({
  value,
  label,
  centreMark,
  size = 200,
  className,
}: {
  value: string;
  label: string;
  /** 200 on the phone; 240 in the desktop receive dialog. */
  size?: 200 | 240;
  /** Slot `qr-centre-mark`, 28. */
  centreMark?: ReactNode;
  className?: string;
}) {
  return (
    <div
      role="img"
      aria-label={label}
      data-ui="qr-card"
      className={cn(
        'relative mx-auto rounded-16 bg-pax-qr-light p-3',
        size === 240 ? 'size-qr-lg' : 'size-qr',
        className
      )}
    >
      <QRCodeSVG
        value={value}
        size={size - 24}
        level="H"
        bgColor="var(--color-qr-light)"
        fgColor="var(--color-qr-dark)"
        className="size-full"
      />
      {centreMark && (
        <span className="absolute left-1/2 top-1/2 flex size-[62px] -translate-x-1/2 -translate-y-1/2 items-center justify-center bg-pax-qr-light">
          <span className="flex size-[46px] items-center justify-center rounded-12 bg-pax-qr-light text-pax-qr-dark [&>*]:size-7">
            {centreMark}
          </span>
        </span>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ carousel (6.54) and banner (6.55) */

export function Carousel({
  label,
  children,
  full = false,
  onIndexChange,
  className,
}: {
  label: string;
  children: ReactNode;
  /** Welcome carousel: full-width pages. */
  full?: boolean;
  onIndexChange?: (index: number) => void;
  className?: string;
}) {
  const drag = useRef<{
    id: number;
    x: number;
    started: number;
    left: number;
    index: number;
    moved: boolean;
    snap: string;
    behavior: string;
  } | null>(null);
  const suppressClick = useRef(false);
  const geometry = (element: HTMLDivElement) => {
    const styles = getComputedStyle(element);
    const page = element.firstElementChild as HTMLElement | null;
    const pitch = Math.max(
      1,
      (page?.offsetWidth ?? element.clientWidth) + (parseFloat(styles.columnGap) || 0)
    );
    const direction = styles.direction === 'rtl' ? -1 : 1;
    const index = Math.max(
      0,
      Math.min(element.childElementCount - 1, Math.round((direction * element.scrollLeft) / pitch))
    );
    return { pitch, direction, index };
  };
  const goTo = (element: HTMLDivElement, index: number) => {
    const { pitch, direction } = geometry(element);
    const page = Math.max(0, Math.min(element.childElementCount - 1, index));
    element.scrollTo({ left: direction * page * pitch, behavior: 'instant' });
  };
  const release = (event: PointerEvent<HTMLDivElement>, cancelled = false) => {
    const start = drag.current;
    if (!start || start.id !== event.pointerId) return;
    const element = event.currentTarget;
    const { pitch, direction } = geometry(element);
    const distance = (start.x - event.clientX) * direction;
    const elapsed = Math.max(1, event.timeStamp - start.started);
    const advance =
      !cancelled &&
      start.moved &&
      (Math.abs(distance) >= pitch * 0.2 ||
        (Math.abs(distance) >= 8 && Math.abs(distance) / elapsed >= 0.5));
    drag.current = null;
    suppressClick.current = start.moved;
    element.style.scrollSnapType = start.snap;
    element.style.scrollBehavior = start.behavior;
    goTo(element, start.index + (advance ? Math.sign(distance) : 0));
    if (element.hasPointerCapture?.(event.pointerId))
      element.releasePointerCapture(event.pointerId);
  };
  return (
    <div
      role="region"
      aria-roledescription="carousel"
      aria-label={label}
      data-ui="carousel"
      tabIndex={0}
      onKeyDown={(event) => {
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
        const element = event.currentTarget;
        const { index, direction } = geometry(element);
        event.preventDefault();
        goTo(element, index + (event.key === 'ArrowRight' ? 1 : -1) * direction);
      }}
      onPointerDown={(event) => {
        if (
          (event.pointerType !== 'mouse' && event.pointerType !== 'pen') ||
          event.button !== 0 ||
          drag.current
        )
          return;
        const element = event.currentTarget;
        suppressClick.current = false;
        drag.current = {
          id: event.pointerId,
          x: event.clientX,
          started: event.timeStamp,
          left: element.scrollLeft,
          index: geometry(element).index,
          moved: false,
          snap: element.style.scrollSnapType,
          behavior: element.style.scrollBehavior,
        };
        // Native snap must yield while the pointer is moving the strip.
        element.style.scrollSnapType = 'none';
        element.style.scrollBehavior = 'auto';
      }}
      onPointerMove={(event) => {
        const start = drag.current;
        if (!start || start.id !== event.pointerId) return;
        const element = event.currentTarget;
        const delta = event.clientX - start.x;
        if (!start.moved && Math.abs(delta) < 5) return;
        if (!start.moved) element.setPointerCapture?.(event.pointerId);
        start.moved = true;
        event.preventDefault();
        element.scrollLeft = start.left - delta;
      }}
      onPointerUp={(event) => release(event)}
      onPointerCancel={(event) => release(event, true)}
      onLostPointerCapture={(event) => release(event, true)}
      onPointerLeave={(event) => {
        if (drag.current && !drag.current.moved) release(event, true);
      }}
      onDragStart={(event) => {
        if (drag.current) event.preventDefault();
      }}
      onClickCapture={(event) => {
        if (!suppressClick.current) return;
        suppressClick.current = false;
        event.preventDefault();
        event.stopPropagation();
      }}
      onScroll={(event) => {
        onIndexChange?.(geometry(event.currentTarget).index);
      }}
      className={cn(
        'flex w-full select-none snap-x snap-mandatory overflow-x-auto overscroll-x-contain outline-none [scrollbar-width:none] [&::-webkit-scrollbar]:hidden',
        FOCUS,
        full
          ? '[&>*]:w-full [&>*]:shrink-0 [&>*]:snap-start'
          : 'gap-2 px-4 scroll-px-4 [&>*]:w-[calc(100%-1.5rem)] [&>*]:shrink-0 [&>*]:snap-start',
        className
      )}
    >
      {children}
    </div>
  );
}

export function Banner({
  eyebrow,
  children,
  art,
  onDismiss,
  dismissLabel = 'Dismiss',
  onClick,
  className,
}: {
  eyebrow?: string;
  children: ReactNode;
  /** Slot `banner-art`, 64 x 48. */
  art?: ReactNode;
  onDismiss?: () => void;
  dismissLabel?: string;
  onClick?: () => void;
  className?: string;
}) {
  return (
    <div
      data-ui="banner"
      className={cn(
        'relative flex h-[100px] w-full items-center gap-4 overflow-hidden rounded-16 bg-pax-card pl-4 pr-4',
        'bg-[linear-gradient(var(--color-action-primary-muted),var(--color-action-primary-muted))]',
        'shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--color-action-primary)_24%,transparent)]',
        className
      )}
    >
      <button
        type="button"
        data-ui="banner-action"
        onClick={onClick}
        className="absolute inset-0 rounded-16 outline-none focus-visible:shadow-[inset_0_0_0_2px_var(--color-focus-ring)]"
        aria-label={typeof children === 'string' ? children : eyebrow}
      />
      <div className="pointer-events-none relative min-w-0 flex-1">
        {eyebrow && <p className={cn('text-pax-secondary', TYPE.eyebrow)}>{eyebrow}</p>}
        <p className={cn('line-clamp-2 text-pax-primary', TYPE.body)}>{children}</p>
      </div>
      {art && <div className="pointer-events-none relative h-12 w-16 shrink-0">{art}</div>}
      {onDismiss && (
        <IconButton
          label={dismissLabel}
          glyph={20}
          onClick={onDismiss}
          className="absolute right-0 top-0 text-pax-tertiary"
        >
          <X aria-hidden="true" />
        </IconButton>
      )}
    </div>
  );
}
