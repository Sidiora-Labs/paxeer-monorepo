// @vitest-environment jsdom
import { Wallet, verifyMessage } from 'ethers';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { mount, type Mounted } from '@/account/test/render';
import { SUPPORTED_LOCALES, type Locale } from '@/lib/locale';
import { getMessages } from '@/lib/locale/messages';
import { PRICE_ALERT_MESSAGES } from '@/lib/locale/additional-messages';
import {
  parsePriceAlerts,
  parsePriceAlertSettings,
  priceAlertMessage,
  type PriceAlertSettings,
} from '@/pwa/notification-preferences';
import { NotificationsPage, PriceAlertsEditor } from './pages/NotificationsPage';
import type { SendableToken } from '@/widgets/send/useSendableTokens';

let locale: Locale = 'en';
const owner = new Wallet(`0x${'11'.repeat(32)}`);
let subscribed = true;
const endpoint = 'https://fcm.googleapis.com/fcm/send/settings-alerts';
const tokenWithoutPrice = '0x1111111111111111111111111111111111111111';
const tokens: SendableToken[] = [
  {
    symbol: 'PAX',
    name: 'Paxeer',
    decimals: 18,
    balance: '1',
    balanceRaw: '1000000000000000000',
    priceUsd: '9',
  },
  {
    symbol: 'TEST',
    name: 'Test token',
    address: tokenWithoutPrice,
    decimals: 18,
    balance: '1',
    balanceRaw: '1000000000000000000',
    priceUsd: null,
  },
  {
    symbol: 'EMPTY',
    name: 'Empty holding',
    address: '0x2222222222222222222222222222222222222222',
    decimals: 18,
    balance: '0',
    balanceRaw: '0',
    priceUsd: '1',
  },
];
vi.mock('@/providers/LocaleProvider', () => ({
  useLocale: () => ({ locale, t: getMessages(locale) }),
}));
vi.mock('@/providers/WalletProvider', () => ({
  useWallet: () => ({
    address: owner.address,
    signMessage: (message: string) => owner.signMessage(message),
  }),
}));
vi.mock('@/providers/PWAProvider', () => ({
  usePWA: () => ({
    isSubscribed: subscribed,
    pushSupported: true,
    notificationPermission: 'granted',
  }),
}));
vi.mock('@/widgets/send/useSendableTokens', () => ({
  useSendableTokens: () => ({ tokens, loading: false }),
}));
vi.mock('@/theme/interface', () => ({ useInterface: () => 'phone' }));
vi.mock('@/lib/push', () => ({
  getCurrentSubscription: async () => (subscribed ? { endpoint } : null),
  getNotificationPermission: () => 'granted',
}));

let settings: PriceAlertSettings;
let view: Mounted | undefined;
let refuseSave = false;
const fetcher = vi.fn(async (_url: unknown, init?: RequestInit) => {
  const request = JSON.parse(String(init?.body));
  expect(verifyMessage(priceAlertMessage(request), request.signature)).toBe(owner.address);
  expect(request.endpoint).toBe(endpoint);
  if (request.action === 'save') {
    if (refuseSave) return new Response('{}', { status: 503 });
    expect(request.settings.revision).toBe(settings.revision);
    settings = parsePriceAlertSettings({ ...request.settings, revision: settings.revision + 1 });
  }
  return new Response(JSON.stringify({ ok: true, settings }), {
    headers: { 'Content-Type': 'application/json' },
  });
});

beforeEach(() => {
  locale = 'en';
  subscribed = true;
  refuseSave = false;
  settings = { revision: 0, locale: 'en', alerts: [] };
  fetcher.mockClear();
  vi.stubGlobal('fetch', fetcher);
});
afterEach(async () => {
  await view?.unmount();
  view = undefined;
  vi.unstubAllGlobals();
});

async function clickText(text: string) {
  const button = view!.all<HTMLButtonElement>('button').find((item) => item.textContent === text);
  expect(button).toBeDefined();
  const index = view!.all('button').indexOf(button!);
  button!.setAttribute('data-test-button', String(index));
  await view!.click(`[data-test-button="${index}"]`);
}

test('notifications settings save a held-token threshold with its push subscription, toggle it and delete it', async () => {
  view = await mount(<NotificationsPage />);
  expect(view.container.textContent).toContain('Price alerts');
  expect(fetcher).not.toHaveBeenCalled();
  await clickText('Load alerts');
  expect(view.container.textContent).toContain('No price alerts yet.');
  expect(view.all('option').some((item) => item.textContent === 'EMPTY')).toBe(false);
  await view.type('select', 'native');
  await view.type('input[type="number"]', '10');
  await clickText('Add alert');
  expect(settings.alerts).toEqual([
    expect.objectContaining({
      token: 'native',
      symbol: 'PAX',
      threshold: 10,
      direction: 'above',
      enabled: true,
    }),
  ]);
  expect(view.container.textContent).toContain('PAX Above 10 USD');
  await view.click('[data-price-alert] [role="switch"]');
  expect(settings.alerts[0].enabled).toBe(false);
  expect(view.query('[data-price-alert] [role="switch"]')?.getAttribute('aria-checked')).toBe(
    'false'
  );
  await clickText('Delete alert');
  expect(settings.alerts).toEqual([]);
  expect(view.query('[data-price-alert]')).toBeNull();
  await view.unmount();
  view = await mount(<NotificationsPage />);
  await clickText('Load alerts');
  expect(view.container.textContent).toContain('No price alerts yet.');
});

test('a below-price alert for an unpriced held token explains that it waits for price data', async () => {
  view = await mount(<NotificationsPage />);
  await clickText('Load alerts');
  await view.type('select', tokenWithoutPrice);
  expect(view.container.textContent).toContain(PRICE_ALERT_MESSAGES.en.noPrice);
  const direction = view.all<HTMLSelectElement>('select')[1];
  direction.setAttribute('data-direction', '');
  await view.type('[data-direction]', 'below');
  await view.type('input[type="number"]', '0.25');
  await clickText('Add alert');
  expect(settings.alerts[0]).toMatchObject({
    token: tokenWithoutPrice,
    direction: 'below',
    threshold: 0.25,
  });
});

test('invalid thresholds are refused and a failed save leaves the acknowledged settings intact', async () => {
  view = await mount(<NotificationsPage />);
  await clickText('Load alerts');
  await view.type('select', 'native');
  for (const price of ['0', '-1']) {
    await view.type('input[type="number"]', price);
    await clickText('Add alert');
    expect(view.text('[role="alert"]')).toBe(PRICE_ALERT_MESSAGES.en.invalid);
  }
  expect(fetcher).toHaveBeenCalledTimes(1);
  refuseSave = true;
  await view.type('input[type="number"]', '10');
  await clickText('Add alert');
  expect(view.text('[role="alert"]')).toBe(PRICE_ALERT_MESSAGES.en.failed);
  expect(settings.alerts).toEqual([]);
  expect(view.query('[data-price-alert]')).toBeNull();
  refuseSave = false;
  await clickText('Add alert');
  expect(settings.alerts).toHaveLength(1);
});

test('push must be enabled before price alerts can be managed', async () => {
  subscribed = false;
  view = await mount(<NotificationsPage />);
  expect(view.container.textContent).toContain(PRICE_ALERT_MESSAGES.en.enablePush);
  expect(view.all('button').some((item) => item.textContent === 'Load alerts')).toBe(false);
  expect(fetcher).not.toHaveBeenCalled();
});

test.each(SUPPORTED_LOCALES)(
  'price-alert controls and push wording are complete in %s',
  async (language) => {
    locale = language;
    const words = PRICE_ALERT_MESSAGES[language];
    expect(Object.keys(words).sort()).toEqual(Object.keys(PRICE_ALERT_MESSAGES.en).sort());
    for (const text of Object.values(words)) expect(text.trim().length).toBeGreaterThan(0);
    for (const key of ['noticeAbove', 'noticeBelow'] as const) {
      for (const placeholder of ['{symbol}', '{threshold}', '{price}'])
        expect(words[key]).toContain(placeholder);
    }
    if (language !== 'en') {
      for (const key of Object.keys(words) as (keyof typeof words)[])
        expect(words[key]).not.toBe(PRICE_ALERT_MESSAGES.en[key]);
    }
    view = await mount(<NotificationsPage />);
    expect(view.container.textContent).toContain(words.title);
    await clickText(words.load);
    expect(view.container.textContent).toContain(words.token);
    expect(view.container.textContent).toContain(words.threshold);
    expect(view.container.textContent).toContain(words.add);
  }
);

test('leaving the account while signing cancels the alert request', async () => {
  let release!: (signature: string) => void;
  let message = '';
  const signMessage = (text: string) => {
    message = text;
    return new Promise<string>((resolve) => {
      release = resolve;
    });
  };
  view = await mount(
    <PriceAlertsEditor wallet={{ address: owner.address, signMessage }} tokens={tokens} />
  );
  await clickText('Load alerts');
  expect(message).toContain('paxport:price-alerts:read');
  await view.unmount();
  view = undefined;
  release(await owner.signMessage(message));
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(fetcher).not.toHaveBeenCalled();
});

test('alert preferences reject malformed, duplicate and excessive thresholds', () => {
  const alert = {
    id: 'one',
    token: 'native',
    symbol: 'PAX',
    threshold: 10,
    direction: 'above',
    enabled: true,
  };
  expect(parsePriceAlerts([alert])).toEqual([alert]);
  for (const change of [
    { threshold: NaN },
    { threshold: Infinity },
    { threshold: 0 },
    { threshold: '10' },
    { direction: 'around' },
    { enabled: 'yes' },
    { token: 'https://example.test/price' },
    { symbol: '<script>' },
    { lastNotifiedAt: 0 },
  ]) {
    expect(() => parsePriceAlerts([{ ...alert, ...change }])).toThrow();
  }
  expect(() => parsePriceAlerts([alert, alert])).toThrow();
  expect(() =>
    parsePriceAlerts(Array.from({ length: 33 }, (_, index) => ({ ...alert, id: String(index) })))
  ).toThrow();
});
