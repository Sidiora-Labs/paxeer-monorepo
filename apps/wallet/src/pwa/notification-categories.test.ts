import { expect, test } from 'vitest';
import {
  NOTIFICATION_CATEGORIES,
  notificationAllowed,
  parseNotificationPreferences,
} from './notification-preferences';

test.each(NOTIFICATION_CATEGORIES)(
  '%s notifications are dropped only when their category is off',
  (category) => {
    const preferences = parseNotificationPreferences({ [category]: false });
    expect(notificationAllowed(category, preferences)).toBe(false);
    for (const other of NOTIFICATION_CATEGORIES.filter((key) => key !== category)) {
      expect(notificationAllowed(other, preferences)).toBe(true);
    }
    expect(notificationAllowed(category, parseNotificationPreferences({}))).toBe(true);
  }
);

test('a payload without a category remains allowed when every category is off', () => {
  const preferences = parseNotificationPreferences(
    Object.fromEntries(NOTIFICATION_CATEGORIES.map((category) => [category, false]))
  );
  const payload: { title: string; category?: string } = { title: 'Wallet update' };
  expect(notificationAllowed(payload.category, preferences)).toBe(true);
});
