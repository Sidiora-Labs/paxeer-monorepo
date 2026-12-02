import { describe, it, expect, test } from 'vitest';
import {
  SUPPORTED_LOCALES,
  DEFAULT_LOCALE,
  isRtlLocale,
  isValidLocale,
  migrateLocale,
  LOCALE_DISPLAY_NAMES,
} from './index';
import { getMessages, MESSAGE_CATALOGS } from './messages';
import {
  formatNumber,
  formatCurrency,
  formatTokenAmount,
  formatHumanTokenAmount,
  formatRawTokenAmount,
  formatCompactNumber,
  formatDate,
  formatPercent,
  plural,
} from './formatters';

describe('locale codes', () => {
  it('exports stable locale codes', () => {
    expect(SUPPORTED_LOCALES).toEqual(['en', 'es', 'fr', 'de', 'pt', 'ar', 'it', 'hi', 'ja', 'ko']);
  });

  it('defaults to en', () => {
    expect(DEFAULT_LOCALE).toBe('en');
  });

  it('identifies RTL locales', () => {
    expect(isRtlLocale('ar')).toBe(true);
    expect(isRtlLocale('en')).toBe(false);
    expect(isRtlLocale('he')).toBe(true);
    expect(isRtlLocale('es')).toBe(false);
  });

  it('validates locale codes', () => {
    expect(isValidLocale('en')).toBe(true);
    expect(isValidLocale('ar')).toBe(true);
    expect(isValidLocale('xx')).toBe(false);
    expect(isValidLocale('English')).toBe(false);
    expect(isValidLocale(null)).toBe(false);
  });
});

describe('legacy locale migration', () => {
  it('passes through valid locale codes', () => {
    expect(migrateLocale('en')).toBe('en');
    expect(migrateLocale('ar')).toBe('ar');
  });

  it('migrates legacy display names', () => {
    expect(migrateLocale('English')).toBe('en');
    expect(migrateLocale('Español')).toBe('es');
    expect(migrateLocale('Spanish')).toBe('es');
    expect(migrateLocale('Français')).toBe('fr');
    expect(migrateLocale('French')).toBe('fr');
    expect(migrateLocale('Deutsch')).toBe('de');
    expect(migrateLocale('German')).toBe('de');
    expect(migrateLocale('Português')).toBe('pt');
    expect(migrateLocale('Portuguese')).toBe('pt');
    expect(migrateLocale('العربية')).toBe('ar');
    expect(migrateLocale('Arabic')).toBe('ar');
  });

  it('falls back to default for unknown values', () => {
    expect(migrateLocale('Klingon')).toBe(DEFAULT_LOCALE);
    expect(migrateLocale('')).toBe(DEFAULT_LOCALE);
    expect(migrateLocale(null)).toBe(DEFAULT_LOCALE);
    expect(migrateLocale(undefined)).toBe(DEFAULT_LOCALE);
    expect(migrateLocale(42)).toBe(DEFAULT_LOCALE);
  });
});

describe('message catalogs', () => {
  it('has a catalog for every supported locale', () => {
    for (const locale of SUPPORTED_LOCALES) {
      const catalog = getMessages(locale);
      expect(catalog).toBeDefined();
      expect(catalog.common.ok).toBeTruthy();
      expect(catalog.nav.portfolio).toBeTruthy();
    }
  });

  it('falls back to English for unknown locale', () => {
    // @ts-expect-error testing invalid locale
    expect(getMessages('xx').common.ok).toBe(MESSAGE_CATALOGS.en.common.ok);
  });

  it('Arabic catalog has RTL-appropriate content', () => {
    const ar = getMessages('ar');
    expect(ar.common.ok).toBe('موافق');
    expect(ar.nav.send).toBe('إرسال');
  });

  it('all catalogs have identical key structure', () => {
    const enKeys = Object.keys(MESSAGE_CATALOGS.en).sort();
    for (const locale of SUPPORTED_LOCALES) {
      expect(Object.keys(MESSAGE_CATALOGS[locale]).sort()).toEqual(enKeys);
      for (const section of enKeys) {
        const enSection = (
          MESSAGE_CATALOGS.en as unknown as Record<string, Record<string, string>>
        )[section];
        const localeSection = (
          MESSAGE_CATALOGS[locale] as unknown as Record<string, Record<string, string>>
        )[section];
        expect(Object.keys(localeSection).sort()).toEqual(Object.keys(enSection).sort());
      }
    }
  });
});

describe('formatters', () => {
  it('formats numbers per locale', () => {
    const enFormatted = formatNumber(1234.56, 'en');
    expect(enFormatted).toContain('1');
    expect(enFormatted).toContain('234');
  });

  it('formats currency per locale', () => {
    const usd = formatCurrency(1234.56, 'en', 'USD');
    expect(usd).toContain('1');
    expect(usd).toContain('234');
  });

  it('formats token amounts with symbol', () => {
    const amount = formatHumanTokenAmount('1234.567890', 18, 'en', 'PAX');
    expect(amount).toContain('PAX');
    expect(amount).toContain('1');
    expect(amount).toContain('234');
    expect(amount).toBe('1,234.56789\u00A0PAX');
  });

  it('formats token amounts without symbol', () => {
    const amount = formatHumanTokenAmount('0.5', 18, 'en');
    expect(amount).not.toContain('undefined');
    expect(amount).toBe('0.5');
  });

  it('handles zero and NaN in token amounts', () => {
    expect(formatTokenAmount('0', 18, 'en', 'ETH')).toContain('0');
    expect(formatTokenAmount('not-a-number', 18, 'en', 'ETH')).toContain('0');
  });

  it('formats exact raw and human token boundaries', () => {
    expect(formatRawTokenAmount('1000000000000000000', 18, 'en')).toBe('1');
    expect(formatHumanTokenAmount('1', 18, 'en')).toBe('1');
    expect(formatHumanTokenAmount('1.0', 18, 'en')).toBe('1');
    expect(formatRawTokenAmount('9007199254740993', 0, 'en')).toBe('9,007,199,254,740,993');
    expect(formatHumanTokenAmount('9007199254740993.9999995', 18, 'en')).toBe(
      '9,007,199,254,740,994'
    );
    expect(formatRawTokenAmount('999999950000000000', 18, 'ar')).toBe('١');
    expect(formatHumanTokenAmount('1234.5', 18, 'ar')).toBe('١٬٢٣٤٫٥');
  });

  it('formats compact numbers', () => {
    const compact = formatCompactNumber(1500000, 'en');
    expect(compact).toContain('M');
  });

  it('formats dates', () => {
    const date = formatDate(new Date(2025, 0, 15), 'en');
    expect(date).toBeTruthy();
    expect(date.length).toBeGreaterThan(0);
  });

  it('formats percentages', () => {
    expect(formatPercent(5.5, 'en')).toContain('5');
    expect(formatPercent(-2.3, 'en')).toContain('2');
  });

  it('handles pluralization', () => {
    const zero = plural(0, 'en', { one: '%d item', other: '%d items' });
    const one = plural(1, 'en', { one: '%d item', other: '%d items' });
    const many = plural(5, 'en', { one: '%d item', other: '%d items' });
    expect(typeof zero).toBe('string');
    expect(typeof one).toBe('string');
    expect(typeof many).toBe('string');
  });
});

describe('locale display names', () => {
  it('has a display name for every supported locale', () => {
    for (const locale of SUPPORTED_LOCALES) {
      expect(LOCALE_DISPLAY_NAMES[locale]).toBeTruthy();
    }
  });

  it('Arabic display name is in Arabic script', () => {
    expect(LOCALE_DISPLAY_NAMES.ar).toBe('العربية');
  });
});

function contact_duplicate_messages_name_the_existing_contact() {
  const en = getMessages('en').contacts;
  expect(en.duplicateAddress).toBe('{name} already uses this address');
  expect(en.editDuplicate).toBe('Edit {name}');

  for (const locale of SUPPORTED_LOCALES) {
    const contacts = getMessages(locale).contacts;
    for (const template of [contacts.duplicateAddress, contacts.editDuplicate]) {
      expect(template.match(/\{name\}/g)).toHaveLength(1);
      expect(template.replace('{name}', 'أمل')).toContain('أمل');
    }
    if (locale !== 'en') {
      expect(contacts.duplicateAddress).not.toBe(en.duplicateAddress);
      expect(contacts.editDuplicate).not.toBe(en.editDuplicate);
    }
  }
}

function contact_address_messages_distinguish_checksum_errors_and_own_accounts() {
  const en = getMessages('en').contacts;
  expect(en.checksumError).toBe(
    'This address has a typing error (checksum). Check it and try again'
  );
  expect(en.ownAccount).toBe('This is one of your accounts');
  expect(en.checksumError).not.toBe(en.invalidAddress);

  for (const locale of SUPPORTED_LOCALES) {
    const contacts = getMessages(locale).contacts;
    expect(contacts.checksumError.trim()).not.toBe('');
    expect(contacts.ownAccount.trim()).not.toBe('');
    expect(contacts.checksumError).not.toBe(contacts.invalidAddress);
    expect(contacts.ownAccount).not.toBe(contacts.checksumError);
    if (locale !== 'en') {
      expect(contacts.checksumError).not.toBe(en.checksumError);
      expect(contacts.ownAccount).not.toBe(en.ownAccount);
    }
  }
}

function security_titles_follow_the_selected_language() {
  const titles = {
    en: 'Security',
    es: 'Seguridad',
    fr: 'Sécurité',
    de: 'Sicherheit',
    pt: 'Segurança',
    ar: 'الأمان',
    it: 'Sicurezza',
    hi: 'सुरक्षा',
    ja: 'セキュリティ',
    ko: '보안',
  } as const;

  for (const locale of SUPPORTED_LOCALES) {
    expect(getMessages(locale).security.title).toBe(titles[locale]);
    expect(getMessages('en').security.title).toBe(titles.en);
  }
}

function security_catalogues_cover_pages_actions_warnings_and_errors() {
  const en = getMessages('en').security;
  const keys = Object.keys(en) as (keyof typeof en)[];
  const translatedKeys = [
    'title',
    'changePin',
    'autoLock',
    'deviceLock',
    'recoveryPhrase',
    'privateKey',
    'removeWallet',
    'managedFootnote',
    'injectedInfo',
    'noWallet',
    'neverShare',
    'removeLoss',
    'haveBackupNeeded',
    'toastPinChanged',
    'toastPasskeyAdded',
    'toastDeviceLockOn',
    'toastCopiedSecretSub',
    'phraseUnavailable',
    'keyUnavailable',
    'notAvailable',
    'pinRefused',
    'waiting',
    'sessionLocked',
    'failed',
    'failedSub',
    'busy',
  ] as const satisfies readonly (keyof typeof en)[];

  for (const locale of SUPPORTED_LOCALES) {
    const security = getMessages(locale).security;
    expect(Object.keys(security).sort()).toEqual([...keys].sort());
    for (const key of keys) {
      expect(security[key].trim(), `${locale}.security.${key}`).not.toBe('');
      expect(security[key].match(/\{\w+\}/g) ?? []).toEqual(en[key].match(/\{\w+\}/g) ?? []);
    }
    if (locale !== 'en') {
      for (const key of translatedKeys) {
        expect(security[key], `${locale}.security.${key}`).not.toBe(en[key]);
      }
    }
    expect(security.minutesOne.replace('{count}', '1')).not.toContain('{count}');
    expect(security.minutesOther.replace('{count}', '5')).not.toContain('{count}');
    expect(security.word.replace('{count}', '12')).toContain('12');
  }
  expect(en.minutesOne.replace('{count}', '1')).toBe('1 minute');
  expect(en.minutesOther.replace('{count}', '5')).toBe('5 minutes');
  expect(en.word.replace('{count}', '12')).toBe('Word 12');
}

function english_retry_actions_use_sentence_case_try_again() {
  expect(getMessages('en').common.retry).toBe('Try again');
  for (const section of Object.values(getMessages('en'))) {
    for (const message of Object.values(section)) {
      expect(message).not.toMatch(/\bRetry\b|\bTry Again\b/);
    }
  }
}

test(
  contact_duplicate_messages_name_the_existing_contact.name,
  contact_duplicate_messages_name_the_existing_contact
);
test(
  contact_address_messages_distinguish_checksum_errors_and_own_accounts.name,
  contact_address_messages_distinguish_checksum_errors_and_own_accounts
);
test(
  security_titles_follow_the_selected_language.name,
  security_titles_follow_the_selected_language
);
test(
  security_catalogues_cover_pages_actions_warnings_and_errors.name,
  security_catalogues_cover_pages_actions_warnings_and_errors
);
test(
  english_retry_actions_use_sentence_case_try_again.name,
  english_retry_actions_use_sentence_case_try_again
);
