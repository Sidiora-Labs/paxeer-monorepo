import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import { Wallet } from 'ethers';
import { NextRequest } from 'next/server';
import { afterAll, afterEach, expect, test, vi } from 'vitest';
import { parseRouteUrl } from '@/domains/shell';
import { isWalletNotificationPath } from '@/pwa/caching';
import {
  priceAlertMessage,
  type PriceAlert,
  type PriceAlertRequest,
  type PriceAlertSettings,
} from '@/pwa/notification-preferences';
import { browserPushKeys } from './test/browser-push-keys';
import type { StoredSubscription } from './push-store';
import type { PushPayload } from './push-service';

// Persistence scenarios sync subscription state and backups across repeated evaluations.
vi.setConfig({ testTimeout: 30_000 });

const webPush = vi.hoisted(() => ({
  sendNotification: vi.fn(async (..._args: unknown[]) => ({})),
}));
vi.mock('web-push', () => ({ default: webPush }));

const wallet = Wallet.createRandom();
const baseAlert: PriceAlert = {
  id: 'price-1',
  token: 'native',
  symbol: 'PAX',
  direction: 'above',
  threshold: 10,
  enabled: true,
};
const success = { success: true, removed: false, retryable: false, uncertain: false };

const cache = path.join(process.cwd(), 'node_modules', '.cache');
await mkdir(cache, { recursive: true });
const directory = await mkdtemp(path.join(cache, 'price-alerts-'));
vi.stubEnv('PUSH_DATA_DIR', path.join(directory, 'route'));
vi.stubEnv('PUSH_ADMIN_KEY', 'price-alert-test-access-key-32-characters');
vi.stubEnv('NEXT_PUBLIC_VAPID_PUBLIC_KEY', 'price-alert-public-test-key');
vi.stubEnv('VAPID_PRIVATE_KEY', 'price-alert-private-test-key');
vi.stubEnv('MARKET_DATA_UPSTREAM_BASE', 'https://market.example');
vi.stubEnv('MARKET_DATA_UPSTREAM_KEY', 'market-test-key');

afterEach(() => {
  vi.unstubAllGlobals();
  webPush.sendNotification.mockClear();
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await rm(directory, { recursive: true, force: true });
});

// Load the server after configuring its store, before timed hooks or tests can start.
const { createPriceAlertService: createService, readMarketPrice } = await import('./price-alerts');
const { createPushStore: createStore, pushStore: defaultStore } = await import('./push-store');
const routes = await import('../app/api/push/alerts/route');

async function signed(
  endpoint: string,
  settings?: PriceAlertSettings,
  issuedAt = Math.floor(Date.now() / 1000)
) {
  const input: PriceAlertRequest = {
    endpoint,
    walletAddress: wallet.address,
    issuedAt,
    action: settings ? 'save' : 'read',
    ...(settings ? { settings } : {}),
  };
  return { ...input, signature: await wallet.signMessage(priceAlertMessage(input)) };
}

async function fixture(alerts: PriceAlert[] = [baseAlert]) {
  const root = await mkdtemp(path.join(directory, 'case-'));
  const store = createStore(root);
  const endpoint = 'https://fcm.googleapis.com/fcm/send/price-alert';
  await store.upsertSubscription({
    endpoint,
    keys: browserPushKeys(),
    walletAddress: wallet.address,
    createdAt: Date.now(),
    lastActiveAt: Date.now(),
  });
  let now = Date.now();
  const readPrice = vi.fn<(_: string) => Promise<number | null>>(async () => 9);
  const send = vi.fn(async (_subscription: StoredSubscription, _payload: PushPayload) => success);
  const options = { subscriptions: store, readPrice, send, now: () => now };
  let service = createService(root, options);
  let settings = await service.manage(
    await signed(endpoint, { revision: 0, locale: 'en', alerts })
  );
  return {
    root,
    store,
    endpoint,
    readPrice,
    send,
    now: () => now,
    evaluate: () => service.evaluate(),
    restart: () => {
      service = createService(root, options);
    },
    advance: (milliseconds: number) => {
      now += milliseconds;
    },
    async save(next: PriceAlert[]) {
      settings = await service.manage(
        await signed(endpoint, { ...settings, alerts: next }, Math.floor(now / 1000))
      );
      return settings;
    },
    service,
  };
}

test.each([
  { direction: 'above' as const, initial: 9, crossing: 11, word: 'rose above' },
  { direction: 'below' as const, initial: 11, crossing: 9, word: 'fell below' },
])(
  'sends one push for a crossing $direction and preserves its cool-down across restart',
  async ({ direction, initial, crossing, word }) => {
    const f = await fixture([{ ...baseAlert, direction }]);
    f.readPrice.mockResolvedValue(initial);
    expect(await f.evaluate()).toEqual({ sent: 0, failed: 0, skipped: 0 });
    f.readPrice.mockResolvedValue(10);
    await f.evaluate();
    expect(f.send).not.toHaveBeenCalled();
    f.readPrice.mockResolvedValue(crossing);
    expect((await f.evaluate()).sent).toBe(1);
    expect(f.send.mock.calls[0]).toEqual([
      expect.objectContaining({ endpoint: f.endpoint }),
      expect.objectContaining({
        category: 'price_alert',
        body: expect.stringContaining(word),
        tag: 'price-alert:price-1',
        url: '/wallet/?screen=token-detail&token=pax',
      }),
    ]);
    f.restart();
    await f.evaluate();
    f.readPrice.mockResolvedValue(initial);
    await f.evaluate();
    f.readPrice.mockResolvedValue(crossing);
    await f.evaluate();
    expect(f.send).toHaveBeenCalledTimes(1);
    f.advance(15 * 60 * 1000);
    await f.evaluate();
    expect(f.send).toHaveBeenCalledTimes(1);
    f.readPrice.mockResolvedValue(initial);
    await f.evaluate();
    f.readPrice.mockResolvedValue(crossing);
    expect((await f.evaluate()).sent).toBe(1);
    expect(f.send).toHaveBeenCalledTimes(2);
  }
);

test.each(['native', '0x1111111111111111111111111111111111111111'])(
  'price notice opens the token details for %s',
  async (token) => {
    const f = await fixture([{ ...baseAlert, token }]);
    await f.evaluate();
    f.readPrice.mockResolvedValue(11);
    expect((await f.evaluate()).sent).toBe(1);
    const url = f.send.mock.calls[0][1].url!;
    expect(isWalletNotificationPath(url)).toBe(true);
    expect(parseRouteUrl(url)).toEqual({
      ok: true,
      value: { name: 'token-detail', token: token === 'native' ? 'pax' : token },
    });
  }
);

test('a token without a price waits without inventing a baseline', async () => {
  const f = await fixture();
  for (const price of [null, NaN, -1, Infinity]) {
    f.readPrice.mockResolvedValue(price);
    await f.evaluate();
  }
  f.readPrice.mockResolvedValue(12);
  await f.evaluate();
  expect(f.send).not.toHaveBeenCalled();
  f.readPrice.mockResolvedValue(0);
  await f.evaluate();
  f.readPrice.mockResolvedValue(null);
  await f.evaluate();
  f.readPrice.mockResolvedValue(12);
  expect((await f.evaluate()).sent).toBe(1);
});

test('deleting an alert while its price loads prevents delivery and persists deletion', async () => {
  const f = await fixture();
  await f.evaluate();
  let resolve!: (price: number) => void;
  let started!: () => void;
  const loading = new Promise<void>((done) => {
    started = done;
  });
  f.readPrice.mockImplementation(async () => {
    started();
    return new Promise<number>((done) => {
      resolve = done;
    });
  });
  const evaluation = f.evaluate();
  await loading;
  await f.save([]);
  resolve(12);
  expect((await evaluation).sent).toBe(0);
  f.restart();
  await f.evaluate();
  expect(f.send).not.toHaveBeenCalled();
  const current = await f.service.manage(await signed(f.endpoint));
  expect(current.alerts).toEqual([]);
});

test('disabled alerts do not send and enabling establishes a fresh baseline', async () => {
  const f = await fixture();
  await f.evaluate();
  await f.save([{ ...baseAlert, enabled: false }]);
  f.readPrice.mockResolvedValue(11);
  await f.evaluate();
  await f.save([baseAlert]);
  await f.evaluate();
  expect(f.send).not.toHaveBeenCalled();
  f.readPrice.mockResolvedValue(9);
  await f.evaluate();
  f.readPrice.mockResolvedValue(11);
  expect((await f.evaluate()).sent).toBe(1);
});

test('overlapping evaluations reserve only one delivery', async () => {
  const f = await fixture();
  await f.evaluate();
  f.readPrice.mockResolvedValue(11);
  const results = await Promise.all([f.evaluate(), f.evaluate()]);
  expect(results.reduce((total, result) => total + result.sent, 0)).toBe(1);
  expect(f.send).toHaveBeenCalledTimes(1);
});

test('a removed subscription cannot receive an alert', async () => {
  const f = await fixture();
  await f.evaluate();
  await f.store.removeSubscription(f.endpoint);
  f.readPrice.mockResolvedValue(11);
  await f.evaluate();
  expect(f.send).not.toHaveBeenCalled();
});

test('settings and crossing state live with the subscription and survive a subscription refresh', async () => {
  const f = await fixture();
  await f.evaluate();
  f.readPrice.mockResolvedValue(11);
  await f.evaluate();
  const subscription = (await createStore(f.root).getSubscription(f.endpoint))!;
  expect(subscription.priceAlerts).toMatchObject({
    revision: 1,
    locale: 'en',
    alerts: [baseAlert],
    observations: { 'price-1': { price: 11, lastNotifiedAt: expect.any(Number) } },
  });
  await f.store.upsertSubscription({ ...subscription, priceAlerts: undefined });
  const reopened = createStore(f.root);
  expect((await reopened.getSubscription(f.endpoint))?.priceAlerts).toEqual(
    subscription.priceAlerts
  );
  const service = createService(f.root, { readPrice: f.readPrice, send: f.send });
  expect(await service.manage(await signed(f.endpoint))).toEqual({
    revision: 1,
    locale: 'en',
    alerts: [baseAlert],
  });
  f.readPrice.mockResolvedValue(9);
  await service.evaluate();
  f.readPrice.mockResolvedValue(11);
  await service.evaluate();
  expect(f.send).toHaveBeenCalledTimes(1);
});

test('removing and recreating a subscription does not restore its deleted alerts', async () => {
  const f = await fixture();
  const subscription = (await f.store.getSubscription(f.endpoint))!;
  await f.store.removeSubscription(f.endpoint);
  expect(await createStore(f.root).getAllSubscriptions()).toEqual([]);
  await f.store.upsertSubscription(subscription);
  f.restart();
  expect(await f.service.manage(await signed(f.endpoint))).toEqual({
    revision: 0,
    locale: 'en',
    alerts: [],
  });
  expect((await f.store.getSubscription(f.endpoint))?.priceAlerts).toBeUndefined();
  f.readPrice.mockResolvedValue(11);
  await f.evaluate();
  expect(f.readPrice).not.toHaveBeenCalled();
  expect(f.send).not.toHaveBeenCalled();
});

test.each(['p256dh', 'auth'] as const)(
  'rotating the subscription %s key discards its alerts before a pending price read delivers',
  async (key) => {
    const f = await fixture();
    await f.evaluate();
    let resolve!: (price: number) => void;
    let started!: () => void;
    const loading = new Promise<void>((done) => {
      started = done;
    });
    f.readPrice.mockImplementation(async () => {
      started();
      return new Promise<number>((done) => {
        resolve = done;
      });
    });
    const evaluation = f.evaluate();
    await loading;
    const subscription = (await f.store.getSubscription(f.endpoint))!;
    await f.store.upsertSubscription({
      ...subscription,
      keys: { ...subscription.keys, [key]: browserPushKeys()[key] },
    });
    resolve(11);
    expect((await evaluation).sent).toBe(0);
    expect(f.send).not.toHaveBeenCalled();
    expect(await f.service.manage(await signed(f.endpoint))).toMatchObject({
      revision: 0,
      alerts: [],
    });
  }
);

test('concurrent settings saves accept one revision and preserve the winning alert', async () => {
  const f = await fixture();
  const requests = await Promise.all([
    signed(f.endpoint, { revision: 1, locale: 'fr', alerts: [] }),
    signed(f.endpoint, { revision: 1, locale: 'es', alerts: [baseAlert] }),
  ]);
  const results = await Promise.allSettled(requests.map((request) => f.service.manage(request)));
  const saved = results.find((result) => result.status === 'fulfilled');
  const refused = results.find((result) => result.status === 'rejected');
  expect(saved?.status).toBe('fulfilled');
  expect(refused?.status === 'rejected' && refused.reason).toMatchObject({ status: 409 });
  expect(await f.service.manage(await signed(f.endpoint))).toEqual(
    saved?.status === 'fulfilled' && saved.value
  );
});

test('unsubscribing after ownership verification cannot recreate alerts during a save', async () => {
  const f = await fixture();
  const update = f.store.updatePriceAlerts;
  vi.spyOn(f.store, 'updatePriceAlerts').mockImplementationOnce(async (...args) => {
    await f.store.removeSubscription(f.endpoint);
    return update(...args);
  });
  await expect(f.save([])).rejects.toMatchObject({ status: 404 });
  expect(await createStore(f.root).getAllSubscriptions()).toEqual([]);
});

test('an uncertain delivery is not duplicated on the next evaluation', async () => {
  const f = await fixture();
  await f.evaluate();
  f.readPrice.mockResolvedValue(11);
  f.send.mockRejectedValueOnce(new Error('Delivery outcome unavailable'));
  expect((await f.evaluate()).failed).toBe(1);
  f.restart();
  await f.evaluate();
  expect(f.send).toHaveBeenCalledTimes(1);
});

test('saved settings require an owning signature bound to the content and revision', async () => {
  const f = await fixture();
  const input = await signed(f.endpoint, { revision: 1, locale: 'fr', alerts: [baseAlert] });
  await expect(
    f.service.manage({ ...input, settings: { ...input.settings, alerts: [] } })
  ).rejects.toMatchObject({ status: 401 });
  const result = await f.service.manage(input);
  expect(result).toMatchObject({ locale: 'fr', revision: 2, alerts: [baseAlert] });
  await expect(f.service.manage(input)).rejects.toMatchObject({ status: 409 });
  const stranger = Wallet.createRandom();
  await expect(
    f.service.manage({ ...input, signature: await stranger.signMessage(priceAlertMessage(input)) })
  ).rejects.toMatchObject({ status: 401 });
  await expect(
    f.service.manage(await signed(f.endpoint, undefined, Math.floor(f.now() / 1000) - 301))
  ).rejects.toMatchObject({ status: 401 });
});

function marketResponse(price: number, timestamp = new Date().toISOString()) {
  return new Response(
    JSON.stringify({ symbol: 'PAX', price, timestamp, open: price, high: price, low: price }),
    { headers: { 'Content-Type': 'application/json' } }
  );
}

test('the market proxy rejects missing, stale and invalid prices without symbol-based token substitution', async () => {
  const fetcher = vi.fn(async (_input: unknown) => marketResponse(12));
  vi.stubGlobal('fetch', fetcher);
  expect(await readMarketPrice('0x1111111111111111111111111111111111111111')).toBeNull();
  expect(fetcher).not.toHaveBeenCalled();
  expect(await readMarketPrice('native')).toBe(12);
  expect(String(fetcher.mock.calls[0]?.[0])).toContain('/pax/price?symbol=PAX');
  fetcher.mockImplementation(async () =>
    marketResponse(12, new Date(Date.now() - 6 * 60_000).toISOString())
  );
  expect(await readMarketPrice('native')).toBeNull();
  fetcher.mockImplementation(async () => marketResponse(-1));
  expect(await readMarketPrice('native')).toBeNull();
  fetcher.mockImplementation(async () => new Response('{}', { status: 503 }));
  expect(await readMarketPrice('native')).toBeNull();
});

test('signed settings reach durable storage and the protected route delivers a localized price push', async () => {
  const endpoint = 'https://fcm.googleapis.com/fcm/send/route-alert';
  await defaultStore.upsertSubscription({
    endpoint,
    keys: browserPushKeys(),
    walletAddress: wallet.address,
    createdAt: Date.now(),
    lastActiveAt: Date.now(),
  });
  const input = await signed(endpoint, { revision: 0, locale: 'es', alerts: [baseAlert] });
  const request = (body: unknown) =>
    new NextRequest('http://localhost/wallet/api/push/alerts/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  const saved = await routes.POST(request(input));
  expect(saved.status).toBe(200);
  expect(saved.headers.get('Cache-Control')).toBe('no-store');
  expect(await saved.json()).toMatchObject({
    ok: true,
    settings: { revision: 1, alerts: [baseAlert] },
  });
  expect((await defaultStore.getSubscription(endpoint))?.priceAlerts).toEqual({
    revision: 1,
    locale: 'es',
    alerts: [baseAlert],
    observations: {},
  });
  const fetcher = vi.fn(async () => marketResponse(9));
  vi.stubGlobal('fetch', fetcher);
  expect(
    (await routes.GET(new NextRequest('http://localhost/wallet/api/push/alerts/'))).status
  ).toBe(401);
  expect(fetcher).not.toHaveBeenCalled();
  const cron = () =>
    routes.GET(
      new NextRequest('http://localhost/wallet/api/push/alerts/', {
        headers: { 'x-push-admin-key': 'price-alert-test-access-key-32-characters' },
      })
    );
  expect((await cron()).status).toBe(200);
  fetcher.mockImplementation(async () => marketResponse(11));
  const delivered = await cron();
  expect(await delivered.json()).toMatchObject({ ok: true, result: { sent: 1 } });
  expect(webPush.sendNotification).toHaveBeenCalledTimes(1);
  const payload = JSON.parse(String(webPush.sendNotification.mock.calls[0]?.[1]));
  expect(payload).toMatchObject({
    category: 'price_alert',
    title: 'Alertas de precio',
    body: 'PAX superó 10 USD. Precio actual: 11 USD.',
  });
  const removed = await routes.POST(
    request(await signed(endpoint, { revision: 1, locale: 'es', alerts: [] }))
  );
  expect(removed.status).toBe(200);
  const loaded = await routes.POST(request(await signed(endpoint)));
  expect(await loaded.json()).toMatchObject({ settings: { revision: 2, alerts: [] } });
  expect((await defaultStore.getSubscription(endpoint))?.priceAlerts).toEqual({
    revision: 2,
    locale: 'es',
    alerts: [],
    observations: {},
  });
});
