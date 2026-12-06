'use client';

import { useMemo } from 'react';
import { en } from '@/lib/locale/messages';
import { formatEntry, type EntryMessages } from '@/lib/locale/security-messages';
import { useLocale } from '@/providers/LocaleProvider';

export function onboardingExtras(messages: EntryMessages) {
  return {
    resendCode: messages.onboarding_resendCode,
    sendingCode: messages.onboarding_sendingCode,
    resendWait: messages.onboarding_resendWait,
    tooManyRequests: messages.onboarding_tooManyRequests,
    codeRejected: messages.onboarding_codeRejected,
    codeExpired: messages.onboarding_codeExpired,
    setupSlow: messages.onboarding_setupSlow,
    setupReason: messages.onboarding_setupReason,
    backToSignIn: messages.onboarding_backToSignIn,
    protectDevice: messages.onboarding_protectDevice,
    protectBody: messages.onboarding_protectBody,
    notNow: messages.lock_passkey_notNow,
    unlockDevice: messages.onboarding_unlockDevice,
    deviceWallet: messages.onboarding_deviceWallet,
    replacesDevice: messages.onboarding_replacesDevice,
    signedIn: messages.onboarding_signedIn,
    signInEmail: messages.setup_addEmbedded,
    callbackLoading: messages.onboarding_callbackLoading,
    connectingWallet: messages.onboarding_connectingWallet,
    embeddedUnconfigured: messages.onboarding_embeddedUnconfigured,
    slide: messages.onboarding_slide,
    page: (current: number, total: number) =>
      formatEntry(messages.onboarding_page, { current, total }),
    or: messages.onboarding_or,
    emailPlaceholder: messages.onboarding_emailPlaceholder,
    google: messages.onboarding_google,
    discord: messages.onboarding_discord,
    github: messages.onboarding_github,
    apple: messages.onboarding_apple,
    twitter: messages.onboarding_twitter,
  };
}

export function useOnboardingCopy() {
  let catalog = en;
  try {
    catalog = useLocale().t ?? en;
  } catch {
    // Standalone views use the English catalogue.
  }
  return useMemo(
    () => ({
      ...(catalog.onboarding ?? en.onboarding),
      ...onboardingExtras(catalog.entry ?? en.entry),
    }),
    [catalog]
  );
}
