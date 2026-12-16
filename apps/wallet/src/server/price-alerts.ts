import { createHash } from 'node:crypto';
import { verifyMessage } from 'ethers';
import { NextRequest } from 'next/server';
import { serializeRoute } from '@/domains/shell';
import { proxyMarketGet } from '@/app/api/market/upstream';
import { getCrossverseSymbol } from '@/lib/market/crossverse';
import { TOKENS } from '@/lib/constants';
import { PRICE_ALERT_MESSAGES } from '@/lib/locale/additional-messages';
import {
  parsePriceAlertSettings,
  priceAlertMessage,
  type PriceAlert,
  type PriceAlertRequest,
  type PriceAlertSettings,
} from '@/pwa/notification-preferences';
import { HttpBoundaryError } from './http';
import {
  createPushStore,
  type PushStore,
  type StoredSubscription,
  type StoredPriceAlerts,
} from './push-store';
import { sendToSubscription, type DeliveryOutcome, type PushPayload } from './push-service';

export const PRICE_ALERT_COOLDOWN_MS = 15 * 60 * 1_000;
const MAX_PRICE_AGE_MS = 5 * 60 * 1_000;

function subscriptionId(subscription: StoredSubscription): string {
  return createHash('sha256')
    .update(
      JSON.stringify([
        subscription.endpoint,
        subscription.walletAddress,
        subscription.createdAt,
        subscription.keys.p256dh,
        subscription.keys.auth,
      ])
    )
    .digest('hex');
}

function record(input: unknown): Record<string, unknown> {
  if (!input || typeof input !== 'object' || Array.isArray(input))
    throw new TypeError('Price alerts are invalid');
  return input as Record<string, unknown>;
}

export async function readMarketPrice(token: string): Promise<number | null> {
  const market =
    token === 'native' || token === TOKENS.WPAX9.address?.toLowerCase()
      ? 'pax'
      : token === TOKENS.SID.address!.toLowerCase()
        ? 'sid'
        : getCrossverseSymbol(token);
  if (!market) return null;
  const request = new NextRequest(
    `http://localhost/wallet/api/market/${market}/price?symbol=${market.toUpperCase()}`
  );
  const response = await proxyMarketGet(request, {
    path: [market, 'price'],
    maxSegments: 2,
    kind: 'price',
  });
  if (!response.ok) return null;
  const data = (await response.json()) as { price: number; timestamp: string; symbol: string };
  const age = Date.now() - Date.parse(data.timestamp);
  return Number.isFinite(data.price) &&
    data.price >= 0 &&
    age >= -60_000 &&
    age <= MAX_PRICE_AGE_MS &&
    data.symbol === market.toUpperCase()
    ? data.price
    : null;
}

export interface PriceAlertDependencies {
  subscriptions: Pick<PushStore, 'getSubscription' | 'getAllSubscriptions' | 'updatePriceAlerts'>;
  readPrice(token: string): Promise<number | null>;
  send(subscription: StoredSubscription, payload: PushPayload): Promise<DeliveryOutcome>;
  now(): number;
}

export function createPriceAlertService(
  dataDirectory: string,
  overrides: Partial<PriceAlertDependencies> = {}
) {
  const dependencies: PriceAlertDependencies = {
    subscriptions: createPushStore(dataDirectory),
    readPrice: readMarketPrice,
    send: sendToSubscription,
    now: Date.now,
    ...overrides,
  };

  async function ownedSubscription(request: PriceAlertRequest & { signature: string }) {
    const now = Math.floor(dependencies.now() / 1_000);
    let signer: string | undefined;
    if (
      Number.isSafeInteger(request.issuedAt) &&
      request.issuedAt >= now - 300 &&
      request.issuedAt <= now + 60
    ) {
      try {
        signer = verifyMessage(priceAlertMessage(request), request.signature);
      } catch {
        /* Invalid proof. */
      }
    }
    if (signer?.toLowerCase() !== request.walletAddress.toLowerCase())
      throw new HttpBoundaryError(
        401,
        'SUBSCRIPTION_UNPROVEN',
        'Push subscription ownership could not be verified'
      );
    const subscription = await dependencies.subscriptions.getSubscription(request.endpoint);
    if (!subscription || subscription.walletAddress !== signer.toLowerCase())
      throw new HttpBoundaryError(404, 'SUBSCRIPTION_NOT_FOUND', 'Push subscription was not found');
    return subscription;
  }

  async function manage(input: unknown): Promise<PriceAlertSettings> {
    let request: PriceAlertRequest & { signature: string };
    try {
      const value = record(input);
      if (
        (value.action !== 'read' && value.action !== 'save') ||
        typeof value.endpoint !== 'string' ||
        value.endpoint.length > 2048 ||
        typeof value.walletAddress !== 'string' ||
        !/^0x[0-9a-fA-F]{40}$/.test(value.walletAddress) ||
        typeof value.issuedAt !== 'number' ||
        typeof value.signature !== 'string'
      )
        throw new TypeError('Price alert request is invalid');
      request = {
        action: value.action,
        endpoint: value.endpoint,
        walletAddress: value.walletAddress,
        issuedAt: value.issuedAt,
        signature: value.signature,
        ...(value.action === 'save' ? { settings: parsePriceAlertSettings(value.settings) } : {}),
      };
    } catch {
      throw new HttpBoundaryError(400, 'PRICE_ALERTS_INVALID', 'Price alerts are invalid');
    }
    const subscription = await ownedSubscription(request);
    const id = subscriptionId(subscription);
    if (request.action === 'read') {
      const current = subscription.priceAlerts;
      return current ? parsePriceAlertSettings(current) : { revision: 0, locale: 'en', alerts: [] };
    }
    const settings = request.settings!;
    const updated = await dependencies.subscriptions.updatePriceAlerts(request.endpoint, (current) => {
      if (subscriptionId(current) !== id)
        throw new HttpBoundaryError(409, 'SUBSCRIPTION_CHANGED', 'Reload the push subscription');
      const existing = current.priceAlerts;
      if (settings.revision !== (existing?.revision ?? 0))
        throw new HttpBoundaryError(
          409,
          'PRICE_ALERTS_CHANGED',
          'Reload price alerts before saving'
        );
      const observations: StoredPriceAlerts['observations'] = {};
      for (const alert of settings.alerts) {
        const previous = existing?.alerts.find((item) => item.id === alert.id);
        const state = existing?.observations[alert.id];
        if (previous && state) {
          observations[alert.id] = {
            lastNotifiedAt: state.lastNotifiedAt,
            ...(JSON.stringify(previous) === JSON.stringify(alert) ? { price: state.price } : {}),
          };
        }
      }
      return {
        ...settings,
        revision: settings.revision + 1,
        observations,
      };
    });
    if (!updated)
      throw new HttpBoundaryError(404, 'SUBSCRIPTION_NOT_FOUND', 'Push subscription was not found');
    return parsePriceAlertSettings(updated.priceAlerts);
  }

  async function evaluate() {
    const snapshot = await dependencies.subscriptions.getAllSubscriptions();
    const prices = new Map<string, number | null>();
    for (const item of snapshot) {
      for (const alert of item.priceAlerts?.alerts ?? []) {
        if (alert.enabled && !prices.has(alert.token)) {
          try {
            prices.set(alert.token, await dependencies.readPrice(alert.token));
          } catch {
            prices.set(alert.token, null);
          }
        }
      }
    }
    const pending: {
      subscription: StoredSubscription;
      record: StoredPriceAlerts;
      alert: PriceAlert;
      price: number;
    }[] = [];
    const now = dependencies.now();
    for (const sampled of snapshot) {
      if (!sampled.priceAlerts?.alerts.some((alert) => alert.enabled)) continue;
      await dependencies.subscriptions.updatePriceAlerts(sampled.endpoint, (subscription) => {
        const item = subscription.priceAlerts;
        if (
          !item ||
          subscriptionId(sampled) !== subscriptionId(subscription) ||
          sampled.priceAlerts?.revision !== item.revision
        )
          return item;
        for (const alert of item.alerts) {
          const price = prices.get(alert.token);
          if (!alert.enabled || price == null || !Number.isFinite(price) || price < 0) continue;
          const previous = item.observations[alert.id] ?? {};
          const crossed =
            previous.price !== undefined &&
            (alert.direction === 'above'
              ? previous.price <= alert.threshold && price > alert.threshold
              : previous.price >= alert.threshold && price < alert.threshold);
          const ready =
            previous.lastNotifiedAt === undefined ||
            now - previous.lastNotifiedAt >= PRICE_ALERT_COOLDOWN_MS;
          item.observations[alert.id] = { ...previous, price };
          if (crossed && ready) {
            // Reserve before delivery: an uncertain push must not be sent twice after a restart.
            item.observations[alert.id].lastNotifiedAt = now;
            pending.push({ subscription, record: item, alert, price });
          }
        }
        return item;
      });
    }
    const result = { sent: 0, failed: 0, skipped: 0 };
    for (const delivery of pending) {
      const subscription = await dependencies.subscriptions.getSubscription(
        delivery.subscription.endpoint
      );
      const current = subscription?.priceAlerts;
      if (
        !subscription ||
        subscriptionId(subscription) !== subscriptionId(delivery.subscription) ||
        current?.revision !== delivery.record.revision ||
        !current.alerts.some((alert) => alert.id === delivery.alert.id && alert.enabled)
      ) {
        result.skipped++;
        continue;
      }
      const words = PRICE_ALERT_MESSAGES[current.locale];
      const body = (delivery.alert.direction === 'above' ? words.noticeAbove : words.noticeBelow)
        .replace('{symbol}', delivery.alert.symbol)
        .replace('{threshold}', String(delivery.alert.threshold))
        .replace('{price}', String(delivery.price));
      try {
        const outcome = await dependencies.send(subscription, {
          category: 'price_alert',
          title: words.title,
          body,
          tag: `price-alert:${delivery.alert.id}`,
          url: serializeRoute({
            name: 'token-detail',
            token: delivery.alert.token === 'native' ? 'pax' : delivery.alert.token,
          }),
        });
        if (outcome.success) result.sent++;
        else result.failed++;
      } catch {
        result.failed++;
      }
    }
    return result;
  }

  return { manage, evaluate };
}

export const priceAlertService = createPriceAlertService(
  process.env.PUSH_DATA_DIR ?? '/data/paxport/push'
);
