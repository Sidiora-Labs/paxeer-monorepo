'use client';

import { type ReactNode, type RefObject, useId, useLayoutEffect, useRef, useState } from 'react';
import { ArrowUpDown } from 'lucide-react';
import { cn } from '@/lib/cn';
import type { TypeStep } from '@/theme/schema';
import { DESKTOP_RAMP, PHONE_RAMP } from '@/theme/tokens';
import { FOCUS, FOCUS_WITHIN, PRESS_SCALE_ICON, TYPE } from './kit-styles';

/* ------------------------------------------------------------------ stepped fit (K-10, R37) */

const FIT_FLOOR = '--font-size-fit-floor';
const COMPACT_UNITS: ReadonlyArray<readonly [number, string]> = [
  [1e12, 'T'],
  [1e9, 'B'],
  [1e6, 'M'],
  [1e3, 'K'],
];

function lengthInPx(value: string, rootPx: number): number {
  const text = value.trim();
  if (text.endsWith('rem')) return parseFloat(text) * rootPx;
  if (text.endsWith('px')) return parseFloat(text);
  return Number.NaN;
}

/** The ramp of the interface the document is in (`html[data-interface="desktop"]` takes the desktop ramp). */
export function activeRamp(): readonly TypeStep[] {
  return typeof document !== 'undefined' && document.documentElement.dataset.interface === 'desktop'
    ? DESKTOP_RAMP
    : PHONE_RAMP;
}

/**
 * The step a figure takes when it must fit `available` px; `needed` is its width at the role's size `max`.
 * The largest step of `ramp` not above `max` (and not below `floor`) at which the figure fits on one line;
 * when none does, the floor step with `compact: true` (the figure is then shortened, never shrunk further).
 */
export function fitFontSize(
  available: number,
  needed: number,
  max: number,
  ramp: readonly TypeStep[],
  floor: number
): { size: number; lineHeight: number; compact: boolean } {
  const steps = ramp.filter(([size]) => size <= max && size >= floor).sort((a, b) => b[0] - a[0]);
  const top = steps[0] ?? ([max, max] as const);
  if (available <= 0 || needed <= available)
    return { size: top[0], lineHeight: top[1], compact: false };
  for (const [size, lineHeight] of steps) {
    if ((needed * size) / max <= available) return { size, lineHeight, compact: false };
  }
  const bottom = steps[steps.length - 1] ?? top;
  return { size: bottom[0], lineHeight: bottom[1], compact: true };
}

/** Two decimals at most, trailing zeros dropped, the integer part grouped in threes ("12,345.6"). */
function plainFigure(value: number): string {
  const [whole, fraction = ''] = Math.abs(value).toFixed(2).split('.');
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const tail = fraction.replace(/0+$/, '');
  return `${value < 0 ? '-' : ''}${grouped}${tail ? `.${tail}` : ''}`;
}

/**
 * A figure shortened with K, M, B or T (R37, 165 N12): "$1,234,567,890.12" becomes "$1.23B". At most three integer
 * digits stand before the mark (999,995 becomes "1M", never "1000K"); beyond 999.99T the figure takes the exponent
 * form ("1e15", "1.23e21"). Below a thousand the figure is left as written. The text around the number stays; text without a number is returned as it is. Never an ellipsis.
 */
export function compactFigure(text: string): string {
  const match = /^(\D*?)(-?\d[\d,]*(?:\.\d+)?(?:e[+-]?\d+)?)(.*)$/is.exec(text);
  if (!match) return text;
  const [, before, digits, after] = match;
  const value = Number(digits.replace(/,/g, ''));
  if (!Number.isFinite(value)) return text;
  const size = Math.abs(value);
  // Below a thousand the figure is left as written (a small amount keeps all its decimals).
  if (size < 1000) return text;
  for (let index = COMPACT_UNITS.length - 1; index >= 0; index -= 1) {
    const [unit, mark] = COMPACT_UNITS[index];
    const next = COMPACT_UNITS[index - 1];
    if (next && size >= next[0]) continue;
    // Rounded to two decimals the figure may reach 1000 of this unit: it then belongs to the next one.
    if (Number((size / unit).toFixed(2)) >= 1000 && next) continue;
    if (Number((size / unit).toFixed(2)) >= 1000) break;
    return `${before}${plainFigure(value / unit)}${mark}${after}`;
  }
  const exponent = Math.floor(Math.log10(size));
  let mantissa = Number((size / 10 ** exponent).toFixed(2));
  let power = exponent;
  if (mantissa >= 10) {
    mantissa /= 10;
    power += 1;
  }
  return `${before}${value < 0 ? '-' : ''}${plainFigure(mantissa)}e${power}${after}`;
}

/**
 * Fits the text of `target` to its width by measurement, in steps of the interface's ramp: from the size its
 * classes give down to the fit floor (28 phone, 24 desktop); the line height follows the step. At the floor a
 * figure that still does not fit reports `onCompact(true)` (FitText shortens it); an input stays at the floor
 * and scrolls. Never wrapped, never an ellipsis. `measure` is a hidden copy of the whole text to measure (an
 * input cannot report its text width; a compacted figure is measured by its full form).
 */
export function useFitText(
  target: RefObject<HTMLElement | null>,
  key: unknown,
  {
    measure,
    onCompact,
  }: { measure?: RefObject<HTMLElement | null>; onCompact?: (compact: boolean) => void } = {}
) {
  useLayoutEffect(() => {
    const element = target.current;
    if (!element) return;
    let frame = 0;
    const fit = () => {
      element.style.fontSize = '';
      element.style.lineHeight = '';
      const style = getComputedStyle(element);
      const max = parseFloat(style.fontSize);
      const rootPx = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
      const floor = lengthInPx(style.getPropertyValue(FIT_FLOOR), rootPx) || 0;
      const probe = measure?.current ?? element;
      const result = fitFontSize(element.clientWidth, probe.scrollWidth, max, activeRamp(), floor);
      onCompact?.(result.compact);
      if (result.size === max && !result.compact) {
        element.dataset.fit = 'full';
        return;
      }
      element.style.fontSize = `var(--font-size-${result.size})`;
      element.style.lineHeight = `var(--line-height-${result.size})`;
      element.dataset.fit = result.compact ? 'compact' : 'step';
    };
    fit();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(fit);
    });
    observer.observe(element.parentElement ?? element);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [target, measure, key, onCompact]);
}

/**
 * A figure that fits its width in ramp steps (the wallet total, an amount): `TYPE.display` or `TYPE.amount`.
 * Text that still does not fit at the floor is shown compacted (K, M, B, T); its full form stays its name.
 */
export function FitText({
  children,
  size = 'amount',
  label,
  className,
}: {
  children: ReactNode;
  /** display: 44/52 semibold (R14); amount: 36/44 semibold. */
  size?: 'display' | 'amount';
  /** Accessible name when the visible figure needs one (a masked total). */
  label?: string;
  className?: string;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const measure = useRef<HTMLSpanElement>(null);
  const [compact, setCompact] = useState(false);
  const text =
    typeof children === 'string' || typeof children === 'number' ? String(children) : undefined;
  useFitText(ref, children, { measure, onCompact: setCompact });
  const shown = compact && text !== undefined ? compactFigure(text) : children;
  return (
    <span
      ref={ref}
      data-ui="fit-text"
      aria-label={label ?? (shown !== children ? text : undefined)}
      className={cn(
        'relative block w-full min-w-0 whitespace-nowrap',
        size === 'display' ? TYPE.display : TYPE.amount,
        className
      )}
    >
      {shown}
      <span
        aria-hidden="true"
        className="pointer-events-none invisible absolute inset-x-0 top-0 h-0 max-w-full overflow-hidden"
      >
        <span ref={measure} className="inline-block whitespace-nowrap">
          {children}
        </span>
      </span>
    </span>
  );
}

/* ------------------------------------------------------------------ amount cell (B-3, K-9) */

/**
 * Amount cell: 116 high on the card; label 13; the amount 36 semibold, tabular, fitted in ramp steps; the third
 * row holds the fiat value on the leading side and the balance with Max on the trailing side. Typed when
 * `onValueChange` is given, read-only otherwise. The token chip goes into `token`.
 */
export function AmountCell({
  label,
  value,
  onValueChange,
  placeholder = '0',
  token,
  fiat,
  balance,
  onMax,
  maxLabel = 'Max',
  error,
  quoting = false,
  inputLabel,
  surface = 'card',
  name,
  id,
  autoComplete = 'off',
  'aria-describedby': describedBy,
  className,
}: {
  /** "You pay", "You receive", "Amount". */
  label: ReactNode;
  value: string;
  onValueChange?: (value: string) => void;
  placeholder?: string;
  /** Token chip (B-12) on the trailing side of the amount. */
  token?: ReactNode;
  /** Fiat value of the amount; "—" when unknown. */
  fiat?: ReactNode;
  /** Balance line ("Balance 12.4"), shown before Max. */
  balance?: ReactNode;
  onMax?: () => void;
  maxLabel?: string;
  /** Replaces the fiat value in the destructive tone (exceeds balance). */
  error?: string;
  /** A quote is on its way: the fiat value shows a placeholder line. */
  quoting?: boolean;
  /** Accessible name of the amount input (defaults to the label when it is text). */
  inputLabel?: string;
  /** card on a page, raised inside a sheet. */
  surface?: 'card' | 'raised';
  /** Form name of the amount input. */
  name?: string;
  /** Id of the amount input (a label elsewhere may point at it). */
  id?: string;
  autoComplete?: string;
  /** Further descriptions of the amount input; the error line is added to them. */
  'aria-describedby'?: string;
  className?: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const mirror = useRef<HTMLSpanElement>(null);
  const labelId = useId();
  const errorId = useId();
  const [compact, setCompact] = useState(false);
  // A typed amount stays at the floor and scrolls; a shown amount is compacted there (R37).
  useFitText(box, value, { measure: mirror, onCompact: onValueChange ? undefined : setCompact });
  return (
    <section
      data-ui="amount-cell"
      aria-labelledby={labelId}
      className={cn(
        'flex min-h-amount-cell w-full flex-col justify-between gap-1 rounded-card p-4',
        FOCUS_WITHIN,
        surface === 'raised' ? 'bg-pax-raised-card' : 'bg-pax-card',
        className
      )}
    >
      <p id={labelId} className={cn('text-pax-secondary', TYPE.footnote)}>
        {label}
      </p>
      <div className="flex min-w-0 items-center gap-3">
        <div ref={box} className={cn('relative min-w-0 flex-1 whitespace-nowrap', TYPE.amount)}>
          {onValueChange ? (
            <>
              <input
                inputMode="decimal"
                name={name}
                id={id}
                autoComplete={autoComplete}
                placeholder={placeholder}
                value={value}
                aria-label={inputLabel ?? (typeof label === 'string' ? label : undefined)}
                aria-invalid={Boolean(error)}
                aria-describedby={
                  [describedBy, error ? errorId : undefined].filter(Boolean).join(' ') || undefined
                }
                onChange={(event) => onValueChange(event.target.value.replace(',', '.'))}
                className="w-full min-w-0 bg-transparent text-pax-primary caret-[var(--color-action-text)] outline-none placeholder:text-pax-tertiary"
              />
              <span
                aria-hidden="true"
                className="pointer-events-none invisible absolute inset-x-0 top-0 h-0 max-w-full overflow-hidden"
              >
                <span ref={mirror} className="inline-block whitespace-nowrap">
                  {value || placeholder}
                </span>
              </span>
            </>
          ) : (
            <>
              <span
                aria-hidden={compact || undefined}
                className={cn(value ? 'text-pax-primary' : 'text-pax-tertiary')}
              >
                {value && compact ? compactFigure(value) : value || '—'}
              </span>
              {value && compact && <span className="sr-only">{value}</span>}
              <span
                aria-hidden="true"
                className="pointer-events-none invisible absolute inset-x-0 top-0 h-0 max-w-full overflow-hidden"
              >
                <span ref={mirror} className="inline-block whitespace-nowrap">
                  {value || '—'}
                </span>
              </span>
            </>
          )}
        </div>
        {token && <div className="shrink-0">{token}</div>}
      </div>
      <div
        className={cn(
          'flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1',
          TYPE.footnote
        )}
      >
        <span className="min-w-0">
          {error ? (
            <span id={errorId} aria-live="polite" className="text-pax-danger">
              {error}
            </span>
          ) : quoting ? (
            <span
              aria-hidden="true"
              className="block h-3 w-shimmer-line animate-pulse rounded-full bg-pax-control"
            />
          ) : (
            <span className="text-pax-secondary tabular-nums">{fiat ?? '—'}</span>
          )}
        </span>
        {(balance || onMax) && (
          <span className="flex shrink-0 items-center gap-2 text-pax-secondary tabular-nums">
            {balance}
            {onMax && (
              <button
                type="button"
                data-ui="max"
                onClick={onMax}
                className={cn('group inline-flex h-hit items-center rounded-full', FOCUS)}
              >
                <span
                  className={cn(
                    'inline-flex h-control-xs items-center rounded-full bg-pax-control px-2.5 text-pax-action-text group-active:bg-pax-pressed',
                    TYPE.badge
                  )}
                >
                  {maxLabel}
                </span>
              </button>
            )}
          </span>
        )}
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ flip disc and pair (B-13, K-14) */

/** Flip control: a 44 disc on the control fill with the float shadow. */
export function FlipDisc({
  label,
  onFlip,
  disabled,
  className,
}: {
  label: string;
  onFlip: () => void;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <button
      type="button"
      data-ui="flip"
      aria-label={label}
      onClick={onFlip}
      disabled={disabled}
      className={cn(
        'inline-flex size-flip items-center justify-center rounded-full bg-pax-control text-pax-primary shadow-float active:bg-pax-pressed disabled:text-pax-disabled',
        '[&_svg]:size-glyph',
        PRESS_SCALE_ICON,
        FOCUS,
        className
      )}
    >
      <ArrowUpDown aria-hidden="true" />
    </button>
  );
}

/** Two amount cells on a 4 seam with the flip disc on the seam. */
export function AmountPair({
  top,
  bottom,
  onFlip,
  flipLabel = 'Switch direction',
  flipDisabled,
  className,
}: {
  top: ReactNode;
  bottom: ReactNode;
  onFlip?: () => void;
  flipLabel?: string;
  flipDisabled?: boolean;
  className?: string;
}) {
  return (
    <div data-ui="amount-pair" className={cn('relative flex flex-col gap-seam', className)}>
      {top}
      {bottom}
      {onFlip && (
        <FlipDisc
          label={flipLabel}
          onFlip={onFlip}
          disabled={flipDisabled}
          className="absolute left-1/2 top-1/2 z-header -translate-x-1/2 -translate-y-1/2"
        />
      )}
    </div>
  );
}
