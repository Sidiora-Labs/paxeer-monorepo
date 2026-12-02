/** Steps of Set PIN: enter, confirm, saving. The rule is the PIN module's own; the first entry lives only here. */
import { isValidPin } from '@/lib/wallet/v2/pin';

export type SetPinError = 'rule' | 'mismatch' | 'failed' | null;

export interface SetPinState {
  readonly step: 'enter' | 'confirm' | 'saving';
  /** The first entry, held only while the confirm step runs. */
  readonly first: string;
  readonly error: SetPinError;
}

export type SetPinEvent =
  | { readonly type: 'entered'; readonly pin: string }
  | { readonly type: 'failed' }
  | { readonly type: 'back' }
  | { readonly type: 'typing' }
  | { readonly type: 'reset' };

export const SET_PIN_START: SetPinState = { step: 'enter', first: '', error: null };

export function setPinStep(state: SetPinState, event: SetPinEvent): SetPinState {
  switch (event.type) {
    case 'entered':
      if (state.step === 'enter') {
        if (!isValidPin(event.pin)) return { step: 'enter', first: '', error: 'rule' };
        return { step: 'confirm', first: event.pin, error: null };
      }
      if (state.step === 'confirm') {
        if (event.pin !== state.first) return { step: 'enter', first: '', error: 'mismatch' };
        return { step: 'saving', first: '', error: null };
      }
      return state;
    case 'failed':
      return { step: 'enter', first: '', error: 'failed' };
    case 'back':
      return state.step === 'confirm' ? SET_PIN_START : state;
    case 'typing':
      return state.error ? { ...state, error: null } : state;
    case 'reset':
      return SET_PIN_START;
  }
}
