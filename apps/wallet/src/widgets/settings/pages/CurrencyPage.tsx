'use client';

import { useState } from 'react';
import { announceCurrencyChanged, FIAT_CURRENCIES } from '@/lib/currency';
import { preferencesRepository } from '@/platform/storage/repositories';
import { useLocale } from '@/providers/LocaleProvider';
import { useInterface } from '@/theme/interface';
import { useRateStatus } from './PreferencesPage';
import { ChoiceList } from './ChoiceList';
import { SettingsPageFrame, type SettingsPageProps } from './SettingsPageFrame';

export function CurrencyPage({ notify, showHeading, onDone }: SettingsPageProps) {
  const { t } = useLocale();
  const [currency, setCurrency] = useState(() => preferencesRepository.read().currency);
  const { refreshRates } = useRateStatus();
  const list = (
    <ChoiceList
      label={t.settings.currency}
      choices={FIAT_CURRENCIES.map((c) => ({ value: c, label: c }))}
      selected={currency}
      onDone={onDone}
      onChoose={(c) => {
        setCurrency(c);
        preferencesRepository.update((current) => ({ ...current, currency: c }));
        announceCurrencyChanged();
        void refreshRates();
        notify?.(t.settings.saved);
      }}
    />
  );
  // On the desktop the list is the whole body of the popover.
  if (useInterface() === 'desktop') return list;
  return (
    <SettingsPageFrame title={t.settings.currency} showHeading={showHeading}>
      {list}
    </SettingsPageFrame>
  );
}
