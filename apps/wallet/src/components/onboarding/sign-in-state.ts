import { defineStorageRepository } from '@/platform/storage/registry';

export const RESEND_SECONDS = 30;
export const SETUP_TIMEOUT_MS = 20_000;

export const signInDraftRepository = defineStorageRepository<{
  email: string;
  resendAt: number;
} | null>({
  id: 'sign-in-draft',
  key: 'paxport:v1:sign-in-draft',
  owner: 'onboarding',
  schema: 'Email and resend availability | null',
  version: 1,
  area: 'session',
  sensitivity: 'private-metadata',
  retention: 'Until sign-in completes or the email is changed in this tab',
  quotaBytes: 2048,
  migration: 'No legacy record',
  resetOn: ['reset', 'logout', 'custody-switch', 'account-removal', 'uninstall'],
  corruption: 'reset-and-signal',
  prohibitedData: ['codes', 'credentials', 'keys', 'PINs'],
  fallback: () => null,
  parse: (input) => {
    if (input === null) return null;
    if (
      typeof input !== 'object' ||
      !('email' in input) ||
      typeof input.email !== 'string' ||
      input.email.length > 320 ||
      !('resendAt' in input) ||
      typeof input.resendAt !== 'number' ||
      !Number.isSafeInteger(input.resendAt) ||
      input.resendAt < 0
    )
      throw new TypeError('Invalid sign-in draft');
    return { email: input.email, resendAt: input.resendAt };
  },
});

export function normalizeEmailCode(value: string): string {
  return value.replace(/\D/g, '');
}

export function resendSeconds(resendAt: number, now = Date.now()): number {
  return Math.max(0, Math.ceil((resendAt - now) / 1000));
}

export function emailCodeLength(value: string | undefined): number | null {
  return value && /^(6|7|8|9|10)$/.test(value) ? Number(value) : null;
}

export function signInFailure(cause: unknown): 'expired' | 'wrong' | 'limited' | 'failed' {
  const code =
    typeof cause === 'object' && cause !== null && 'code' in cause ? String(cause.code) : '';
  const message = cause instanceof Error ? cause.message : '';
  const text = `${code} ${message}`;
  if (/expir|otp_expired/i.test(text)) return 'expired';
  if (/429|rate.?limit|too many|over_email_send_rate_limit/i.test(text)) return 'limited';
  if (/email_code_rejected|invalid.?otp|invalid.?code|wrong.?code/i.test(text)) return 'wrong';
  return 'failed';
}
