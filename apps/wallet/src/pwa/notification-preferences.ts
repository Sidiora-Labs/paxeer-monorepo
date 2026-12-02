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
