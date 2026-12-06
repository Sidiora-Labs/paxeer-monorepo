import type { Locale } from './index';
import { useLocale } from '@/providers/LocaleProvider';

export const IMPORT_KEY_NAME_MESSAGES: Readonly<Record<Locale, { accountName: string }>> = {
  en: { accountName: 'Account name (optional)' },
  es: { accountName: 'Nombre de la cuenta (opcional)' },
  fr: { accountName: 'Nom du compte (facultatif)' },
  de: { accountName: 'Kontoname (optional)' },
  pt: { accountName: 'Nome da conta (opcional)' },
  ar: { accountName: 'اسم الحساب (اختياري)' },
  it: { accountName: 'Nome account (facoltativo)' },
  hi: { accountName: 'खाते का नाम (वैकल्पिक)' },
  ja: { accountName: 'アカウント名（任意）' },
  ko: { accountName: '계정 이름 (선택 사항)' },
};

export function useImportKeyNameMessages() {
  let locale: Locale = 'en';
  try {
    locale = useLocale().locale;
  } catch {
    /* English outside the locale provider. */
  }
  return IMPORT_KEY_NAME_MESSAGES[locale];
}
