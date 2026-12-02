'use client';

import { useLocale } from '@/providers/LocaleProvider';
import { AppearanceSettings } from '@/theme/AppearanceSettings';
import { SettingsPageFrame, type SettingsPageProps } from './SettingsPageFrame';

export function AppearancePage({ showHeading }: SettingsPageProps) {
  const { t } = useLocale();
  return (
    <SettingsPageFrame title={t.settings.appearance} showHeading={showHeading}>
      <AppearanceSettings
        labels={{
          colourTheme: t.settings.colourTheme,
          system: t.settings.themeSystem,
          themes: { light: t.settings.themeLight, dark: t.settings.themeDark },
          balance: t.settings.previewBalance,
          pending: t.settings.previewPending,
          send: t.nav.send,
        }}
      />
    </SettingsPageFrame>
  );
}
