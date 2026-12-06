import { WORDING } from './wording';
import { NotAvailableError } from './provider-gaps';

type TextKey = {
  [Key in keyof typeof WORDING]: (typeof WORDING)[Key] extends string ? Key : never;
}[keyof typeof WORDING];

export interface SetupNotice {
  readonly title: string;
  readonly body: string;
  /** The device PIN was refused or is waiting: the PIN field is the one to fix. */
  readonly pin?: boolean;
  /** A text button that unlocks the wallet on the device. */
  readonly unlock?: boolean;
  readonly wording?: {
    readonly title: TextKey;
    readonly body: readonly TextKey[];
  };
}

/** What a failed provider call means for the flow. */
export type SetupFailure =
  | { readonly kind: 'account-exists'; readonly accountId: string }
  /** A wallet is on the device: the replace path starts. */
  | { readonly kind: 'exists' }
  /** The new wallet is a different one: the loss confirmation is needed. */
  | { readonly kind: 'loss' }
  /** A message: what happened and what the user can do. */
  | (SetupNotice & {
      readonly kind: 'message';
    });

function notice(
  words: typeof WORDING,
  title: TextKey,
  body: readonly TextKey[],
  flags: Pick<SetupNotice, 'pin' | 'unlock'> = {}
): Extract<SetupFailure, { kind: 'message' }> {
  return {
    kind: 'message',
    title: words[title],
    body: body.map((key) => words[key]).join(' '),
    wording: { title, body },
    ...flags,
  };
}

/** Resolve a retained notice in the current language without retaining the provider error. */
export function localizeSetupNotice(
  failure: SetupNotice | null | undefined,
  words: typeof WORDING
): SetupNotice | null {
  if (!failure) return null;
  if (!failure.wording) return failure;
  return {
    ...failure,
    title: words[failure.wording.title],
    body: failure.wording.body.map((key) => words[key]).join(' '),
  };
}

function codeOf(cause: unknown): string | null {
  if (cause instanceof NotAvailableError) return 'NOT_AVAILABLE';
  if (cause && typeof cause === 'object' && 'code' in cause) {
    const code = (cause as { code: unknown }).code;
    if (typeof code === 'string') return code;
  }
  return null;
}

/** Turns a provider failure into the flow's next move; never echoes the error text (it may carry data). */
export function describeFailure(
  cause: unknown,
  subject: 'phrase' | 'key',
  words = WORDING
): SetupFailure {
  const W = words;
  switch (codeOf(cause)) {
    case 'ACCOUNT_EXISTS': {
      const id = (cause as { accountId?: unknown }).accountId;
      if (typeof id === 'string') return { kind: 'account-exists', accountId: `local:${id}` };
      return notice(W, 'accountExists', ['errorUnknownBody']);
    }
    case 'WALLET_EXISTS':
      return { kind: 'exists' };
    case 'REPLACEMENT_CONFIRMATION_REQUIRED':
      return { kind: 'loss' };
    case 'invalid_phrase':
      return notice(W, 'errorRefusedPhrase', ['errorRefusedBody']);
    case 'VAULT_REFUSED':
      return notice(W, subject === 'key' ? 'errorRefusedKey' : 'errorRefusedPhrase', [
        'nothingChanged',
        'errorRefusedBody',
      ]);
    case 'PIN_REFUSED':
    case 'PROOF_REQUIRED':
      return notice(W, 'errorPinTitle', ['nothingChanged', 'errorPinBody'], { pin: true });
    case 'PIN_WAITING':
      return notice(W, 'errorWaitTitle', ['nothingChanged', 'errorWaitBody'], { pin: true });
    case 'SESSION_LOCKED':
      return notice(W, 'errorLockedTitle', ['nothingChanged', 'errorLockedBody'], { unlock: true });
    case 'NOT_AVAILABLE':
      return notice(W, 'notAvailableTitle', ['notAvailableBody']);
    case 'STORE_UNAVAILABLE':
    case 'UNSUPPORTED':
      return notice(W, 'errorStoreTitle', ['errorStoreBody']);
    default:
      return notice(W, 'errorUnknownTitle', ['nothingChanged', 'errorUnknownBody']);
  }
}

/** The notice shown when the user leaves the replace path without replacing. */
export function existsNotice(words = WORDING): Extract<SetupFailure, { kind: 'message' }> {
  return notice(words, 'errorExistsTitle', ['nothingChanged', 'errorExistsBody'], { unlock: true });
}

export const EXISTS_NOTICE = existsNotice();
