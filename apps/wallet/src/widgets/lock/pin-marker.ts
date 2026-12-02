/**
 * The six-digit PIN marker: one flag saying the device's PIN was set through the six-digit views, so the lock
 * and the proof prompt can complete at six digits. It holds no digit, no hash and nothing derived from the PIN.
 * Security writes it after a successful Change PIN and after the device lock is set, and clears it after
 * Remove wallet and after the device lock is removed.
 *
 * Held in module memory for this page session only: no storage boundary offers a PIN-format flag yet
 * (`provider-gaps.ts`: `pinFormat(): 'six' | 'free'`). After a reload the lock asks for 6 to 12 digits with Done.
 */
let sixDigits = false;

export function writeSixDigitPinMarker(): void {
  sixDigits = true;
}

export function clearSixDigitPinMarker(): void {
  sixDigits = false;
}

export function hasSixDigitPinMarker(): boolean {
  return sixDigits;
}
