'use client';

import { type ReactNode, useRef, useState } from 'react';
import { Delete, Eye } from 'lucide-react';
import { cn } from '@/lib/cn';
import { Button, Sheet } from './primitives';
import { IconDisc } from './disc';
import { FOCUS, TYPE, formatWait } from './kit-styles';

/* ------------------------------------------------------------------ PIN field (9.1) */

/**
 * PIN field. `cells`: six cells, the caller submits at the sixth digit. `single`: one field for 6 to 12 digits,
 * submitted with the keypad's "Done" key. The kit holds no rule about which applies; the caller decides.
 */
export function PinField({
  variant = 'cells',
  length,
  label,
  error,
  tone = 'danger',
  lockoutSeconds,
  lockoutText = (wait) => `Try again in ${wait}`,
  className,
}: {
  /** Colour of the failed line and stroke: danger (a wrong entry) or warning (attempts running out). */
  tone?: 'danger' | 'warning';
  variant?: 'cells' | 'single';
  /** Digits entered so far. */
  length: number;
  /** Accessible text for the field, including the count, from the caller's wording file. */
  label: string;
  error?: string;
  /** Wait in seconds given by the caller; formatted m:ss, or h:mm:ss from one hour. */
  lockoutSeconds?: number;
  lockoutText?: (formatted: string) => string;
  className?: string;
}) {
  const failed = Boolean(error);
  const locked = lockoutSeconds !== undefined && lockoutSeconds > 0;
  return (
    <div data-ui="pin-field" className={cn('flex flex-col items-center', className)}>
      {variant === 'cells' ? (
        <div
          role="img"
          aria-label={label}
          className={cn('flex justify-center gap-2', failed && 'animate-shake')}
        >
          {Array.from({ length: 6 }, (_, index) => {
            const current = index === length && !failed && !locked;
            return (
              <span
                key={index}
                data-filled={index < length || undefined}
                className={cn(
                  'flex h-14 w-11 items-center justify-center rounded-12 bg-pax-control',
                  failed
                    ? tone === 'warning'
                      ? 'shadow-[inset_0_0_0_1.5px_var(--color-status-warning)]'
                      : 'shadow-[inset_0_0_0_1.5px_var(--color-status-danger)]'
                    : current && 'shadow-[inset_0_0_0_1.5px_var(--color-action-primary)]'
                )}
              >
                {index < length && <span className="size-3.5 rounded-full bg-pax-strong" />}
              </span>
            );
          })}
        </div>
      ) : (
        <div
          role="img"
          aria-label={label}
          className={cn(
            'flex h-14 w-full items-center justify-center gap-4 rounded-14 bg-pax-control px-4',
            failed && cn(tone === 'warning' ? 'shadow-[inset_0_0_0_1.5px_var(--color-status-warning)]' : 'shadow-[inset_0_0_0_1.5px_var(--color-status-danger)]', 'animate-shake')
          )}
        >
          {Array.from({ length: Math.min(length, 12) }, (_, index) => (
            <span key={index} className="size-3.5 shrink-0 rounded-full bg-pax-strong" />
          ))}
        </div>
      )}
      <p aria-live="polite" className={cn('mt-3 min-h-[18px] text-center', tone === 'warning' ? 'text-pax-warning' : 'text-pax-danger', TYPE.footnote)}>
        {locked ? lockoutText(formatWait(lockoutSeconds)) : error}
      </p>
    </div>
  );
}

/* ------------------------------------------------------------------ keypad (9.1) */

export type KeypadCorner =
  | { kind: 'biometric'; label: string; icon: ReactNode; onPress: () => void }
  | { kind: 'done'; label?: string; enabled: boolean; onPress: () => void }
  | undefined;

const KEY =
  'flex h-[54px] items-center justify-center rounded-12 bg-pax-control text-pax-primary select-none transition-colors motion-reduce:transition-none duration-fast active:bg-pax-pressed disabled:cursor-not-allowed disabled:text-pax-disabled disabled:active:bg-pax-control';

/** PIN keypad: 4 x 3 keys; bottom row is the corner key (biometric, "Done" or empty), 0 and delete. */
export function Keypad({
  onDigit,
  onDelete,
  onClear,
  corner,
  deleteLabel = 'Delete',
  disabled = false,
  className,
}: {
  onDigit: (digit: string) => void;
  onDelete: () => void;
  /** Long-press on delete. */
  onClear?: () => void;
  /** Bottom-left key. */
  corner?: KeypadCorner;
  deleteLabel?: string;
  disabled?: boolean;
  className?: string;
}) {
  const hold = useRef<number | null>(null);
  const cleared = useRef(false);
  const digit = (value: string) => (
    <button
      key={value}
      type="button"
      data-ui="keypad-key"
      disabled={disabled}
      onClick={() => onDigit(value)}
      className={cn(KEY, TYPE.keypadDigit, FOCUS)}
    >
      {value}
    </button>
  );
  return (
    <div data-ui="keypad" role="group" className={cn('grid grid-cols-3 gap-2', className)}>
      {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map(digit)}
      {corner?.kind === 'biometric' ? (
        <button
          type="button"
          aria-label={corner.label}
          disabled={disabled}
          onClick={corner.onPress}
          className={cn(KEY, FOCUS, 'text-pax-action-text [&_svg]:size-7')}
        >
          {corner.icon}
        </button>
      ) : corner?.kind === 'done' ? (
        <button
          type="button"
          disabled={disabled || !corner.enabled}
          aria-disabled={disabled || !corner.enabled || undefined}
          onClick={corner.onPress}
          className={cn(KEY, FOCUS, 'text-size-28 font-normal text-pax-action-text')}
        >
          {corner.label ?? 'Done'}
        </button>
      ) : (
        <span aria-hidden="true" />
      )}
      {digit('0')}
      <button
        type="button"
        aria-label={deleteLabel}
        disabled={disabled}
        onClick={() => {
          if (cleared.current) {
            cleared.current = false;
            return;
          }
          onDelete();
        }}
        onPointerDown={() => {
          cleared.current = false;
          if (!onClear) return;
          hold.current = window.setTimeout(() => {
            cleared.current = true;
            onClear();
          }, 600);
        }}
        onPointerUp={() => hold.current !== null && window.clearTimeout(hold.current)}
        onPointerLeave={() => hold.current !== null && window.clearTimeout(hold.current)}
        className={cn(KEY, FOCUS, '[&_svg]:size-6')}
      >
        <Delete aria-hidden="true" />
      </button>
    </div>
  );
}

/* ------------------------------------------------------------------ lock screen and proof prompt (9.2) */

export function LockScreen({
  brand,
  avatar,
  name,
  title,
  sub,
  children,
  className,
}: {
  /** Slot `brand-mark`, 64. */
  brand?: ReactNode;
  avatar?: ReactNode;
  name?: ReactNode;
  title?: ReactNode;
  sub?: ReactNode;
  /** PIN field and keypad, or the biometric variant. */
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      data-ui="lock-screen"
      className={cn(
        'fixed inset-0 z-lock flex flex-col bg-pax-page px-4 pb-[calc(var(--safe-area-bottom)+1rem)] pt-[calc(var(--safe-area-top)+6rem)]',
        className
      )}
    >
      <div className="flex flex-col items-center text-center">
        {brand && <div className="size-16">{brand}</div>}
        {(avatar || name) && (
          <div className="mt-6 flex items-center gap-3">
            {avatar}
            <span className={cn('text-pax-primary', TYPE.bodyStrong)}>{name}</span>
          </div>
        )}
        {title && <h1 className={cn('mt-6 text-pax-strong', TYPE.title2)}>{title}</h1>}
        {sub && <p className={cn('mt-2 text-pax-secondary', TYPE.callout)}>{sub}</p>}
      </div>
      <div className="mt-auto">{children}</div>
    </div>
  );
}

export function ProofPrompt({
  open,
  onClose,
  title,
  reason,
  methodIcon,
  confirmLabel,
  onConfirm,
  confirming = false,
  usePinLabel,
  pin,
  closeLabel,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  reason: string;
  methodIcon: ReactNode;
  confirmLabel: string;
  onConfirm: () => void;
  confirming?: boolean;
  /** Text button that swaps the sheet content to the PIN entry. */
  usePinLabel?: string;
  /** PIN field and keypad shown after "Use PIN". */
  pin?: ReactNode;
  closeLabel?: string;
}) {
  const [pinMode, setPinMode] = useState(false);
  return (
    <Sheet open={open} onClose={onClose} title={title} closeLabel={closeLabel}>
      {pinMode && pin ? (
        pin
      ) : (
        <div className="flex flex-col items-center text-center">
          <IconDisc size={56}>{methodIcon}</IconDisc>
          <p className={cn('mt-4 text-pax-secondary', TYPE.callout)}>{reason}</p>
          <div className="mt-6 flex w-full flex-col gap-2">
            <Button size="block" loading={confirming} onClick={onConfirm}>
              {confirmLabel}
            </Button>
            {usePinLabel && pin && (
              <Button variant="text" onClick={() => setPinMode(true)}>
                {usePinLabel}
              </Button>
            )}
          </div>
        </div>
      )}
    </Sheet>
  );
}

/* ------------------------------------------------------------------ phrase grid and word field (9.4) */

export function PhraseWordField({
  index,
  value,
  onValueChange,
  invalid = false,
  readOnly = false,
  label,
  onAdvance,
}: {
  /** 1-based position. */
  index: number;
  value: string;
  onValueChange?: (value: string) => void;
  invalid?: boolean;
  readOnly?: boolean;
  /** Accessible name, e.g. "Word 3". */
  label: string;
  /** Space or return moves on. */
  onAdvance?: () => void;
}) {
  return (
    <label
      data-ui="phrase-word"
      className={cn(
        'relative flex min-h-hit items-center rounded-12 bg-pax-control py-2.5 pl-10 pr-3',
        invalid
          ? 'shadow-[inset_0_0_0_1.5px_var(--color-status-danger)]'
          : 'focus-within:shadow-[inset_0_0_0_1.5px_var(--color-action-primary)]'
      )}
    >
      <span
        aria-hidden="true"
        className={cn('absolute left-3 tabular-nums', TYPE.micro, invalid ? 'text-pax-danger' : 'text-pax-tertiary')}
      >
        {index}
      </span>
      {readOnly ? (
        // K-11: a word is never truncated nor split between letters unless it is wider than the whole cell.
        <span className={cn('min-w-0 flex-1 break-words text-pax-primary', TYPE.body)} aria-label={`${label}: ${value}`}>
          {value}
        </span>
      ) : (
        <input
          aria-label={label}
          aria-invalid={invalid}
          value={value}
          autoCapitalize="none"
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          onChange={(event) => onValueChange?.(event.target.value.trim().toLowerCase())}
          onKeyDown={(event) => {
            if (event.key === ' ' || event.key === 'Enter') {
              event.preventDefault();
              onAdvance?.();
            }
          }}
          className={cn('h-full min-w-0 flex-1 bg-transparent text-pax-primary outline-none', TYPE.body)}
        />
      )}
    </label>
  );
}

export function PhraseGrid({
  words,
  onWordChange,
  invalid = [],
  readOnly = false,
  wordLabel = (index) => `Word ${index}`,
  className,
}: {
  words: readonly string[];
  onWordChange?: (index: number, value: string) => void;
  /** 0-based positions that failed the word list check. */
  invalid?: readonly number[];
  readOnly?: boolean;
  wordLabel?: (position: number) => string;
  className?: string;
}) {
  const grid = useRef<HTMLDivElement>(null);
  return (
    <div ref={grid} data-ui="phrase-grid" className={cn('grid grid-cols-2 gap-2', className)}>
      {words.map((word, index) => (
        <PhraseWordField
          key={index}
          index={index + 1}
          value={word}
          readOnly={readOnly}
          invalid={invalid.includes(index)}
          label={wordLabel(index + 1)}
          onValueChange={(value) => onWordChange?.(index, value)}
          onAdvance={() => grid.current?.querySelectorAll('input')[index + 1]?.focus()}
        />
      ))}
    </div>
  );
}

/* ------------------------------------------------------------------ reveal cover (9.16) */

export function RevealCover({
  revealed,
  onReveal,
  label = 'Tap to reveal',
  placeholder,
  children,
  className,
}: {
  revealed: boolean;
  onReveal: () => void;
  label?: string;
  /** Drawn under the cover instead of the content (same shape, no secret); the content enters the page only once revealed. */
  placeholder?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div data-ui="reveal-cover" className={cn('relative overflow-hidden rounded-14', className)}>
      <div aria-hidden={!revealed} className={cn(!revealed && 'select-none blur-[12px]')}>
        {revealed ? children : (placeholder ?? <div className="min-h-field-area" />)}
      </div>
      {!revealed && (
        <button
          type="button"
          data-ui="reveal"
          onClick={onReveal}
          className={cn(
            'absolute inset-0 flex flex-col items-center justify-center gap-2 bg-pax-glass text-pax-primary',
            TYPE.bodyStrong,
            'outline-none focus-visible:shadow-[inset_0_0_0_2px_var(--color-focus-ring)]'
          )}
        >
          <Eye aria-hidden="true" className="size-6" />
          {label}
        </button>
      )}
    </div>
  );
}
