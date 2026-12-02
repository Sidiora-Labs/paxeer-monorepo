'use client';

import { useRef, useState } from 'react';
import { ListRow } from '@/components/ui';
import { getNotificationPermission } from '@/lib/push';
import { usePWA } from '@/providers/PWAProvider';
import { useLocale } from '@/providers/LocaleProvider';
import { SettingsGroup } from '../SettingsGroup';
import { settingsWording } from '../wording';
import { SettingsPageFrame, type SettingsPageProps } from './SettingsPageFrame';

export async function settlePushSubscription(
  pending: Promise<PushSubscription | null>
): Promise<boolean> {
  try {
    return (await pending) !== null;
  } catch {
    return false;
  }
}

export function pushFailureFeedback(
  permission: NotificationPermission | 'unsupported',
  locale: Parameters<typeof settingsWording>[0]
) {
  const wording = settingsWording(locale);
  return permission === 'denied'
    ? { blocked: true, sub: wording.pushBlocked, toast: null }
    : { blocked: false, sub: null, toast: wording.pushEnableFailed };
}

function PushRow({ notify }: Pick<SettingsPageProps, 'notify'>) {
  const { pushSupported, notificationPermission, isSubscribed, subscribePush, unsubscribePush } =
    usePWA();
  const [loading, setLoading] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const running = useRef(false);
  const { locale } = useLocale();
  const wording = settingsWording(locale);
  const denied = notificationPermission === 'denied' || blocked;
  const toggle = async () => {
    if (running.current) return;
    running.current = true;
    setLoading(true);
    try {
      if (isSubscribed) {
        if (!(await unsubscribePush())) notify?.(wording.pushDisableFailed);
      } else if (!(await settlePushSubscription(subscribePush()))) {
        const feedback = pushFailureFeedback(getNotificationPermission(), locale);
        setBlocked(feedback.blocked);
        if (feedback.toast) notify?.(feedback.toast);
      }
    } catch {
      notify?.(isSubscribed ? wording.pushDisableFailed : wording.pushEnableFailed);
    } finally {
      running.current = false;
      setLoading(false);
    }
  };
  return (
    <PushNotificationSwitch
      state={{ pushSupported, notificationPermission, isSubscribed }}
      blocked={denied}
      busy={loading}
      onToggle={() => void toggle()}
    />
  );
}

export function PushNotificationSwitch({
  state,
  blocked = false,
  busy = false,
  onToggle,
}: {
  state: Pick<
    ReturnType<typeof usePWA>,
    'pushSupported' | 'notificationPermission' | 'isSubscribed'
  >;
  blocked?: boolean;
  busy?: boolean;
  onToggle?(): void;
}) {
  const { t, locale } = useLocale();
  const wording = settingsWording(locale);
  const { pushSupported, notificationPermission, isSubscribed } = state;
  const denied = notificationPermission === 'denied' || blocked;
  const sub = !pushSupported
    ? t.settings.pushUnsupported
    : denied
      ? wording.pushBlocked
      : isSubscribed
        ? t.settings.pushOn
        : t.settings.pushOff;
  return (
    <ListRow
      kind="toggle"
      title={t.settings.pushNotifications}
      sub={sub}
      checked={pushSupported && !denied && isSubscribed}
      loading={busy}
      disabled={busy || !pushSupported || denied}
      onCheckedChange={onToggle}
    />
  );
}

export function NotificationsPage({ showHeading, notify }: SettingsPageProps) {
  const { t } = useLocale();
  return (
    <SettingsPageFrame title={t.settings.notifications} showHeading={showHeading}>
      <SettingsGroup>
        <PushRow notify={notify} />
      </SettingsGroup>
    </SettingsPageFrame>
  );
}
