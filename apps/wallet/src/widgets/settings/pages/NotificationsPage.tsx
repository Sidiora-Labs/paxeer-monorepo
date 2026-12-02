'use client';

import { useState } from 'react';
import { ListRow, Spinner } from '@/components/ui';
import { TYPE } from '@/components/ui/kit-styles';
import { preferencesRepository } from '@/platform/storage/repositories';
import { usePWA } from '@/providers/PWAProvider';
import { useLocale } from '@/providers/LocaleProvider';
import { SettingsGroup } from '../SettingsGroup';
import { SettingsPageFrame, type SettingsPageProps } from './SettingsPageFrame';

export const NOTIFICATION_CATEGORIES = [
  { key: 'tx_received', label: 'notifyReceived', sub: 'notifyReceivedSub' },
  { key: 'tx_sent', label: 'notifySent', sub: 'notifySentSub' },
  { key: 'price_alert', label: 'notifyPrice', sub: 'notifyPriceSub' },
  { key: 'security', label: 'notifySecurity', sub: 'notifySecuritySub' },
  { key: 'news', label: 'notifyNetwork', sub: 'notifyNetworkSub' },
] as const;

/** The push master row: the function of the hosted notification toggle in row form. */
function PushRow() {
  const { pushSupported, notificationPermission, isSubscribed, subscribePush, unsubscribePush } = usePWA();
  const [loading, setLoading] = useState(false);
  const { t } = useLocale();
  const denied = notificationPermission === 'denied';
  const sub = !pushSupported
    ? t.settings.pushUnsupported
    : denied
      ? t.settings.pushBlocked
      : isSubscribed
        ? t.settings.pushOn
        : t.settings.pushOff;
  const toggle = async () => {
    setLoading(true);
    try {
      if (isSubscribed) await unsubscribePush();
      else await subscribePush();
    } finally {
      setLoading(false);
    }
  };
  if (loading) {
    return (
      <div data-ui="list-row" className="flex min-h-18 w-full items-center gap-3 bg-pax-card px-4">
        <span className="min-w-0 flex-1">
          <span className={`block truncate text-pax-light ${TYPE.body}`}>{t.settings.pushNotifications}</span>
          <span className={`block truncate text-pax-subtle ${TYPE.rowSub}`}>{sub}</span>
        </span>
        <Spinner size={20} />
      </div>
    );
  }
  return (
    <ListRow
      kind="toggle"
      title={t.settings.pushNotifications}
      sub={sub}
      checked={pushSupported && !denied && isSubscribed}
      disabled={!pushSupported || denied}
      onCheckedChange={() => void toggle()}
    />
  );
}

export function NotificationsPage({ showHeading }: SettingsPageProps) {
  const { t } = useLocale();
  const [enabled, setEnabled] = useState<Record<string, boolean>>(
    () => preferencesRepository.read().notifications
  );

  const toggle = (key: string) => {
    const next = { ...enabled, [key]: !enabled[key] };
    setEnabled(next);
    preferencesRepository.update((current) => ({
      ...current,
      notifications: next,
    }));
  };

  return (
    <SettingsPageFrame title={t.settings.notifications} showHeading={showHeading}>
      <SettingsGroup>
        <PushRow />
      </SettingsGroup>
      <SettingsGroup footnote={t.settings.pushAppliesNote}>
        {NOTIFICATION_CATEGORIES.map((p) => (
          <div key={p.key} data-settings-row={p.key}>
            <ListRow
              kind="toggle"
              title={t.settings[p.label]}
              sub={t.settings[p.sub]}
              checked={Boolean(enabled[p.key])}
              onCheckedChange={() => toggle(p.key)}
            />
          </div>
        ))}
      </SettingsGroup>
    </SettingsPageFrame>
  );
}
