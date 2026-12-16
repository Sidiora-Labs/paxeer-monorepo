'use client';

import {
  type ButtonHTMLAttributes,
  type HTMLAttributes,
  type InputHTMLAttributes,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type TextareaHTMLAttributes,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { Toggle } from 'konsta/react';
import { AlertCircle, AlertTriangle, ChevronDown, ChevronLeft, X } from 'lucide-react';
import { cn } from '@/lib/cn';
import { IconButton } from './controls';
import { Spinner } from './feedback';
import { IconDisc } from './disc';
import { FitText } from './amount';
import {
  FOCUS,
  FOCUS_INSET,
  PRESS_FILL,
  PRESS_OVERLAY,
  PRESS_SCALE,
  PRESS_SCALE_ICON,
  STROKE_INPUT,
  ROLE_INK,
  TYPE,
  type StatusRole,
} from './kit-styles';

/* ------------------------------------------------------------------ buttons (6.1–6.4) */

export type ButtonVariant = 'primary' | 'secondary' | 'danger' | 'text' | 'text-muted' | 'quiet';
export type ButtonSize = 'block' | 'inline' | 'compact';

/** Fills per variant (B-1): the main button on the fill role, pressed on its own role (R23). */
const BUTTON_FILL: Record<ButtonVariant, string> = {
  primary: cn('bg-pax-fill text-pax-on-fill', PRESS_FILL),
  secondary: 'bg-pax-control text-pax-primary active:bg-pax-pressed',
  danger: cn('bg-pax-danger-container text-pax-danger', PRESS_OVERLAY),
  text: 'bg-transparent text-pax-action-text active:bg-pax-state-pressed',
  'text-muted': 'bg-transparent text-pax-secondary active:bg-pax-state-pressed',
  quiet: 'bg-transparent text-pax-primary active:bg-pax-control',
};
const FILLED: readonly ButtonVariant[] = ['primary', 'secondary', 'danger'];

export function Button({
  variant = 'primary',
  size,
  loading = false,
  busyLabel,
  leading,
  trailing,
  statusDot,
  shake,
  className,
  type = 'button',
  children,
  disabled,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
  /** block: the main button, full width 52 (desktop 48); inline: 48, content + 24 each side (min 120); compact: 44 on the phone, 32 on the desktop (R39). */
  size?: ButtonSize;
  loading?: boolean;
  /** Progress label shown with the spinner while busy ("Sending…"); the button keeps its width (K-3). */
  busyLabel?: ReactNode;
  /** Leading glyph 20; replaced by the spinner while loading. */
  leading?: ReactNode;
  trailing?: ReactNode;
  /** Text variant status dot (6, 4 after the label, `action.primary` unless a role is given), announced through its label. */
  statusDot?: { role?: StatusRole; label: string };
  /** One-shot horizontal shake (F-4): change the value (a counter or a state name) to shake once more; falsy = none. */
  shake?: string | number | false | null;
  children?: ReactNode;
}) {
  const filled = FILLED.includes(variant);
  const resolvedSize = size ?? 'inline';
  const unavailable = loading || disabled;
  return (
    <button
      type={type}
      data-ui="button"
      data-variant={variant}
      className={cn(
        'relative inline-flex shrink-0 items-center justify-center gap-2 rounded-full select-none disabled:cursor-not-allowed',
        TYPE.button,
        FOCUS,
        BUTTON_FILL[variant],
        PRESS_SCALE,
        disabled &&
          !loading &&
          filled &&
          'bg-pax-control text-pax-secondary shadow-none active:scale-100 active:bg-pax-control active:shadow-none',
        disabled &&
          !loading &&
          !filled &&
          'text-pax-disabled active:scale-100 active:bg-transparent',
        loading && 'active:scale-100',
        resolvedSize === 'block' && 'h-button w-full px-6',
        resolvedSize === 'inline' &&
          (filled ? 'h-control-lg min-w-button-min px-6' : 'min-h-hit min-w-hit px-4'),
        // R39: the phone measures the element itself, so the compact button is 44 there; 32 only on the desktop.
        resolvedSize === 'compact' &&
          cn('h-hit min-w-hit px-4 dense:h-control-sm dense:min-w-0', TYPE.rowSubStrong),
        shake && 'animate-shake',
        className
      )}
      key={shake ? `shake-${shake}` : undefined}
      data-shake={shake ? 'true' : undefined}
      aria-busy={loading || undefined}
      aria-disabled={unavailable || undefined}
      disabled={unavailable}
      {...props}
    >
      {leading && (
        <span aria-hidden="true" className="inline-flex shrink-0 [&_svg]:size-glyph">
          {loading ? <Spinner size={20} /> : leading}
        </span>
      )}
      {busyLabel !== undefined && !leading ? (
        // Both labels share one grid cell, so the button is as wide as the wider of them in both states.
        <span className="grid min-w-0 [grid-template-areas:'label'] [&>*]:[grid-area:label]">
          <span
            className={cn('inline-flex items-center justify-center gap-2', loading && 'invisible')}
          >
            {children}
          </span>
          <span
            aria-hidden={!loading}
            className={cn('inline-flex items-center justify-center gap-2', !loading && 'invisible')}
          >
            {loading && <Spinner size={20} />}
            {busyLabel}
          </span>
        </span>
      ) : (
        <>
          {children !== undefined && children !== null && (
            <span
              className={cn('inline-flex items-center gap-2', loading && !leading && 'invisible')}
            >
              {children}
            </span>
          )}
          {loading && !leading && (
            <Spinner
              size={20}
              className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2"
            />
          )}
        </>
      )}
      {statusDot && (
        <>
          <span
            aria-hidden="true"
            className={cn(
              '-ml-1 size-1.5 shrink-0 rounded-full',
              statusDot.role ? cn('bg-current', ROLE_INK[statusDot.role]) : 'bg-pax-action-text'
            )}
          />
          <span className="sr-only">{statusDot.label}</span>
        </>
      )}
      {trailing && (
        <span aria-hidden="true" className="inline-flex shrink-0 [&_svg]:size-icon-sm">
          {trailing}
        </span>
      )}
    </button>
  );
}

/** Button pair (6.5): side by side halves, or stacked (primary on top). */
export function ButtonPair({
  children,
  vertical = false,
  destructive = false,
  className,
}: {
  /** Two buttons: horizontal = [secondary, primary]; vertical = [primary, secondary or text]. */
  children: ReactNode;
  vertical?: boolean;
  destructive?: boolean;
  className?: string;
}) {
  return (
    <div
      className={cn(
        'flex w-full',
        vertical
          ? 'flex-col gap-2 [&>button]:w-full'
          : cn(destructive ? 'gap-3' : 'gap-2', '[&>button]:min-w-0 [&>button]:flex-1'),
        className
      )}
    >
      {children}
    </div>
  );
}

/** Pinned bottom action area (6.6). The shell places it; the kit draws its shape. */
export function PinnedActions({
  children,
  footnote,
  accessory,
  variant = 'page',
  fill = 'raised',
  className,
}: {
  children: ReactNode;
  footnote?: ReactNode;
  /** Slot above the buttons (chip row, a line or a pill), 12 above. */
  accessory?: ReactNode;
  /** page: 16 above the bottom inset; tab-root: 16 above the tab bar. */
  variant?: 'page' | 'tab-root' | 'inline';
  /** Surface the fade blends into: the raised sheet, or the page (`base` is the earlier name of `page`). */
  fill?: 'raised' | 'page' | 'base';
  className?: string;
}) {
  const fade =
    fill === 'raised'
      ? 'before:bg-[linear-gradient(to_bottom,transparent,var(--color-raised-sheet))]'
      : 'before:bg-[linear-gradient(to_bottom,transparent,var(--color-surface-page))]';
  return (
    <div
      data-pinned-actions={variant}
      className={cn(
        'z-pinned px-4',
        variant !== 'inline' &&
          cn(
            "fixed inset-x-0 mx-auto max-w-column before:pointer-events-none before:absolute before:inset-x-0 before:-top-6 before:h-6 before:content-['']",
            fade
          ),
        // R33: above the on-screen keyboard by 8 (the variable is written by the page's keyboard hook), else 16
        // above the bottom inset.
        variant === 'page' &&
          'bottom-[max(calc(var(--safe-area-bottom)+var(--space-4)),calc(var(--shell-keyboard-inset,0px)+var(--space-2)))] transition-[bottom] motion-reduce:transition-none duration-keyboard ease-standard',
        variant === 'tab-root' && 'bottom-[calc(var(--safe-area-bottom)+var(--size-tab-bar)+1rem)]',
        className
      )}
    >
      {accessory && <div className="mb-3 flex justify-center">{accessory}</div>}
      {footnote && (
        <p className={cn('mb-3 text-center text-pax-secondary', TYPE.footnote)}>{footnote}</p>
      )}
      {children}
    </div>
  );
}

export { IconButton };

/* ------------------------------------------------------------------ text field (6.21, 6.25) */

type FieldBase = {
  label: string;
  hideLabel?: boolean;
  error?: string;
  hint?: string;
  /** Trailing slot: paste pill, clear, "Max", scan. */
  trailing?: ReactNode;
};
type InputFieldProps = FieldBase &
  InputHTMLAttributes<HTMLInputElement> & { variant?: 'default' | 'code' };
type AreaFieldProps = FieldBase &
  TextareaHTMLAttributes<HTMLTextAreaElement> & { variant: 'multiline' | 'autosize' };

export function TextField(props: InputFieldProps | AreaFieldProps) {
  const {
    label,
    hideLabel = false,
    error,
    hint,
    trailing,
    className,
    id: suppliedId,
    variant = 'default',
    ...rest
  } = props;
  const generatedId = useId();
  const id = suppliedId ?? generatedId;
  const descriptionId = `${id}-description`;
  const area = useRef<HTMLTextAreaElement>(null);
  const areaValue = (rest as TextareaHTMLAttributes<HTMLTextAreaElement>).value;
  useLayoutEffect(() => {
    const element = area.current;
    if (!element) return;
    element.style.height = 'auto';
    // The autosize cap of 50 counts the text only; its 12 + 12 padding sits inside the textarea so the whole box takes the press.
    const max = variant === 'autosize' ? 50 + 24 : 200 - 32;
    element.style.height = `${Math.min(element.scrollHeight, max)}px`;
  }, [areaValue, variant]);
  const readOnly = Boolean((rest as { readOnly?: boolean }).readOnly);
  const disabled = Boolean((rest as { disabled?: boolean }).disabled);
  // 6.21 / 6.25: the error or hint line is `<id>-description`; ids the caller passes are kept beside it.
  const callerDescribed = (rest as { 'aria-describedby'?: string })['aria-describedby'];
  const described =
    [callerDescribed, error || hint ? descriptionId : undefined].filter(Boolean).join(' ') ||
    undefined;
  // B-7 / T-22 / T-23: the boundary marks the field; focus turns it to the primary text colour (no ring); an
  // invalid field draws the destructive boundary with its 3 ring at 14 %; focus thickens that boundary so the
  // focused invalid field still changes visibly.
  const stroke = error
    ? cn(
        'shadow-[inset_0_0_0_1.5px_var(--color-status-danger),var(--shadow-invalid)]',
        'focus-within:shadow-[inset_0_0_0_var(--size-focus-ring)_var(--color-status-danger),var(--shadow-invalid)]'
      )
    : readOnly
      ? undefined
      : cn(STROKE_INPUT, 'focus-within:shadow-[inset_0_0_0_1.5px_var(--color-text-primary)]');
  const textClasses = cn(
    'min-w-0 flex-1 bg-transparent outline-none placeholder:text-pax-tertiary',
    disabled ? 'text-pax-disabled' : 'text-pax-primary'
  );
  return (
    <div data-ui="text-field" className="block w-full">
      <label
        htmlFor={id}
        className={cn('mb-2 block text-pax-secondary', TYPE.subhead, hideLabel && 'sr-only')}
      >
        {label}
      </label>
      <div
        className={cn(
          'flex w-full rounded-control px-4',
          readOnly ? 'bg-pax-card' : 'bg-pax-control',
          stroke,
          variant === 'multiline' && 'min-h-field-area items-start py-3.5',
          variant === 'autosize' && 'min-h-field items-stretch',
          (variant === 'default' || variant === 'code') && 'h-field items-center',
          trailing && 'pr-1'
        )}
      >
        {variant === 'multiline' || variant === 'autosize' ? (
          <textarea
            ref={area}
            id={id}
            rows={1}
            aria-invalid={Boolean(error)}
            className={cn(
              textClasses,
              TYPE.body,
              'resize-none',
              variant === 'multiline' && 'min-h-field-area-inner',
              variant === 'autosize' && 'py-3',
              className
            )}
            {...(rest as TextareaHTMLAttributes<HTMLTextAreaElement>)}
            aria-describedby={described}
          />
        ) : (
          <input
            id={id}
            aria-invalid={Boolean(error)}
            className={cn(
              textClasses,
              'h-full',
              variant === 'code'
                ? 'text-center text-title font-semibold tracking-code tabular-nums'
                : TYPE.body,
              className
            )}
            {...(variant === 'code'
              ? { inputMode: 'numeric' as const, autoComplete: 'one-time-code', maxLength: 10 }
              : {})}
            {...(rest as InputHTMLAttributes<HTMLInputElement>)}
            aria-describedby={described}
          />
        )}
        {trailing && <div className="flex shrink-0 items-center self-center">{trailing}</div>}
      </div>
      {(error || hint) && (
        <p
          id={descriptionId}
          aria-live="polite"
          className={cn(
            'mt-2 flex items-start gap-1.5 px-1',
            TYPE.footnote,
            error ? 'text-pax-danger' : 'text-pax-secondary'
          )}
        >
          {error && <AlertCircle aria-hidden="true" className="mt-px size-icon-sm shrink-0" />}
          <span>{error ?? hint}</span>
        </p>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ amount text (6.37 host) */

/**
 * A figure with its symbol, tabular. An unknown value (null, undefined or empty) shows "—", never 0 (K-21).
 * `fit` fits it to its width in ramp steps (K-10, R37), compacted at the floor; never wrapped, never an ellipsis.
 */
export function AmountText({
  value,
  symbol,
  label,
  fit,
  className,
}: {
  value: string | null | undefined;
  symbol?: string;
  label: string;
  /** Fit to the width at the display (44) or amount (36) step. */
  fit?: 'display' | 'amount';
  className?: string;
}) {
  const known = value !== null && value !== undefined && value !== '';
  const shown = known ? value : '—';
  const body = (
    <>
      {shown}
      {symbol && known && <span className="ml-1 text-pax-secondary">{symbol}</span>}
    </>
  );
  if (fit) {
    return (
      <FitText size={fit} label={label} className={cn('tabular-nums', className)}>
        {body}
      </FitText>
    );
  }
  return (
    <span
      aria-label={label}
      className={cn('tabular-nums break-words font-semibold', className)}
      title={`${shown}${symbol && known ? ` ${symbol}` : ''}`}
    >
      {body}
    </span>
  );
}

/* ------------------------------------------------------------------ segmented range selector (6.28) */

export function SegmentedControl<T extends string>({
  label,
  value,
  options,
  onChange,
  disabled = false,
  size = 'md',
  className,
}: {
  label: string;
  value: T;
  options: readonly { value: T; label: string; disabled?: boolean }[];
  /** md: the 44 control; sm: the 36 pill (a desktop range control). */
  size?: 'md' | 'sm';
  onChange: (value: T) => void;
  /** The whole control is shown but cannot be changed (a step is running). */
  disabled?: boolean;
  className?: string;
}) {
  const usable = (index: number) => !disabled && !options[index]?.disabled;
  return (
    <div
      role="radiogroup"
      aria-label={label}
      aria-disabled={disabled || undefined}
      data-ui="segmented"
      data-size={size}
      className={cn(
        'relative isolate flex w-full bg-pax-container p-0.5',
        // The height is a floor: under double text a label wraps and the control grows; a label is never cut.
        size === 'sm'
          ? 'min-h-hit dense:min-h-segment-sm rounded-full'
          : 'min-h-control-lg rounded-control',
        className
      )}
    >
      {/* Indicator: one piece that moves to the selected segment over the indicator token (K-15). */}
      <span
        aria-hidden="true"
        className={cn(
          'absolute inset-y-0.5 left-0.5 -z-10 bg-pax-control shadow-float transition-transform motion-reduce:transition-none duration-indicator ease-standard',
          size === 'sm' ? 'rounded-full' : 'rounded-control'
        )}
        style={{
          width: `calc((100% - var(--space-1)) / ${options.length})`,
          transform: `translateX(${
            Math.max(
              0,
              options.findIndex((option) => option.value === value)
            ) * 100
          }%)`,
        }}
      />
      {options.map((option) => {
        const selected = value === option.value;
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            data-ui="segment"
            aria-checked={selected}
            tabIndex={selected ? 0 : -1}
            onKeyDown={(event) => {
              const index = options.findIndex((entry) => entry.value === option.value);
              const step = ['ArrowRight', 'ArrowDown'].includes(event.key)
                ? 1
                : ['ArrowLeft', 'ArrowUp'].includes(event.key)
                  ? -1
                  : 0;
              let next: number | null =
                event.key === 'Home'
                  ? 0
                  : event.key === 'End'
                    ? options.length - 1
                    : step
                      ? index
                      : null;
              if (next === null) return;
              // Skip options that cannot be chosen.
              for (let tries = 0; tries < options.length; tries += 1) {
                if (step) next = (next + step + options.length) % options.length;
                if (usable(next)) break;
                if (!step)
                  next = (next + (event.key === 'End' ? -1 : 1) + options.length) % options.length;
              }
              if (!usable(next)) return;
              event.preventDefault();
              onChange(options[next].value);
              const controls =
                event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>(
                  '[role="radio"]'
                );
              controls?.[next].focus();
            }}
            disabled={disabled || option.disabled}
            onClick={() => onChange(option.value)}
            className={cn(
              'group relative flex min-w-0 flex-1 basis-0 items-center justify-center rounded-control px-1.5 py-1 text-center disabled:cursor-not-allowed',
              FOCUS_INSET
            )}
          >
            <span
              className={cn(
                'min-w-0 wrap-anywhere hyphens-auto transition-colors motion-reduce:transition-none duration-indicator',
                TYPE.segment,
                disabled || option.disabled
                  ? 'text-pax-disabled'
                  : selected
                    ? 'text-pax-primary'
                    : 'text-pax-secondary'
              )}
            >
              {option.label}
            </span>
          </button>
        );
      })}
    </div>
  );
}

/* ------------------------------------------------------------------ switch (6.29) */

/**
 * Switch: wraps the platform library toggle re-pointed to the wallet colours: track 51 x 31, knob 27 with 2
 * inset; off tertiary, on accent, disabled pressed. The whole row is the target.
 */
export function Switch({
  checked,
  onCheckedChange,
  label,
  description,
  disabled = false,
  hideLabel = false,
  className,
}: {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  label: string;
  description?: string;
  disabled?: boolean;
  hideLabel?: boolean;
  className?: string;
}) {
  const holder = useRef<HTMLLabelElement>(null);
  useLayoutEffect(() => {
    const input = holder.current?.querySelector('input');
    if (!input) return;
    input.setAttribute('role', 'switch');
    input.setAttribute('aria-checked', String(checked));
    if (hideLabel || !description) input.setAttribute('aria-label', label);
    else input.removeAttribute('aria-label');
  }, [checked, label, hideLabel, description]);
  const track = disabled ? 'bg-pax-pressed' : undefined;
  return (
    <label
      ref={holder}
      data-ui="switch"
      className={cn(
        'flex min-h-[var(--size-hit)] w-full cursor-pointer items-center justify-between gap-4 text-left',
        'rounded-6 has-[input:focus-visible]:outline-2 has-[input:focus-visible]:outline-offset-2 has-[input:focus-visible]:outline-[var(--color-focus-ring)]',
        disabled && 'cursor-not-allowed',
        hideLabel && 'w-auto',
        className
      )}
    >
      <span className={cn('min-w-0', hideLabel && 'sr-only')}>
        <span
          className={cn('block', TYPE.body, disabled ? 'text-pax-disabled' : 'text-pax-primary')}
        >
          {label}
        </span>
        {description && (
          <span className={cn('block text-pax-secondary', TYPE.rowSub)}>{description}</span>
        )}
      </span>
      <Toggle
        component="span"
        checked={checked}
        disabled={disabled}
        onChange={() => onCheckedChange(!checked)}
        colors={{
          bgIos: track ?? 'bg-pax-tertiary',
          checkedBgIos: track ?? 'bg-pax-fill',
          thumbBgIos: 'bg-[var(--color-switch-thumb)]',
          bgMaterial: track ?? 'bg-pax-tertiary',
          checkedBgMaterial: track ?? 'bg-pax-fill',
          borderMaterial: '',
          checkedBorderMaterial: '',
          thumbBgMaterial: 'bg-[var(--color-switch-thumb)]',
          checkedThumbBgMaterial: 'bg-[var(--color-switch-thumb)]',
        }}
        className={cn(
          '[&>input]:not-sr-only [&>input]:absolute [&>input]:inset-0 [&>input]:m-0 [&>input]:size-full [&>input]:cursor-inherit [&>input]:opacity-0 [&>span]:pointer-events-none',
          'shrink-0 [.k-ios_&]:h-[31px]! [.k-ios_&]:w-[51px]! [.k-ios_&]:p-0!',
          'ios:[&>span:nth-of-type(1)]:hidden ios:[&>span:nth-of-type(3)]:hidden desktop:[&>span:nth-of-type(1)]:hidden desktop:[&>span:nth-of-type(3)]:hidden',
          'ios:[&>span:nth-of-type(2)]:scale-100! ios:[&>span:nth-of-type(2)]:transition-colors ios:motion-reduce:[&>span:nth-of-type(2)]:transition-none desktop:[&>span:nth-of-type(2)]:scale-100! desktop:[&>span:nth-of-type(2)]:transition-colors desktop:motion-reduce:[&>span:nth-of-type(2)]:transition-none',
          'ios:[&>span:nth-of-type(4)]:start-[2px]! ios:[&>span:nth-of-type(4)]:top-[2px]! ios:[&>span:nth-of-type(4)]:h-[27px]! ios:[&>span:nth-of-type(4)]:w-[27px]! ios:[&>span:nth-of-type(4)]:scale-100! ios:[&>span:nth-of-type(4)]:shadow-none! ios:[&>span:nth-of-type(4)]:bg-[var(--color-switch-thumb)]! desktop:[&>span:nth-of-type(4)]:start-[2px]! desktop:[&>span:nth-of-type(4)]:top-[2px]! desktop:[&>span:nth-of-type(4)]:h-[27px]! desktop:[&>span:nth-of-type(4)]:w-[27px]! desktop:[&>span:nth-of-type(4)]:scale-100! desktop:[&>span:nth-of-type(4)]:shadow-none! desktop:[&>span:nth-of-type(4)]:bg-[var(--color-switch-thumb)]!',
          'ios:[&>span:nth-of-type(4)>span]:hidden desktop:[&>span:nth-of-type(4)>span]:hidden',
          checked
            ? 'ios:[&>span:nth-of-type(4)]:translate-x-5! desktop:[&>span:nth-of-type(4)]:translate-x-5!'
            : 'ios:[&>span:nth-of-type(4)]:translate-x-0! desktop:[&>span:nth-of-type(4)]:translate-x-0!'
        )}
      />
    </label>
  );
}

/* ------------------------------------------------------------------ modal panel, dialog and sheets (6.43, 6.44, 6.51) */

function focusable(container: HTMLElement): HTMLElement[] {
  return [
    ...container.querySelectorAll<HTMLElement>(
      'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])'
    ),
  ];
}

export function ModalPanel({
  children,
  onDismiss,
  dismissOnBackdrop = true,
  className,
  ...props
}: HTMLAttributes<HTMLDialogElement> & {
  onDismiss: () => void;
  /** Alerts are not dismissed by the scrim. */
  dismissOnBackdrop?: boolean;
  children: ReactNode;
  'data-kit-panel'?: string;
}) {
  const panel = useRef<HTMLDialogElement>(null);
  const dismiss = useRef(onDismiss);
  dismiss.current = onDismiss;

  useLayoutEffect(() => {
    const canScroll = (target: EventTarget | null, delta: number) => {
      let element = target instanceof Element ? target : null;
      const dialog = element?.closest('.pax-modal-panel[open]');
      if (!dialog) return false;
      while (element) {
        const style = getComputedStyle(element);
        if (/auto|scroll/.test(style.overflowY) && element.scrollHeight > element.clientHeight) {
          if (delta < 0 && element.scrollTop > 0) return true;
          if (delta > 0 && element.scrollTop + element.clientHeight < element.scrollHeight)
            return true;
        }
        if (element === dialog) break;
        element = element.parentElement;
      }
      return false;
    };
    const wheel = (event: WheelEvent) => {
      if (!canScroll(event.target, event.deltaY)) event.preventDefault();
    };
    let touchY = 0;
    const touchStart = (event: TouchEvent) => {
      touchY = event.touches[0]?.clientY ?? 0;
    };
    const touchMove = (event: TouchEvent) => {
      const next = event.touches[0]?.clientY ?? touchY;
      if (!canScroll(event.target, touchY - next)) event.preventDefault();
      touchY = next;
    };
    const keydown = (event: KeyboardEvent) => {
      if (
        event.target instanceof Element &&
        (event.target.matches('input, textarea, select, [contenteditable=true]') ||
          (event.key === ' ' &&
            event.target.closest(
              'button, a, summary, [role=button], [role=radio], [role=checkbox], [role=switch]'
            )))
      )
        return;
      const delta = ['ArrowDown', 'PageDown', 'End', ' '].includes(event.key)
        ? 1
        : ['ArrowUp', 'PageUp', 'Home'].includes(event.key)
          ? -1
          : 0;
      if (delta && !canScroll(event.target, event.shiftKey ? -delta : delta))
        event.preventDefault();
    };
    document.addEventListener('wheel', wheel, { passive: false });
    document.addEventListener('touchstart', touchStart, { passive: true });
    document.addEventListener('touchmove', touchMove, { passive: false });
    document.addEventListener('keydown', keydown);
    return () => {
      document.removeEventListener('wheel', wheel);
      document.removeEventListener('touchstart', touchStart);
      document.removeEventListener('touchmove', touchMove);
      document.removeEventListener('keydown', keydown);
    };
  }, []);

  useLayoutEffect(() => {
    const dialog = panel.current;
    if (!dialog) return;
    if (typeof dialog.showModal === 'function') {
      const close = () => {
        if (!dialog.open) dismiss.current();
      };
      dialog.addEventListener('close', close);
      dialog.showModal();
      return () => {
        dialog.removeEventListener('close', close);
        dialog.close();
      };
    }

    const previous = document.activeElement as HTMLElement | null;
    const siblings: Array<[HTMLElement, boolean]> = [];
    let ancestor: HTMLElement = dialog;
    while (ancestor.parentElement) {
      for (const child of ancestor.parentElement.children) {
        if (
          child !== ancestor &&
          child instanceof HTMLElement &&
          !child.matches('[data-modal-backdrop]')
        ) {
          siblings.push([child, child.inert]);
          child.inert = true;
        }
      }
      ancestor = ancestor.parentElement;
    }
    dialog.setAttribute('open', '');
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');
    const keydown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') dismiss.current();
      if (event.key !== 'Tab') return;
      const controls = focusable(dialog);
      const first = controls[0];
      const last = controls[controls.length - 1];
      if (!first) {
        event.preventDefault();
        dialog.focus();
      } else if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    dialog.addEventListener('keydown', keydown);
    (focusable(dialog)[0] ?? dialog).focus();
    return () => {
      dialog.removeEventListener('keydown', keydown);
      siblings.forEach(([element, inert]) => {
        element.inert = inert;
      });
      previous?.focus();
    };
  }, []);

  return (
    <dialog
      {...props}
      ref={panel}
      tabIndex={-1}
      className={cn('pax-modal-panel text-pax-primary', className)}
      onCancel={(event) => {
        event.preventDefault();
        dismiss.current();
      }}
      onClick={(event) => {
        if (!dismissOnBackdrop || event.target !== event.currentTarget) return;
        const rect = event.currentTarget.getBoundingClientRect();
        if (
          event.clientX < rect.left ||
          event.clientX > rect.right ||
          event.clientY < rect.top ||
          event.clientY > rect.bottom
        )
          dismiss.current();
      }}
    >
      {children}
    </dialog>
  );
}

function usePortal(open: boolean) {
  const [portal, setPortal] = useState<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!open) return;
    const node = document.createElement('div');
    node.dataset.paxportModalRoot = 'true';
    document.body.appendChild(node);
    setPortal(node);
    return () => {
      node.remove();
      setPortal(null);
    };
  }, [open]);
  return portal;
}

/** Drag-down dismissal for bottom sheets: more than a quarter of the height or a fast flick closes. */
function useDragDismiss(onDismiss: () => void) {
  const start = useRef<{ y: number; t: number; height: number } | null>(null);
  const [offset, setOffset] = useState(0);
  const onPointerDown = (event: ReactPointerEvent<HTMLElement>) => {
    if (
      event.target instanceof Element &&
      event.target.closest('button, a, input, select, textarea, [role="button"], [data-ui="close"]')
    )
      return;
    const sheet = event.currentTarget.closest('dialog');
    start.current = { y: event.clientY, t: event.timeStamp, height: sheet?.clientHeight ?? 1 };
    event.currentTarget.setPointerCapture?.(event.pointerId);
  };
  const onPointerMove = (event: ReactPointerEvent<HTMLElement>) => {
    if (!start.current) return;
    setOffset(Math.max(0, event.clientY - start.current.y));
  };
  const onPointerUp = (event: ReactPointerEvent<HTMLElement>) => {
    if (!start.current) return;
    const distance = event.clientY - start.current.y;
    const velocity = (distance / Math.max(1, event.timeStamp - start.current.t)) * 1000;
    const height = start.current.height;
    start.current = null;
    setOffset(0);
    if (distance > height * 0.25 || velocity > 800) onDismiss();
  };
  return {
    offset,
    handlers: { onPointerDown, onPointerMove, onPointerUp, onPointerCancel: onPointerUp },
  };
}

/** Close control of a sheet or dialog (PS-10): a 32 disc on the control fill with a 16 X, in a 44 target. */
export function CloseDisc({
  label = 'Close',
  onClick,
  disabled = false,
  className,
}: {
  label?: string;
  onClick?: () => void;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <button
      type="button"
      data-ui="close"
      aria-label={label}
      onClick={onClick}
      disabled={disabled}
      className={cn(
        'group inline-flex size-hit shrink-0 items-center justify-center rounded-full disabled:cursor-not-allowed',
        FOCUS,
        PRESS_SCALE_ICON,
        className
      )}
    >
      <span className="inline-flex size-close-disc items-center justify-center rounded-full bg-pax-control text-pax-secondary group-active:bg-pax-pressed group-disabled:text-pax-disabled group-disabled:group-active:bg-pax-control">
        <X aria-hidden="true" className="size-close-glyph [stroke-width:var(--stroke-close)]" />
      </span>
    </button>
  );
}

/** Grabber of a bottom sheet: 36 × 4 on container-highest, 8 from the top. */
function Grabber() {
  return (
    <span
      aria-hidden="true"
      className="absolute left-1/2 top-grabber-offset h-grabber-h w-grabber-w -translate-x-1/2 rounded-full bg-pax-container-highest"
    />
  );
}

export function Dialog({
  open,
  onClose,
  title,
  description,
  children,
  variant = 'dialog',
  icon,
  glyph,
  closeLabel = 'Close dialog',
  showClose,
  closeDisabled = false,
  footer,
  size = 'auto',
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  children: ReactNode;
  /** dialog: centred 300 card (no scrim dismissal); sheet: bottom sheet on the raised set with grabber. */
  variant?: 'dialog' | 'sheet';
  /** Optional disc 56 above the title of a dialog (an `IconDisc`). */
  icon?: ReactNode;
  /** Leading glyph (20) before a sheet title. */
  glyph?: ReactNode;
  closeLabel?: string;
  /**
   * Sheets show the close disc by default. A dialog with a message (`description`, the alert form) has none unless
   * asked; a content dialog without a message keeps its named close ("Close dialog"), as before.
   */
  showClose?: boolean;
  /** The close disc shows but does not act (a step is running); the scrim and the drag do not dismiss either. */
  closeDisabled?: boolean;
  /** Pinned footer of a sheet (16 / 8 / 16 around the 52 main button). */
  footer?: ReactNode;
  /** auto: as tall as the content up to 85dvh; large: the full height below the safe area (a page sheet, R28). */
  size?: 'auto' | 'large';
}) {
  const titleId = useId();
  const descriptionId = useId();
  const portal = usePortal(open);
  const dismiss = useCallback(() => {
    if (!closeDisabled) onClose();
  }, [closeDisabled, onClose]);
  const drag = useDragDismiss(dismiss);
  const sheet = variant === 'sheet';
  const close = showClose ?? (sheet || !description);

  if (!open || !portal) return null;
  return createPortal(
    <ModalPanel
      onDismiss={dismiss}
      dismissOnBackdrop={sheet}
      data-kit-panel={variant}
      aria-labelledby={titleId}
      aria-describedby={description ? descriptionId : undefined}
      style={sheet && drag.offset ? { transform: `translateY(${drag.offset}px)` } : undefined}
      className={cn(
        'fixed m-0 max-w-none p-0 text-pax-primary outline-none',
        sheet
          ? cn(
              'inset-x-0 bottom-0 top-auto mx-auto flex w-full max-w-column flex-col overflow-hidden rounded-t-sheet bg-pax-raised-sheet',
              size === 'large' ? 'h-sheet-large max-h-sheet-large' : 'max-h-sheet'
            )
          : 'inset-0 m-auto h-fit max-h-dialog w-[min(calc(100%-var(--space-8)),var(--size-dialog))] overflow-y-auto overscroll-contain rounded-dialog bg-pax-raised-sheet p-6 text-center'
      )}
    >
      {sheet ? (
        <>
          <div {...drag.handlers} className="relative shrink-0 touch-none select-none pt-4">
            <Grabber />
            <SheetHeader
              title={title}
              titleId={titleId}
              glyph={glyph}
              close={
                close ? { label: closeLabel, onClose: dismiss, disabled: closeDisabled } : undefined
              }
            />
          </div>
          <div
            className={cn(
              'relative min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pt-2',
              footer ? 'pb-4' : 'pb-[max(var(--space-4),var(--safe-area-bottom))]'
            )}
          >
            {description && (
              <p
                id={descriptionId}
                className={cn('mb-4 text-center text-pax-secondary', TYPE.subhead)}
              >
                {description}
              </p>
            )}
            {children}
          </div>
          {footer && (
            <div
              data-sheet-footer=""
              className="shrink-0 px-4 pb-[max(var(--space-4),var(--safe-area-bottom))] pt-2"
            >
              {footer}
            </div>
          )}
        </>
      ) : (
        <>
          {icon && <div className="mb-4 flex justify-center">{icon}</div>}
          <h2 id={titleId} className={cn('text-pax-strong', TYPE.title)}>
            {title}
          </h2>
          {description && (
            <p id={descriptionId} className={cn('mt-2 text-pax-secondary', TYPE.subhead)}>
              {description}
            </p>
          )}
          {close && (
            <CloseDisc
              label={closeLabel}
              onClick={dismiss}
              disabled={closeDisabled}
              className="absolute right-1 top-1"
            />
          )}
          <div className="mt-6 text-left">{children}</div>
          {footer && <div className="mt-6">{footer}</div>}
        </>
      )}
    </ModalPanel>,
    portal
  );
}

/** Bottom sheet (6.51, B-4): the dialog primitive in its sheet variant. */
export function Sheet(props: Omit<Parameters<typeof Dialog>[0], 'variant'>) {
  return <Dialog variant="sheet" {...props} />;
}

/**
 * Sheet header (PS-10, B-4): 44 high grid `minmax(44,1fr) auto minmax(44,1fr)`, the 17 semibold title centred
 * (it wraps, never cut), an optional 20 glyph before it. Leading: the back arrow of a pushed sheet page
 * (`leadingKind="back"`) or a free slot; trailing: the close disc (`close`) or a free slot. `leadingKind="close"`
 * draws the close disc on the leading side (the earlier placement). `bare` is the title-only form (6.92).
 */
export function SheetHeader({
  title,
  titleId,
  glyph,
  leading,
  leadingKind,
  leadingLabel,
  onLeading,
  leadingDisabled = false,
  close,
  trailing,
  scrolled = false,
  bare = false,
  className,
}: {
  title: ReactNode;
  titleId?: string;
  /** Leading glyph (20) before the title. */
  glyph?: ReactNode;
  /** Free leading slot; used when `leadingKind` is not given. */
  leading?: ReactNode;
  /** Kit-drawn leading control: close disc or back arrow (pushed sheet page). */
  leadingKind?: 'close' | 'back';
  /** Accessible name of the kit-drawn leading control (from the caller's wording file). */
  leadingLabel?: string;
  onLeading?: () => void;
  /** The leading control shows but does not act (a step is running). */
  leadingDisabled?: boolean;
  /** Trailing close disc. */
  close?: { label?: string; onClose: () => void; disabled?: boolean };
  /** Trailing slot when there is no close: an `IconButton` or a text button. */
  trailing?: ReactNode;
  scrolled?: boolean;
  /** Variant 6.92: title only, no controls. */
  bare?: boolean;
  className?: string;
}) {
  const drawn =
    leadingKind && !bare ? (
      leadingKind === 'close' ? (
        <CloseDisc label={leadingLabel ?? 'Close'} onClick={onLeading} disabled={leadingDisabled} />
      ) : (
        <IconButton
          label={leadingLabel ?? 'Back'}
          glyph={20}
          onClick={onLeading}
          disabled={leadingDisabled}
        >
          <ChevronLeft aria-hidden="true" />
        </IconButton>
      )
    ) : null;
  return (
    <header
      data-ui="sheet-header"
      className={cn(
        'sticky top-0 z-header grid min-h-sheet-header grid-cols-[minmax(var(--size-hit),1fr)_auto_minmax(var(--size-hit),1fr)] items-center px-2 transition-colors motion-reduce:transition-none duration-normal',
        scrolled
          ? 'bg-pax-glass backdrop-blur-[var(--size-glass-blur)] android:bg-pax-raised-sheet android:backdrop-blur-none'
          : 'bg-pax-raised-sheet',
        className
      )}
    >
      <div className="flex items-center justify-start">{drawn ?? (!bare && leading)}</div>
      <h2
        id={titleId}
        className={cn(
          'flex min-w-0 items-center justify-center gap-2 text-center text-pax-primary',
          TYPE.title
        )}
      >
        {glyph && (
          <span aria-hidden="true" className="inline-flex shrink-0 [&_svg]:size-glyph">
            {glyph}
          </span>
        )}
        <span className="min-w-0 break-words">{title}</span>
      </h2>
      <div className="flex items-center justify-end">
        {!bare &&
          (close ? (
            <CloseDisc label={close.label} onClick={close.onClose} disabled={close.disabled} />
          ) : (
            trailing
          ))}
      </div>
    </header>
  );
}

/**
 * Action sheet (6.44, PS-16, B-19): a group of 56 rows on the raised card with hairlines, and Cancel in a
 * group of its own below; destructive rows in the destructive text colour.
 * Order on a row tap: `onClose` runs first, then the row's `onSelect`. A caller whose `onSelect` navigates while
 * the overlay closes through history should run that navigation on the next tick (e.g. `setTimeout(fn, 0)`).
 */
export function ActionSheet({
  open,
  onClose,
  title,
  hideTitle = false,
  message,
  actions,
  cancelLabel = 'Cancel',
}: {
  open: boolean;
  onClose: () => void;
  /** Name of the sheet, shown as its heading above the actions. */
  title: string;
  /** Keep the title for assistive technology only. */
  hideTitle?: boolean;
  /** One line under the title (the consequence of the action). */
  message?: ReactNode;
  actions: readonly {
    label: string;
    icon?: ReactNode;
    onSelect: () => void;
    destructive?: boolean;
  }[];
  /** Label of the separate Cancel group; `null` leaves it out. */
  cancelLabel?: string | null;
}) {
  const titleId = useId();
  const portal = usePortal(open);
  const drag = useDragDismiss(onClose);
  if (!open || !portal) return null;
  const row = cn(
    'flex h-row w-full items-center justify-center gap-3 px-4 active:bg-pax-raised-control',
    TYPE.body,
    FOCUS_INSET
  );
  return createPortal(
    <ModalPanel
      onDismiss={onClose}
      data-kit-panel="sheet"
      aria-labelledby={titleId}
      style={drag.offset ? { transform: `translateY(${drag.offset}px)` } : undefined}
      className="fixed inset-x-0 bottom-0 top-auto m-0 mx-auto w-full max-w-column rounded-t-sheet bg-pax-raised-sheet p-0 px-2 pb-[max(var(--space-2),var(--safe-area-bottom))] outline-none"
    >
      <div {...drag.handlers} className="relative h-6 touch-none">
        <Grabber />
      </div>
      {hideTitle && !message ? (
        <h2 id={titleId} className="sr-only">
          {title}
        </h2>
      ) : (
        <div
          data-ui="action-sheet-head"
          className="mb-2 flex flex-col gap-1 px-4 pb-2 pt-1 text-center"
        >
          <h2
            id={titleId}
            className={cn(
              hideTitle ? 'sr-only' : 'break-words text-pax-primary',
              TYPE.rowSubStrong
            )}
          >
            {title}
          </h2>
          {message && (
            <p className={cn('break-words text-pax-secondary', TYPE.footnote)}>{message}</p>
          )}
        </div>
      )}
      <ul className="flex flex-col overflow-hidden rounded-card bg-pax-raised-card">
        {actions.map((action, index) => (
          <li
            key={action.label}
            className={cn(index > 0 && 'shadow-[inset_0_1px_0_var(--color-border-separator)]')}
          >
            <button
              type="button"
              data-ui="action-sheet-row"
              onClick={() => {
                onClose();
                action.onSelect();
              }}
              className={cn(row, action.destructive ? 'text-pax-danger' : 'text-pax-action-text')}
            >
              {action.icon && (
                <span
                  aria-hidden="true"
                  className="inline-flex size-glyph shrink-0 [&_svg]:size-glyph"
                >
                  {action.icon}
                </span>
              )}
              {action.label}
            </button>
          </li>
        ))}
      </ul>
      {cancelLabel !== null && (
        <div className="mt-2 overflow-hidden rounded-card bg-pax-raised-card">
          <button
            type="button"
            data-ui="action-sheet-cancel"
            onClick={onClose}
            className={cn(row, 'font-semibold text-pax-action-text')}
          >
            {cancelLabel}
          </button>
        </div>
      )}
    </ModalPanel>,
    portal
  );
}

/* ------------------------------------------------------------------ popover menu (6.57) */

/**
 * Popover menu. Uncontrolled by default; pass `open` and `onOpenChange` to drive it from state
 * (for example the shell's history state). Every open or close request goes through `onOpenChange`.
 */
export function Menu({
  label,
  children,
  open: openProp,
  onOpenChange,
}: {
  label: string;
  children: ReactNode;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const [innerOpen, setInnerOpen] = useState(false);
  const open = openProp ?? innerOpen;
  const state = useRef({ open, controlled: openProp !== undefined, onOpenChange });
  state.current = { open, controlled: openProp !== undefined, onOpenChange };
  const setOpen = useCallback((next: boolean) => {
    if (next === state.current.open) return;
    if (!state.current.controlled) setInnerOpen(next);
    state.current.onOpenChange?.(next);
  }, []);
  const [native, setNative] = useState(false);

  useEffect(() => {
    setNative('showPopover' in HTMLElement.prototype);
  }, []);
  useEffect(() => {
    const panel = menu.current;
    if (!panel || !native) return;
    panel.setAttribute('popover', 'auto');
    const toggle = () => setOpen(panel.matches(':popover-open'));
    panel.addEventListener('toggle', toggle);
    return () => {
      panel.removeEventListener('toggle', toggle);
      panel.removeAttribute('popover');
    };
  }, [native, setOpen]);
  useEffect(() => {
    const panel = menu.current;
    const button = trigger.current;
    if (!panel || !button) return;
    if (native) {
      if (open && !panel.matches(':popover-open')) panel.showPopover();
      else if (!open && panel.matches(':popover-open')) panel.hidePopover();
    }
    if (!open) return;
    const gap = 16;
    const rect = button.getBoundingClientRect();
    const bounds = panel.getBoundingClientRect();
    panel.style.top = `${Math.max(gap, Math.min(rect.bottom + 1, window.innerHeight - bounds.height - gap))}px`;
    panel.style.left = `${Math.max(gap, Math.min(rect.left, window.innerWidth - bounds.width - gap))}px`;
    const controls = focusable(panel);
    controls.forEach((control) => {
      if (!control.hasAttribute('role')) control.setAttribute('role', 'menuitem');
      control.tabIndex = -1;
    });
    controls[0]?.focus();
    const outside = (event: PointerEvent) => {
      if (!panel.contains(event.target as Node) && !button.contains(event.target as Node))
        setOpen(false);
    };
    if (!native) document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [open, native, setOpen]);

  const close = () => {
    setOpen(false);
    trigger.current?.focus();
  };
  return (
    <div className="relative">
      <button
        ref={trigger}
        type="button"
        data-ui="menu-trigger"
        aria-haspopup="menu"
        aria-controls={id}
        aria-expanded={open}
        className={cn('group inline-flex h-11 items-center rounded-full', FOCUS)}
        onClick={() => setOpen(!open)}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown') {
            event.preventDefault();
            setOpen(true);
          }
        }}
      >
        <span className="inline-flex h-8 items-center gap-2 rounded-full bg-pax-control px-3.5 text-size-17 font-medium text-pax-primary group-active:bg-pax-pressed">
          {label}
          <ChevronDown aria-hidden="true" className="size-3" />
        </span>
      </button>
      <div
        ref={menu}
        id={id}
        role="menu"
        aria-label={`${label} options`}
        hidden={!native && !open}
        className={cn(
          'pax-menu fixed z-popover m-0 w-[min(258px,calc(100vw-2rem))] rounded-16 bg-pax-control p-0 py-1 text-pax-primary shadow-[inset_0_0_0_1px_var(--color-border-subtle)]',
          '[&>a]:flex [&>a]:h-[52px] [&>a]:w-full [&>a]:items-center [&>a]:justify-between [&>a]:px-6 [&>a]:text-size-17 [&>a]:font-semibold',
          '[&>button]:flex [&>button]:h-[52px] [&>button]:w-full [&>button]:items-center [&>button]:justify-between [&>button]:px-6 [&>button]:text-left [&>button]:text-size-17 [&>button]:font-semibold',
          '[&>*]:outline-none! [&>*:focus-visible]:bg-pax-pressed [&>*:active]:bg-pax-pressed [&_svg]:size-5'
        )}
        onClick={(event) => {
          if ((event.target as HTMLElement).closest('button, a')) close();
        }}
        onKeyDown={(event) => {
          const controls = focusable(event.currentTarget);
          const index = controls.indexOf(document.activeElement as HTMLElement);
          const next =
            event.key === 'Home'
              ? 0
              : event.key === 'End'
                ? controls.length - 1
                : event.key === 'ArrowDown'
                  ? (index + 1) % controls.length
                  : event.key === 'ArrowUp'
                    ? (index - 1 + controls.length) % controls.length
                    : null;
          if (next !== null) {
            event.preventDefault();
            controls[next]?.focus();
          } else if (event.key === 'Escape') {
            event.preventDefault();
            close();
          } else if (event.key === 'Tab') close();
        }}
      >
        {children}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ toast region, skeleton, error state */

export function ToastRegion({ children }: { children: ReactNode }) {
  return (
    <div
      data-ui="toaster"
      role="status"
      aria-live="polite"
      aria-relevant="additions"
      className="pointer-events-none fixed inset-x-4 bottom-[var(--shell-toast-bottom,calc(var(--safe-area-bottom)+var(--size-tab-clearance)))] z-toast mx-auto flex max-w-toast flex-col gap-2"
    >
      {children}
    </div>
  );
}

/** Skeleton (6.45): static shapes, shimmer fill on the page, the stronger fill on cards. */
export function Skeleton({
  className,
  tone = 'page',
}: {
  className?: string;
  tone?: 'page' | 'card';
}) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        'block rounded-full',
        tone === 'card'
          ? 'bg-[var(--color-overlay-shimmer-strong)]'
          : 'bg-[var(--color-overlay-shimmer)]',
        'h-3',
        className
      )}
    />
  );
}

/** Error state (9.11): inline error box with Try again, or the page form with disc 80. */
export function ErrorState({
  title,
  message,
  onRetry,
  retryLabel = 'Try again',
  retrying = false,
  retryDisabled = false,
  variant = 'inline',
  secondary,
}: {
  title: string;
  message: string;
  onRetry?: () => void;
  retryLabel?: string;
  /** Busy: the retry control shows its loading state while the request runs. */
  retrying?: boolean;
  /** The retry control is shown but cannot be used (for example while offline). */
  retryDisabled?: boolean;
  variant?: 'inline' | 'page';
  /** Page variant: text button under the primary ("Go to wallet"). */
  secondary?: { label: string; onClick: () => void };
}) {
  if (variant === 'page') {
    return (
      <div
        role="alert"
        aria-live="assertive"
        className="flex flex-col items-center px-4 pt-10 text-center"
      >
        <IconDisc role="danger" size={96}>
          <AlertTriangle />
        </IconDisc>
        <h2 className={cn('mt-6 text-pax-primary', TYPE.title2)}>{title}</h2>
        <p className={cn('mt-3 max-w-copy-320 text-pax-secondary', TYPE.callout)}>{message}</p>
        <div className="mt-8 flex w-full flex-col gap-2">
          {onRetry && (
            <Button size="block" loading={retrying} disabled={retryDisabled} onClick={onRetry}>
              {retryLabel}
            </Button>
          )}
          {secondary && (
            <Button variant="text" onClick={secondary.onClick}>
              {secondary.label}
            </Button>
          )}
        </div>
      </div>
    );
  }
  return (
    <div
      role="alert"
      aria-live="assertive"
      className="flex w-full items-start gap-3 rounded-notice bg-pax-danger-container p-4"
    >
      <AlertCircle aria-hidden="true" className="mt-px size-glyph shrink-0 text-pax-danger" />
      <div className="min-w-0 flex-1">
        <h2 className={cn('text-pax-danger', TYPE.bodyStrong)}>{title}</h2>
        <p className={cn('mt-1 text-pax-primary', TYPE.callout)}>{message}</p>
      </div>
      {onRetry && (
        <Button
          variant="text"
          className="-my-2 -mr-2 shrink-0 self-center px-2"
          loading={retrying}
          disabled={retryDisabled}
          onClick={onRetry}
        >
          {retryLabel}
        </Button>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ facts card (6.42) */

export type FactRow = {
  label: string;
  value: ReactNode;
  emphasis?: boolean;
  /** Price impact and similar: the value takes the role colour. */
  tone?: 'warning' | 'danger';
  /** Optional info glyph after the label. */
  info?: { label: string; onClick: () => void };
};

/** Facts card: grouped card of compact value rows (48), label row-sub secondary, value row-sub-strong. */
export function FactsCard({ rows, className }: { rows: readonly FactRow[]; className?: string }) {
  return (
    // B-2: one row group of 44 rows with hairlines (the raised card inside a sheet through `--fact-fill`).
    <dl
      data-ui="facts"
      className={cn(
        'flex w-full flex-col overflow-hidden rounded-card bg-[var(--fact-fill,var(--color-surface-card))]',
        "[&>*+*]:relative [&>*+*]:before:pointer-events-none [&>*+*]:before:absolute [&>*+*]:before:right-0 [&>*+*]:before:top-0 [&>*+*]:before:left-4 [&>*+*]:before:h-px [&>*+*]:before:bg-pax-separator [&>*+*]:before:content-['']",
        className
      )}
    >
      {rows.map((row) => (
        <div
          key={row.label}
          className="flex min-h-row-compact flex-wrap items-center justify-between gap-x-3 px-4 py-1"
        >
          <dt className={cn('flex min-w-0 items-center text-pax-secondary', TYPE.subhead)}>
            {row.label}
            {row.info && (
              <IconButton
                label={row.info.label}
                glyph={16}
                onClick={row.info.onClick}
                className="-my-3 text-pax-tertiary"
              >
                <AlertCircle aria-hidden="true" />
              </IconButton>
            )}
          </dt>
          <dd
            className={cn(
              'min-w-0 max-w-full break-words text-right tabular-nums',
              TYPE.subhead,
              row.emphasis && 'font-semibold',
              row.tone === 'warning'
                ? 'text-pax-warning'
                : row.tone === 'danger'
                  ? 'text-pax-danger'
                  : 'text-pax-primary'
            )}
          >
            {row.value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** The earlier name of the facts card; same rows. */
export function ApprovalSummary({ rows }: { rows: readonly FactRow[] }) {
  return <FactsCard rows={rows} />;
}
