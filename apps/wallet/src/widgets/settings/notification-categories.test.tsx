// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { mount, type Mounted } from '@/account/test/render';
import { SUPPORTED_LOCALES, type Locale } from '@/lib/locale';
import { getMessages } from '@/lib/locale/messages';
import { NOTIFICATION_CATEGORY_MESSAGES } from '@/lib/locale/notification-category-messages';
import { preferencesRepository } from '@/platform/storage/repositories';
import { NOTIFICATION_CATEGORIES } from '@/pwa/notification-preferences';
import { NotificationsPage } from './pages/NotificationsPage';

let locale: Locale = 'en';
let subscribed = false;
let view: Mounted | undefined;
vi.mock('@/providers/LocaleProvider', () => ({
  useLocale: () => ({ locale, t: getMessages(locale) }),
}));
vi.mock('@/providers/PWAProvider', () => ({
  usePWA: () => ({
    isSubscribed: subscribed,
    pushSupported: true,
    notificationPermission: 'granted',
  }),
}));
vi.mock('@/providers/WalletProvider', () => ({ useWallet: () => ({ address: null }) }));
vi.mock('@/theme/interface', () => ({ useInterface: () => 'phone' }));

beforeEach(() => {
  localStorage.clear();
  locale = 'en';
  subscribed = false;
});
afterEach(async () => {
  await view?.unmount();
  view = undefined;
  vi.restoreAllMocks();
});

const switches = '[aria-label="Notification categories"] [role="switch"]';
const titles = [
  'Transaction received',
  'Transaction sent',
  'Price alerts',
  'Security alerts',
  'Network updates',
];
const toggle = (title: string) =>
  `[aria-label="Notification categories"] [data-ui="list-row"]:nth-child(${titles.indexOf(title) + 1}) [role="switch"]`;

test.each([false, true])(
  'five categories default on and remain operable with push %s',
  async (push) => {
    subscribed = push;
    view = await mount(<NotificationsPage />);
    const rows = view.all<HTMLInputElement>(switches);
    expect(rows).toHaveLength(5);
    for (const [index, row] of rows.entries()) {
      expect(row.closest('label')?.textContent).toContain(titles[index]);
      expect(row.getAttribute('aria-checked')).toBe('true');
      expect(row.disabled).toBe(false);
    }
    const update = vi.spyOn(preferencesRepository, 'update');
    await view.click(toggle('Transaction sent'));
    expect(update).toHaveBeenCalledOnce();
    expect(preferencesRepository.read().notifications).toEqual({
      tx_received: true,
      tx_sent: false,
      price_alert: true,
      security: true,
      news: true,
    });
    expect(view.query(toggle('Transaction sent'))?.getAttribute('aria-checked')).toBe('false');
  }
);

test('category choices survive remount and preserve other preferences', async () => {
  preferencesRepository.update((current) => ({ ...current, currency: 'EUR' }));
  view = await mount(<NotificationsPage />);
  await view.click(toggle('Transaction sent'));
  await view.click(toggle('Network updates'));
  await view.unmount();
  view = await mount(<NotificationsPage />);
  expect(view.all(switches).map((row) => row.getAttribute('aria-checked'))).toEqual([
    'true',
    'false',
    'true',
    'true',
    'false',
  ]);
  expect(preferencesRepository.read().currency).toBe('EUR');
  await view.click(toggle('Transaction sent'));
  expect(preferencesRepository.read().notifications.tx_sent).toBe(true);
});

test('security explains that no alerts are sent yet and keeps the selected preference', async () => {
  view = await mount(<NotificationsPage />);
  const row = view.query(toggle('Security alerts'))?.closest('[data-ui="list-row"]');
  expect(row?.textContent).toContain(NOTIFICATION_CATEGORY_MESSAGES.en.security.sub);
  await view.click(toggle('Security alerts'));
  expect(preferencesRepository.read().notifications.security).toBe(false);
});

test.each(SUPPORTED_LOCALES)(
  'all category keys and rendered rows are translated in %s',
  async (language) => {
    locale = language;
    expect(Object.keys(NOTIFICATION_CATEGORY_MESSAGES).sort()).toEqual(
      [...SUPPORTED_LOCALES].sort()
    );
    const words = NOTIFICATION_CATEGORY_MESSAGES[language];
    expect(Object.keys(words).sort()).toEqual(['heading', ...NOTIFICATION_CATEGORIES].sort());
    expect(words.heading.trim()).not.toBe('');
    view = await mount(<NotificationsPage />);
    expect(view.container.textContent).toContain(words.heading);
    for (const category of NOTIFICATION_CATEGORIES) {
      expect(Object.keys(words[category]).sort()).toEqual(['sub', 'title']);
      for (const key of ['title', 'sub'] as const) {
        expect(words[category][key].trim()).not.toBe('');
        expect(view.container.textContent).toContain(words[category][key]);
        if (language !== 'en')
          expect(words[category][key]).not.toBe(NOTIFICATION_CATEGORY_MESSAGES.en[category][key]);
      }
    }
  }
);
