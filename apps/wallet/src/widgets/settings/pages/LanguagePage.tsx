'use client';

import { useState } from 'react';
import { LOCALE_DISPLAY_NAMES, SUPPORTED_LOCALES, type Locale } from '@/lib/locale';
import { useLocale } from '@/providers/LocaleProvider';
import { useInterface } from '@/theme/interface';
import { ChoiceList } from './ChoiceList';
import { SettingsPageFrame, type SettingsPageProps } from './SettingsPageFrame';

export function LanguagePage({ notify, showHeading, onDone }: SettingsPageProps) {
  const { locale, setLocale: applyLocale, t } = useLocale();
  const [language, setLanguage] = useState<Locale>(() => locale);
  const list = (
    <ChoiceList
      label={t.settings.language}
      choices={SUPPORTED_LOCALES.map((l) => ({ value: l, label: LOCALE_DISPLAY_NAMES[l] }))}
      selected={language}
      onDone={onDone}
      onChoose={(l) => {
        setLanguage(l);
        applyLocale(l);
        notify?.(t.settings.saved);
      }}
    />
  );
  // On the desktop the list is the whole body of the popover.
  if (useInterface() === 'desktop') return list;
  return (
    <SettingsPageFrame title={t.settings.language} showHeading={showHeading}>
      {list}
    </SettingsPageFrame>
  );
}
