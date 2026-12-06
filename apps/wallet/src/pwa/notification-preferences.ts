import type { Locale } from '../lib/locale/index';

// Persisted preferences must be readable without loading the interface catalogue.
const PRICE_ALERT_LOCALES: Record<Locale, true> = {
  en: true,
  es: true,
  fr: true,
  de: true,
  pt: true,
  ar: true,
  it: true,
  hi: true,
  ja: true,
  ko: true,
};

export interface PriceAlert {
  id: string;
  token: string;
  symbol: string;
  direction: 'above' | 'below';
  threshold: number;
  enabled: boolean;
}

export interface PriceAlertSettings {
  revision: number;
  locale: Locale;
  alerts: PriceAlert[];
}

export function parsePriceAlerts(input: unknown): PriceAlert[] {
  if (!Array.isArray(input) || input.length > 32) throw new TypeError('Price alerts are invalid');
  const ids = new Set<string>();
  return input.map((value: unknown) => {
    if (!value || typeof value !== 'object' || Array.isArray(value))
      throw new TypeError('Price alert is invalid');
    const alert = value as Record<string, unknown>;
    if (
      Object.keys(alert).some(
        (key) => !['id', 'token', 'symbol', 'direction', 'threshold', 'enabled'].includes(key)
      ) ||
      typeof alert.id !== 'string' ||
      !/^[a-zA-Z0-9-]{1,64}$/.test(alert.id) ||
      ids.has(alert.id) ||
      typeof alert.token !== 'string' ||
      !/^(?:native|0x[0-9a-f]{40})$/.test(alert.token) ||
      typeof alert.symbol !== 'string' ||
      !/^[a-zA-Z0-9._-]{1,20}$/.test(alert.symbol) ||
      (alert.direction !== 'above' && alert.direction !== 'below') ||
      typeof alert.threshold !== 'number' ||
      !Number.isFinite(alert.threshold) ||
      alert.threshold <= 0 ||
      typeof alert.enabled !== 'boolean'
    )
      throw new TypeError('Price alert is invalid');
    ids.add(alert.id);
    return {
      id: alert.id,
      token: alert.token,
      symbol: alert.symbol,
      direction: alert.direction,
      threshold: alert.threshold,
      enabled: alert.enabled,
    };
  });
}

export function parsePriceAlertSettings(input: unknown): PriceAlertSettings {
  if (!input || typeof input !== 'object') throw new TypeError('Price alerts are invalid');
  const value = input as Record<string, unknown>;
  if (
    !Number.isSafeInteger(value.revision) ||
    (value.revision as number) < 0 ||
    typeof value.locale !== 'string' ||
    !Object.prototype.hasOwnProperty.call(PRICE_ALERT_LOCALES, value.locale)
  )
    throw new TypeError('Price alerts are invalid');
  return {
    revision: value.revision as number,
    locale: value.locale as Locale,
    alerts: parsePriceAlerts(value.alerts),
  };
}

export interface PriceAlertRequest {
  action: 'read' | 'save';
  endpoint: string;
  walletAddress: string;
  issuedAt: number;
  settings?: PriceAlertSettings;
}

export function priceAlertMessage(request: PriceAlertRequest): string {
  return JSON.stringify({
    action: `paxport:price-alerts:${request.action}`,
    endpoint: request.endpoint,
    walletAddress: request.walletAddress.toLowerCase(),
    issuedAt: request.issuedAt,
    ...(request.action === 'save' ? { settings: parsePriceAlertSettings(request.settings) } : {}),
  });
}

export async function requestPriceAlerts(
  wallet: { address: string; signMessage(message: string): Promise<string> },
  endpoint: string,
  settings?: PriceAlertSettings,
  isCurrent: () => boolean = () => true
): Promise<PriceAlertSettings> {
  const request: PriceAlertRequest = {
    action: settings ? 'save' : 'read',
    endpoint,
    walletAddress: wallet.address,
    issuedAt: Math.floor(Date.now() / 1_000),
    ...(settings ? { settings } : {}),
  };
  const signature = await wallet.signMessage(priceAlertMessage(request));
  if (!isCurrent()) throw new Error('Price alert account changed');
  const response = await fetch('/wallet/api/push/alerts/', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...request, signature }),
    cache: 'no-store',
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error('Price alerts could not be saved or loaded');
  const body: unknown = await response.json();
  if (
    !body ||
    typeof body !== 'object' ||
    !('ok' in body) ||
    body.ok !== true ||
    !('settings' in body)
  )
    throw new Error('Price alerts were not acknowledged');
  return parsePriceAlertSettings(body.settings);
}

export const NOTIFICATION_CATEGORIES = [
  'tx_received',
  'tx_sent',
  'price_alert',
  'security',
  'news',
] as const;
export type NotificationCategory = (typeof NOTIFICATION_CATEGORIES)[number];
export type NotificationPreferences = Record<NotificationCategory, boolean>;

export function parseNotificationPreferences(input: unknown): NotificationPreferences {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new TypeError('Notification preferences are invalid');
  }
  const record = input as Record<string, unknown>;
  if (
    Object.entries(record).some(
      ([key, value]) =>
        !NOTIFICATION_CATEGORIES.includes(key as NotificationCategory) || typeof value !== 'boolean'
    )
  ) {
    throw new TypeError('Notification preferences are invalid');
  }
  return Object.fromEntries(
    NOTIFICATION_CATEGORIES.map((key) => [key, record[key] !== false])
  ) as NotificationPreferences;
}

export function notificationAllowed(
  category: unknown,
  preferences: NotificationPreferences
): boolean {
  return (
    !NOTIFICATION_CATEGORIES.includes(category as NotificationCategory) ||
    preferences[category as NotificationCategory]
  );
}

export function localNotificationCategory(
  options?: NotificationOptions
): NotificationCategory | undefined {
  const category: unknown = options?.data?.category;
  if (NOTIFICATION_CATEGORIES.includes(category as NotificationCategory))
    return category as NotificationCategory;
  const tag = options?.tag ?? '';
  if (tag.startsWith('campaign:') || tag.startsWith('inactivity')) return 'news';
  if (/^\d+:0x[0-9a-f]{40}:(?:native|token):/.test(tag)) return 'tx_received';
  return undefined;
}
