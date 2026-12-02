/** Pure rules of PIN entry: digits only, a fixed or a 6-to-12 length, paste of digits. No PIN is kept here. */

/** A PIN set through these views has exactly six digits. */
export const NEW_PIN_LENGTH = 6;
/** An existing PIN of the device may have 6 to 12 digits (the PIN module's rule). */
export const MIN_PIN_LENGTH = 6;
export const MAX_PIN_LENGTH = 12;

export interface PinShape {
  /** Most digits taken. */
  readonly max: number;
  /** Fewest digits that may be submitted; equal to `max` for a fixed length (submits by itself). */
  readonly min: number;
}

export function pinShape(length: number, minLength?: number): PinShape {
  const max = Math.max(1, Math.floor(length));
  const min = minLength === undefined ? max : Math.max(1, Math.min(max, Math.floor(minLength)));
  return { max, min };
}

export const isFixed = (shape: PinShape): boolean => shape.min === shape.max;

export function appendDigit(value: string, digit: string, shape: PinShape): string {
  if (!/^[0-9]$/.test(digit) || value.length >= shape.max) return value;
  return value + digit;
}

export function removeDigit(value: string): string {
  return value.slice(0, -1);
}

/** Digits of a pasted text (spaces and dashes between groups allowed); anything else pastes nothing. */
export function pasteDigits(value: string, text: string, shape: PinShape): string {
  const compact = text.replace(/[\s-]/g, '');
  if (!/^[0-9]+$/.test(compact)) return value;
  return (value + compact).slice(0, shape.max);
}

/** The fixed form completes by itself at its length; the 6-to-12 form completes on Done or Enter. */
export function completesByItself(value: string, shape: PinShape): boolean {
  return isFixed(shape) && value.length === shape.max;
}

export function canSubmit(value: string, shape: PinShape): boolean {
  return value.length >= shape.min && value.length <= shape.max;
}

export type PinKeyResult = { readonly value: string; readonly submit: boolean; readonly handled: boolean };

/** One key of a hardware keyboard: digits append, Backspace removes, Enter submits from the shortest length. */
export function pinKey(value: string, key: string, shape: PinShape): PinKeyResult {
  if (/^[0-9]$/.test(key)) {
    const next = appendDigit(value, key, shape);
    return { value: next, submit: next !== value && completesByItself(next, shape), handled: true };
  }
  if (key === 'Backspace' || key === 'Delete') return { value: removeDigit(value), submit: false, handled: true };
  if (key === 'Enter') return { value, submit: !isFixed(shape) && canSubmit(value, shape), handled: true };
  return { value, submit: false, handled: false };
}
