'use client';

import { en, type MessageCatalog } from '@/lib/locale/messages';
import { useLocale } from '@/providers/LocaleProvider';

/**
 * The onboarding wording group of the active language. Onboarding pages also render where no
 * locale provider is mounted (unit renders); there the English group is used.
 */
export function useOnboardingCopy(): MessageCatalog['onboarding'] {
  try {
    return useLocale().t.onboarding ?? en.onboarding;
  } catch {
    return en.onboarding;
  }
}
