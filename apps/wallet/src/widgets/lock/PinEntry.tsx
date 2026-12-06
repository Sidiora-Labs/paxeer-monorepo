'use client';

import {
  type ClipboardEvent,
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { Fingerprint } from 'lucide-react';
import { cn } from '@/lib/cn';
import { Button, Keypad, Spinner } from '@/components/ui';
import { FOCUS, TYPE } from '@/components/ui/kit-styles';
import { formatPinWait, useCountdown, useShowKeypad } from './hooks';
import {
  appendDigit,
  canSubmit,
  completesByItself,
  isFixed,
  pasteDigits,
  pinKey,
  pinShape,
  removeDigit,
} from './pin-input';
import { useLockWords } from './wording';

/**
 * PIN entry: one row of dots on phone and desktop (empty, filled, error; six for a PIN of six digits,
 * at least six and one per digit up to twelve otherwise), no boxes and no caret; the line under them and the keypad. Digits come from the keypad, from a hardware keyboard
 * (digits, Backspace, Enter) or from a paste of digits. A fixed length completes by itself at its last digit;
 * with `minLength` below `length` the entry completes on Done or Enter. The value lives only in the caller's
 * state; on unmount the entry hands back an empty value.
 */
export function PinEntry(p: {
  value: string;
  onChange(v: string): void;
  onComplete?(v: string): void;
  length: number;
  label: string;
  error?: string | null;
  busy?: boolean;
  autoFocus?: boolean;
  /** Fewest digits for a PIN of variable length (6 to 12): Done and Enter submit from it. */
  minLength?: number;
  /** A wait given by the provider, in seconds; input is closed while it runs. */
  waitSeconds?: number;
  /** Called once the wait has run out. */
  onWaitEnd?(): void;
  /** The passkey key in the keypad's corner (fixed length) or a text button under the line (variable length). */
  passkey?: { label: string; onPress(): void };
  /** Line shown while busy. */
  busyText?: string;
  /** Keypad: 'auto' = phone always, desktop only for a coarse pointer. */
  keypad?: 'auto' | 'always' | 'never';
  submitLabel?: string;
  submitControl?: boolean;
  className?: string;
}): JSX.Element {
  const W = useLockWords().pin;
  const {
    value,
    onChange,
    onComplete,
    length,
    label,
    error = null,
    busy = false,
    autoFocus = false,
    minLength,
    waitSeconds,
    onWaitEnd,
    passkey,
    busyText = W.checking,
    keypad = 'auto',
    submitLabel = W.continue,
    submitControl = true,
    className,
  } = p;
  const shape = pinShape(length, minLength);
  const fixed = isFixed(shape);
  const autoKeypad = useShowKeypad();
  const showKeypad = keypad === 'always' || (keypad === 'auto' && autoKeypad);
  const wait = useCountdown(waitSeconds);
  const waiting = wait > 0;
  const closed = busy || waiting;
  const field = useRef<HTMLDivElement>(null);

  // Latest callbacks and value for handlers and the unmount wipe.
  const latest = useRef({ value, onChange, onComplete, error });
  latest.current = { value, onChange, onComplete, error };

  // A new error shakes once; the counter restarts the animation for every new error.
  const [shake, setShake] = useState(0);
  const previousError = useRef<string | null>(error);
  useEffect(() => {
    if (error && error !== previousError.current) setShake((count) => count + 1);
    previousError.current = error;
  }, [error]);

  // The wait ran out.
  const waited = useRef(waiting);
  useEffect(() => {
    if (waited.current && !waiting) onWaitEnd?.();
    waited.current = waiting;
  }, [waiting, onWaitEnd]);

  useLayoutEffect(() => {
    if (autoFocus) field.current?.focus({ preventScroll: true });
  }, [autoFocus]);

  // Hide every entered value when the entry leaves.
  useEffect(
    () => () => {
      if (latest.current.value) latest.current.onChange('');
    },
    []
  );

  // The first digit after an error starts a fresh entry.
  const press = (digit: string) => {
    if (closed) return;
    const current = latest.current.error ? '' : latest.current.value;
    const next = appendDigit(current, digit, shape);
    if (next === current) return;
    latest.current.onChange(next);
    if (completesByItself(next, shape)) latest.current.onComplete?.(next);
  };

  const submit = () => {
    if (closed || fixed || !canSubmit(latest.current.value, shape)) return;
    latest.current.onComplete?.(latest.current.value);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (closed) {
      if (/^[0-9]$/.test(event.key) || event.key === 'Backspace' || event.key === 'Enter')
        event.preventDefault();
      return;
    }
    if (/^[0-9]$/.test(event.key)) {
      event.preventDefault();
      press(event.key);
      return;
    }
    const result = pinKey(latest.current.value, event.key, shape);
    if (!result.handled) return;
    event.preventDefault();
    if (result.value !== latest.current.value) latest.current.onChange(result.value);
    if (result.submit) latest.current.onComplete?.(result.value);
  };

  const onPaste = (event: ClipboardEvent<HTMLDivElement>) => {
    const text = event.clipboardData?.getData('text') ?? '';
    event.preventDefault();
    if (closed) return;
    const current = latest.current.error ? '' : latest.current.value;
    const next = pasteDigits(current, text, shape);
    if (next === current) return;
    latest.current.onChange(next);
    if (completesByItself(next, shape)) latest.current.onComplete?.(next);
  };

  const count = value.length;
  const fieldLabel = `${label}. ${W.fieldLabel(count, fixed ? shape.max : null)}`;

  let line: ReactNode = null;
  if (waiting) line = W.waiting(formatPinWait(wait));
  else if (busy)
    line = (
      <span className="inline-flex items-center gap-2">
        <Spinner size={20} />
        {busyText}
      </span>
    );
  else if (error) line = error;

  return (
    <div data-part="pin-entry" className={cn('flex w-full flex-col items-center', className)}>
      <div
        ref={field}
        data-part="pin-field"
        role="group"
        tabIndex={0}
        aria-label={fieldLabel}
        aria-busy={busy || undefined}
        aria-disabled={closed || undefined}
        aria-invalid={error ? true : undefined}
        onKeyDown={onKeyDown}
        onPaste={onPaste}
        onClick={() => field.current?.focus({ preventScroll: true })}
        className={cn('flex w-fit max-w-full justify-center rounded-control px-2', FOCUS)}
      >
        <div
          key={shake}
          data-shake={error ? 'on' : undefined}
          className={cn('flex w-full justify-center', error && 'motion-safe:animate-shake')}
        >
          {/* R43: one row of dots wherever a PIN is entered or set, phone and desktop. */}
          <Dots count={count} fixed={fixed} max={shape.max} error={Boolean(error)} />
        </div>
      </div>
      <p
        aria-live="assertive"
        data-part="pin-line"
        className={cn(
          'mt-2 flex min-h-5 items-center justify-center text-center',
          TYPE.footnote,
          busy && !waiting ? 'text-pax-secondary' : 'text-pax-warning'
        )}
      >
        {line}
      </p>
      {!fixed && !showKeypad && submitControl && (
        <Button
          size="block"
          className="mt-6"
          onClick={submit}
          disabled={!canSubmit(value, shape) || closed}
          loading={busy}
          busyLabel={busyText}
          data-part="pin-submit"
        >
          {submitLabel}
        </Button>
      )}
      {passkey && (!fixed || !showKeypad) && (
        <button
          type="button"
          onClick={passkey.onPress}
          disabled={busy}
          className={cn('mt-2 min-h-hit px-4 text-pax-action-text', TYPE.body, FOCUS)}
        >
          {passkey.label}
        </button>
      )}
      {showKeypad && (
        <div dir="ltr" role="group" aria-label={W.keypad} className="mt-auto w-full pt-6">
          <Keypad
            disabled={closed}
            deleteLabel={W.delete}
            onDigit={press}
            onDelete={() =>
              !closed &&
              latest.current.value &&
              latest.current.onChange(removeDigit(latest.current.value))
            }
            onClear={() => !closed && latest.current.onChange('')}
            corner={
              !fixed
                ? {
                    kind: 'done',
                    label: W.done,
                    enabled: canSubmit(value, shape) && !closed,
                    onPress: submit,
                  }
                : passkey
                  ? {
                      kind: 'biometric',
                      label: passkey.label,
                      icon: <Fingerprint />,
                      onPress: passkey.onPress,
                    }
                  : undefined
            }
          />
        </div>
      )}
    </div>
  );
}

function Dots({
  count,
  fixed,
  max,
  error,
}: {
  count: number;
  fixed: boolean;
  max: number;
  error: boolean;
}) {
  const dots = fixed ? max : Math.max(count, 6);
  return (
    <div
      aria-hidden="true"
      data-part="pin-dots"
      data-error={error || undefined}
      className="flex min-h-hit items-center justify-center gap-4"
    >
      {Array.from({ length: dots }, (_, index) => (
        <span
          key={index}
          data-filled={index < count || undefined}
          className={cn(
            'size-4 rounded-full transition-colors duration-fast',
            index < count
              ? error
                ? 'bg-pax-warning'
                : 'bg-pax-strong'
              : error
                ? 'bg-pax-control shadow-[inset_0_0_0_1.5px_var(--color-status-warning)]'
                : 'bg-pax-control shadow-[inset_0_0_0_1.5px_var(--color-border-input)]'
          )}
        />
      ))}
    </div>
  );
}
