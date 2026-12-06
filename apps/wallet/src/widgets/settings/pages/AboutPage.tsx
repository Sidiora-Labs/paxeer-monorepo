'use client';

import { useState } from 'react';
import { ListRow } from '@/components/ui';
import { TYPE } from '@/components/ui/kit-styles';
import { PAXEER_CONFIG } from '@/lib/constants';
import { WALLET_VERSION_LABEL } from '@/lib/version';
import { browserInstallEnvironment, useInstallPrompt, type InstallEnvironment } from '@/pwa/InstallPrompt';
import { useLocale } from '@/providers/LocaleProvider';
import { SettingsGroup } from '../SettingsGroup';
import { SettingsPageFrame, type SettingsPageProps } from './SettingsPageFrame';

export const APP_VERSION = WALLET_VERSION_LABEL;

/** The install row: the function of the hosted install prompt in row form. */
function InstallRow({ environment }: { environment?: InstallEnvironment | null }) {
  const [resolved] = useState<InstallEnvironment | null>(() =>
    environment === undefined ? browserInstallEnvironment() : environment
  );
  const { state, install, pending } = useInstallPrompt(resolved);
  const { t } = useLocale();
  return (
    <div data-install-state={state} data-settings-row="install">
      {state === 'installed' && (
        <div data-ui="list-row" className="flex min-h-18 w-full flex-col justify-center bg-pax-card px-4 py-3">
          <span className={`block text-pax-light ${TYPE.body}`}>{t.settings.installed}</span>
          <span className={`block text-pax-success ${TYPE.rowSub}`}>{t.settings.installedBody}</span>
        </div>
      )}
      {state === 'available' && (
        <ListRow
          kind="action"
          title={pending ? t.settings.installing : t.settings.installApp}
          loading={pending}
          disabled={pending}
          onClick={() => void install()}
        />
      )}
      {state === 'ios' && (
        <div data-ui="list-row" className="flex min-h-18 w-full flex-col justify-center bg-pax-card px-4 py-3">
          <span className={`block text-pax-light ${TYPE.body}`}>{t.settings.installApp}</span>
          <span className={`block text-pax-subtle ${TYPE.rowSub}`}>{t.settings.installIos}</span>
        </div>
      )}
      {state === 'unavailable' && (
        <div data-ui="list-row" className="flex min-h-18 w-full flex-col justify-center bg-pax-card px-4 py-3">
          <span className={`block text-pax-light ${TYPE.body}`}>{t.settings.installApp}</span>
          <span className={`block text-pax-subtle ${TYPE.rowSub}`}>{t.settings.installMenu}</span>
        </div>
      )}
    </div>
  );
}

export function AboutPage({ showHeading, environment }: SettingsPageProps & { environment?: InstallEnvironment | null }) {
  const { t } = useLocale();
  return (
    <SettingsPageFrame title={t.settings.about} showHeading={showHeading}>
      <div className="flex flex-col items-center pt-4">
        {/* Kit gap 6.58: no wordmark slot; the name is set in type. */}
        <p aria-hidden="true" className={`h-6 leading-6 text-pax-off-white ${TYPE.headline}`}>
          Paxeer
        </p>
        <p className={`mt-2 text-pax-subtle ${TYPE.callout}`}>
          {t.settings.aboutVersion.replace('{version}', APP_VERSION)}
        </p>
      </div>
      <SettingsGroup footnote={<span className="block text-center">
            {t.settings.chainFootnote.replace('{id}', String(PAXEER_CONFIG.chainId))}
          </span>}>
        <InstallRow environment={environment} />
      </SettingsGroup>
    </SettingsPageFrame>
  );
}
