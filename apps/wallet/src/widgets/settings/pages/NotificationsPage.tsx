'use client';

import { useEffect, useRef, useState } from 'react';
import { Button, ListRow, SelectField, TextField } from '@/components/ui';
import { getCurrentSubscription, getNotificationPermission } from '@/lib/push';
import { usePWA } from '@/providers/PWAProvider';
import { useLocale } from '@/providers/LocaleProvider';
import { useWallet } from '@/providers/WalletProvider';
import { PRICE_ALERT_MESSAGES } from '@/lib/locale/additional-messages';
import { NOTIFICATION_CATEGORY_MESSAGES } from '@/lib/locale/notification-category-messages';
import { preferencesRepository } from '@/platform/storage/repositories';
import { useSendableTokens, type SendableToken } from '@/widgets/send/useSendableTokens';
import {
  parsePriceAlerts,
  NOTIFICATION_CATEGORIES,
  parseNotificationPreferences,
  requestPriceAlerts,
  type PriceAlert,
  type PriceAlertSettings,
} from '@/pwa/notification-preferences';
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
      <NotificationCategories />
      <PriceAlertsSection notify={notify} />
    </SettingsPageFrame>
  );
}

function NotificationCategories() {
  const { locale } = useLocale();
  const words = NOTIFICATION_CATEGORY_MESSAGES[locale];
  const [preferences, setPreferences] = useState(() =>
    parseNotificationPreferences(preferencesRepository.read().notifications)
  );
  useEffect(() => {
    const refresh = () =>
      setPreferences(parseNotificationPreferences(preferencesRepository.read().notifications));
    window.addEventListener('storage', refresh);
    return () => window.removeEventListener('storage', refresh);
  }, []);
  return (
    <SettingsGroup title={words.heading} label={words.heading}>
      {NOTIFICATION_CATEGORIES.map((category) => (
        <ListRow
          key={category}
          kind="toggle"
          title={words[category].title}
          sub={words[category].sub}
          checked={preferences[category]}
          onCheckedChange={(checked) => {
            const saved = preferencesRepository.update((current) => ({
              ...current,
              notifications: { ...current.notifications, [category]: checked },
            }));
            setPreferences(parseNotificationPreferences(saved.notifications));
          }}
        />
      ))}
    </SettingsGroup>
  );
}

function PriceAlertsSection({ notify }: Pick<SettingsPageProps, 'notify'>) {
  const { locale } = useLocale();
  const { isSubscribed } = usePWA();
  const { address, signMessage } = useWallet();
  const words = PRICE_ALERT_MESSAGES[locale];
  return (
    <section aria-label={words.title} className="flex flex-col gap-4">
      <h3 className="text-pax-primary">{words.title}</h3>
      <p className="text-sm text-pax-secondary">{words.description}</p>
      {isSubscribed && address ? (
        <ConnectedPriceAlerts key={address} wallet={{ address, signMessage }} notify={notify} />
      ) : (
        <p className="text-sm text-pax-secondary">{words.enablePush}</p>
      )}
    </section>
  );
}

type AlertWallet = { address: string; signMessage(message: string): Promise<string> };

function ConnectedPriceAlerts({
  wallet,
  notify,
}: {
  wallet: AlertWallet;
  notify?: (message: string) => void;
}) {
  const { tokens, loading } = useSendableTokens(wallet.address);
  return <PriceAlertsEditor wallet={wallet} tokens={tokens} loading={loading} notify={notify} />;
}

export function PriceAlertsEditor({
  wallet,
  tokens,
  loading = false,
  notify,
}: {
  wallet: AlertWallet;
  tokens: SendableToken[];
  loading?: boolean;
  notify?: (message: string) => void;
}) {
  const { locale } = useLocale();
  const words = PRICE_ALERT_MESSAGES[locale];
  const [settings, setSettings] = useState<PriceAlertSettings | null>(null);
  const [token, setToken] = useState('');
  const [direction, setDirection] = useState<'above' | 'below'>('above');
  const [threshold, setThreshold] = useState('');
  const [enabled, setEnabled] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const running = useRef(false);
  const endpoint = useRef<string | null>(null);
  const active = useRef(true);
  const identity = useRef(wallet.address);
  identity.current = wallet.address;
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  const held = tokens.filter(
    (item) => /^\d+$/.test(item.balanceRaw) && BigInt(item.balanceRaw) > 0n
  );
  const selected = held.find((item) => (item.address?.toLowerCase() ?? 'native') === token);

  async function synchronize(alerts?: PriceAlert[]) {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError(null);
    const address = wallet.address;
    const isCurrent = () => active.current && identity.current === address;
    try {
      const subscription = await getCurrentSubscription();
      if (!isCurrent()) return;
      if (!subscription) throw new Error('Push subscription is unavailable');
      if (alerts && (!settings || endpoint.current !== subscription.endpoint))
        throw new Error('Push subscription changed');
      const result = await requestPriceAlerts(
        wallet,
        subscription.endpoint,
        alerts && settings ? { ...settings, locale, alerts } : undefined,
        isCurrent
      );
      if (!isCurrent()) return;
      endpoint.current = subscription.endpoint;
      setSettings(result);
      if (alerts) {
        setThreshold('');
        notify?.(words.saved);
      }
    } catch {
      if (isCurrent()) setError(words.failed);
    } finally {
      running.current = false;
      if (isCurrent()) setBusy(false);
    }
  }

  function addAlert() {
    const price = Number(threshold);
    if (!selected || !Number.isFinite(price) || price <= 0 || !settings) {
      setError(words.invalid);
      return;
    }
    try {
      const alerts = parsePriceAlerts([
        ...settings.alerts,
        {
          id: crypto.randomUUID(),
          token,
          symbol: selected.symbol,
          direction,
          threshold: price,
          enabled,
        },
      ]);
      void synchronize(alerts);
    } catch {
      setError(words.invalid);
    }
  }

  return (
    <div className="flex flex-col gap-4" aria-busy={busy}>
      <Button variant="secondary" disabled={busy} onClick={() => void synchronize()}>
        {words.load}
      </Button>
      {error && (
        <p role="alert" className="text-sm text-pax-danger">
          {error}
        </p>
      )}
      {settings && (
        <>
          {settings.alerts.length === 0 && (
            <p className="text-sm text-pax-secondary">{words.empty}</p>
          )}
          <SettingsGroup>
            {settings.alerts.map((alert) => (
              <div key={alert.id} data-price-alert={alert.id}>
                <ListRow
                  kind="toggle"
                  title={`${alert.symbol} ${words[alert.direction]} ${alert.threshold} USD`}
                  sub={alert.enabled ? words.on : words.off}
                  checked={alert.enabled}
                  disabled={busy}
                  onCheckedChange={() =>
                    void synchronize(
                      settings.alerts.map((item) =>
                        item.id === alert.id ? { ...item, enabled: !item.enabled } : item
                      )
                    )
                  }
                />
                <Button
                  variant="text"
                  disabled={busy}
                  aria-label={`${words.remove}: ${alert.symbol}`}
                  onClick={() =>
                    void synchronize(settings.alerts.filter((item) => item.id !== alert.id))
                  }
                >
                  {words.remove}
                </Button>
              </div>
            ))}
          </SettingsGroup>
          {!loading && held.length === 0 && (
            <p className="text-sm text-pax-secondary">{words.noTokens}</p>
          )}
          <fieldset
            disabled={busy || loading || settings.alerts.length >= 32}
            className="flex min-w-0 flex-col gap-4"
          >
            <SelectField
              label={words.token}
              value={token}
              onChange={(event) => setToken(event.target.value)}
              options={[
                { value: '', label: words.token },
                ...held.map((item) => ({
                  value: item.address?.toLowerCase() ?? 'native',
                  label: item.symbol,
                })),
              ]}
            />
            {selected?.priceUsd == null && selected && (
              <p className="text-sm text-pax-secondary">{words.noPrice}</p>
            )}
            <SelectField
              label={words.direction}
              value={direction}
              onChange={(event) => setDirection(event.target.value as 'above' | 'below')}
              options={[
                { value: 'above', label: words.above },
                { value: 'below', label: words.below },
              ]}
            />
            <TextField
              label={words.threshold}
              type="number"
              inputMode="decimal"
              min="0"
              step="any"
              value={threshold}
              onChange={(event) => setThreshold(event.target.value)}
            />
            <ListRow
              kind="toggle"
              title={words.title}
              sub={enabled ? words.on : words.off}
              checked={enabled}
              onCheckedChange={() => setEnabled(!enabled)}
            />
            <Button disabled={!selected || !threshold} onClick={addAlert}>
              {words.add}
            </Button>
          </fieldset>
        </>
      )}
    </div>
  );
}
