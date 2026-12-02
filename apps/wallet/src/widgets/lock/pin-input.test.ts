// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { appendDigit, canSubmit, completesByItself, pasteDigits, pinKey, pinShape, removeDigit } from './pin-input';
import { SET_PIN_START, setPinStep } from './set-pin';

describe('pin input rules', () => {
  const six = pinShape(6);
  const variable = pinShape(12, 6);

  it('takes digits only, up to the length', () => {
    expect(appendDigit('', 'a', six)).toBe('');
    expect(appendDigit('12', '3', six)).toBe('123');
    expect(appendDigit('123456', '7', six)).toBe('123456');
  });

  it('completes a fixed length by itself and a variable one on Enter only', () => {
    expect(completesByItself('12345', six)).toBe(false);
    expect(completesByItself('123456', six)).toBe(true);
    expect(completesByItself('123456', variable)).toBe(false);
    expect(pinKey('12345', 'Enter', variable).submit).toBe(false);
    expect(pinKey('123456', 'Enter', variable)).toEqual({ value: '123456', submit: true, handled: true });
    expect(pinKey('12345', '6', six)).toEqual({ value: '123456', submit: true, handled: true });
    expect(canSubmit('1234567890123', variable)).toBe(false);
  });

  it('removes with Backspace and leaves other keys alone', () => {
    expect(removeDigit('123')).toBe('12');
    expect(pinKey('123', 'Backspace', six)).toEqual({ value: '12', submit: false, handled: true });
    expect(pinKey('123', 'x', six).handled).toBe(false);
  });

  it('pastes digits (groups allowed) and nothing else', () => {
    expect(pasteDigits('', '12 34-56', six)).toBe('123456');
    expect(pasteDigits('1', '23456789', six)).toBe('123456');
    expect(pasteDigits('12', '12ab', six)).toBe('12');
  });
});

describe('set PIN steps', () => {
  it('confirms, then saves on a match', () => {
    const confirm = setPinStep(SET_PIN_START, { type: 'entered', pin: '593827' });
    expect(confirm.step).toBe('confirm');
    expect(setPinStep(confirm, { type: 'entered', pin: '593827' })).toEqual({ step: 'saving', first: '', error: null });
  });

  it('restarts with a line on a mismatch and forgets the first entry', () => {
    const confirm = setPinStep(SET_PIN_START, { type: 'entered', pin: '593827' });
    expect(setPinStep(confirm, { type: 'entered', pin: '593828' })).toEqual({ step: 'enter', first: '', error: 'mismatch' });
  });

  it('refuses a PIN the PIN module refuses and recovers from a failed save', () => {
    expect(setPinStep(SET_PIN_START, { type: 'entered', pin: '111111' }).error).toBe('rule');
    expect(setPinStep(SET_PIN_START, { type: 'entered', pin: '123456' }).error).toBe('rule');
    expect(setPinStep({ step: 'saving', first: '', error: null }, { type: 'failed' })).toEqual({
      step: 'enter',
      first: '',
      error: 'failed',
    });
  });
});

describe('six-digit PIN marker', () => {
  it('turns the existing-PIN form to six digits and back', async () => {
    const { writeSixDigitPinMarker, clearSixDigitPinMarker } = await import('./pin-marker');
    const { existingPinLength } = await import('./provider-gaps');
    clearSixDigitPinMarker();
    expect(existingPinLength()).toBeNull();
    writeSixDigitPinMarker();
    expect(existingPinLength()).toBe(6);
    clearSixDigitPinMarker();
    expect(existingPinLength()).toBeNull();
  });
});
