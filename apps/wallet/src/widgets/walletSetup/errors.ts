import { WORDING as W } from './wording';
import { NotAvailableError } from './provider-gaps';

/** What a failed provider call means for the flow. */
export type SetupFailure =
  /** A wallet is on the device: the replace path starts. */
  | { readonly kind: 'exists' }
  /** The new wallet is a different one: the loss confirmation is needed. */
  | { readonly kind: 'loss' }
  /** A message: what happened and what the user can do. */
  | {
      readonly kind: 'message';
      readonly title: string;
      readonly body: string;
      /** The device PIN was refused or is waiting: the PIN field is the one to fix. */
      readonly pin?: boolean;
      /** A text button that unlocks the wallet on the device. */
      readonly unlock?: boolean;
    };

function codeOf(cause: unknown): string | null {
  if (cause instanceof NotAvailableError) return 'NOT_AVAILABLE';
  if (cause && typeof cause === 'object' && 'code' in cause) {
    const code = (cause as { code: unknown }).code;
    if (typeof code === 'string') return code;
  }
  return null;
}

/** Turns a provider failure into the flow's next move; never echoes the error text (it may carry data). */
export function describeFailure(cause: unknown, subject: 'phrase' | 'key'): SetupFailure {
  switch (codeOf(cause)) {
    case 'WALLET_EXISTS':
      return { kind: 'exists' };
    case 'REPLACEMENT_CONFIRMATION_REQUIRED':
      return { kind: 'loss' };
    case 'invalid_phrase':
      return { kind: 'message', title: W.errorRefusedPhrase, body: W.errorRefusedBody };
    case 'VAULT_REFUSED':
      return {
        kind: 'message',
        title: subject === 'key' ? W.errorRefusedKey : W.errorRefusedPhrase,
        body: `${W.nothingChanged} ${W.errorRefusedBody}`,
      };
    case 'PIN_REFUSED':
    case 'PROOF_REQUIRED':
      return { kind: 'message', title: W.errorPinTitle, body: `${W.nothingChanged} ${W.errorPinBody}`, pin: true };
    case 'PIN_WAITING':
      return { kind: 'message', title: W.errorWaitTitle, body: `${W.nothingChanged} ${W.errorWaitBody}`, pin: true };
    case 'SESSION_LOCKED':
      return { kind: 'message', title: W.errorLockedTitle, body: `${W.nothingChanged} ${W.errorLockedBody}` };
    case 'NOT_AVAILABLE':
      return { kind: 'message', title: W.notAvailableTitle, body: W.notAvailableBody };
    case 'STORE_UNAVAILABLE':
    case 'UNSUPPORTED':
      return { kind: 'message', title: W.errorStoreTitle, body: W.errorStoreBody };
    default:
      return { kind: 'message', title: W.errorUnknownTitle, body: `${W.nothingChanged} ${W.errorUnknownBody}` };
  }
}

/** The notice shown when the user leaves the replace path without replacing. */
export const EXISTS_NOTICE: Extract<SetupFailure, { kind: 'message' }> = {
  kind: 'message',
  title: W.errorExistsTitle,
  body: `${W.nothingChanged} ${W.errorExistsBody}`,
  unlock: true,
};
