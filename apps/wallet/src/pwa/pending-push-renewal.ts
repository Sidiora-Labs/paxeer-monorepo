export interface PendingPushRenewal {
  readonly id: string;
  readonly subscription: {
    readonly endpoint: string;
    readonly keys: { readonly p256dh: string; readonly auth: string };
  };
}

export function parsePendingPushRenewal(value: unknown): PendingPushRenewal {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new TypeError('Invalid pending push renewal');
  }
  const pending = value as Record<string, unknown>;
  const subscription = pending.subscription as Record<string, unknown> | null;
  const keys = subscription?.keys as Record<string, unknown> | null;
  const bounded = (input: unknown, minimum: number, maximum: number): input is string =>
    typeof input === 'string' && input.length >= minimum && input.length <= maximum;
  if (
    !bounded(pending.id, 1, 128) ||
    !subscription ||
    Array.isArray(subscription) ||
    !bounded(subscription.endpoint, 12, 2048) ||
    !keys ||
    Array.isArray(keys) ||
    !bounded(keys.p256dh, 16, 256) ||
    !bounded(keys.auth, 8, 128)
  ) {
    throw new TypeError('Invalid pending push renewal');
  }
  const endpoint = new URL(subscription.endpoint);
  if (endpoint.protocol !== 'https:' || endpoint.username || endpoint.password) {
    throw new TypeError('Invalid pending push endpoint');
  }
  return {
    id: pending.id,
    subscription: {
      endpoint: subscription.endpoint,
      keys: { p256dh: keys.p256dh, auth: keys.auth },
    },
  };
}
