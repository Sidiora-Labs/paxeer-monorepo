import { W, type SecurityWording } from './wording';
import { isProviderGap } from './provider-gaps';

/** What a failed security step means for the page. */
export type StepFailure =
  | { kind: 'cancelled' }
  | { kind: 'locked' }
  | { kind: 'lock-exists' }
  | { kind: 'unavailable' }
  | { kind: 'phrase-unavailable' }
  | { kind: 'key-unavailable' }
  | { kind: 'message'; title: string; description?: string };

export function codeOf(error: unknown): string | undefined {
  if (error && typeof error === 'object' && 'code' in error) {
    const code = (error as { code: unknown }).code;
    return typeof code === 'string' ? code : undefined;
  }
  return error instanceof Error && error.message === 'EMBEDDED_LOCK_EXISTS'
    ? error.message
    : undefined;
}

/** Maps a provider or vault refusal to a page state; never reads or returns any secret. */
export function failureOf(error: unknown, wording: SecurityWording = W): StepFailure {
  if (isProviderGap(error)) return { kind: 'unavailable' };
  switch (codeOf(error)) {
    case 'CANCELLED':
    case 'PROOF_REQUIRED':
      return { kind: 'cancelled' };
    case 'EMBEDDED_LOCK_EXISTS':
      return { kind: 'lock-exists' };
    case 'SESSION_LOCKED':
      return { kind: 'locked' };
    case 'UNAVAILABLE':
    case 'PRF_UNAVAILABLE':
    case 'PASSKEY_MISSING':
      return { kind: 'unavailable' };
    case 'PHRASE_UNAVAILABLE':
      return { kind: 'phrase-unavailable' };
    case 'KEY_UNAVAILABLE':
      return { kind: 'key-unavailable' };
    case 'PIN_REFUSED':
      return { kind: 'message', title: wording.pinRefused };
    case 'PIN_WAITING':
      return { kind: 'message', title: wording.waiting };
    default:
      return { kind: 'message', title: wording.failed, description: wording.failedSub };
  }
}

type Toast = (input: {
  title: string;
  description?: string;
  variant?: 'default' | 'success' | 'destructive';
}) => unknown;

/**
 * Shows a failure as a toast. Returns 'unavailable' for the "not available on this device yet" state the page
 * draws itself; a cancel shows nothing; a locked session toasts and calls `onLocked`.
 */
export function reportFailure(
  shell: { toast: Toast },
  error: unknown,
  onLocked?: () => void,
  wording: SecurityWording = W
): 'unavailable' | 'phrase-unavailable' | 'key-unavailable' | null {
  const failure = failureOf(error, wording);
  switch (failure.kind) {
    case 'lock-exists':
    case 'cancelled':
      return null;
    case 'unavailable':
    case 'phrase-unavailable':
    case 'key-unavailable':
      return failure.kind;
    case 'locked':
      shell.toast({ title: wording.sessionLocked, variant: 'destructive' });
      onLocked?.();
      return null;
    case 'message':
      shell.toast({
        title: failure.title,
        description: failure.description,
        variant: 'destructive',
      });
      return null;
  }
}
