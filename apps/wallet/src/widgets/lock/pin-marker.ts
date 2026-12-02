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
