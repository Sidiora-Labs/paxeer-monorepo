'use client';

import { en, type MessageCatalog } from '@/lib/locale/messages';
import { useLocale } from '@/providers/LocaleProvider';

/**
 * The onboarding wording group of the active language. Onboarding pages also render where no
 * locale provider is mounted (unit renders); there the English group is used.
 */
const WORDING = {
  resendCode: 'Resend code',
  sendingCode: 'Sending code…',
  resendWait: 'Resend code in 0:{seconds}',
  tooManyRequests: 'Too many requests. Try again in a minute.',
  codeRejected: 'That code is not right. Check it and try again.',
  codeExpired: 'This code has expired.',
  setupSlow: 'This is taking longer than usual.',
  setupReason: 'We could not finish setting up your wallet. Try again or return to sign-in.',
  backToSignIn: 'Back to sign-in',
  protectDevice: 'Protect this device with a PIN',
  protectBody: 'Use a PIN to lock your wallet on this device.',
  notNow: 'Not now',
  unlockDevice: 'Unlock the wallet on this device',
  deviceWallet: 'Wallet on this device',
  replacesDevice: 'Replaces the wallet on this device',
  signedIn: 'Signed in',
  signInEmail: 'Sign in with email',
  callbackLoading: 'Finishing sign-in…',
  connectingWallet: 'Connecting your wallet…',
} as const;

export function useOnboardingCopy(): MessageCatalog['onboarding'] & typeof WORDING {
  try {
    return { ...(useLocale().t.onboarding ?? en.onboarding), ...WORDING };
  } catch {
    return { ...en.onboarding, ...WORDING };
  }
}
