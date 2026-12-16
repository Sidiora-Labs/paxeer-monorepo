import type { WalletStore } from './store.js';

export interface PinAttempts {
  readonly failures: number;
  readonly lastFailure: number;
}

export type PinAttemptResult<T> =
  | { readonly status: 'opened'; readonly value: T }
  | { readonly status: 'refused' }
  | { readonly status: 'waiting'; readonly remainingSeconds: number };

export function isValidPin(pin: string): boolean {
  if (pin.length < 6 || pin.length > 12 || /[^0-9]/.test(pin) || /^(.)\1+$/.test(pin))
    return false;
  const digits = [...pin].map(Number);
  return ![1, -1].some((step) =>
    digits.slice(1).every((digit, index) => digit - digits[index]! === step)
  );
}

export function pinWaitSeconds(failures: number): number {
  if (failures < 5) return 0;
  return [30, 60, 300, 900][failures - 5] ?? 3600;
}

export async function readPinAttempts(store: WalletStore, clock: () => number) {
  const state = (await store.get<PinAttempts>('pin-attempts')) ?? {
    failures: 0,
    lastFailure: 0,
  };
  const now = clock();
  if (
    !Number.isFinite(now) ||
    now < 0 ||
    !Number.isSafeInteger(state.failures) ||
    state.failures < 0 ||
    !Number.isFinite(state.lastFailure) ||
    state.lastFailure < 0
  )
    throw new Error('ATTEMPTS_INVALID');
  const waitSeconds = Math.max(
    0,
    Math.ceil(pinWaitSeconds(state.failures) - Math.max(0, now - state.lastFailure) / 1000)
  );
  return {
    ...state,
    now,
    waitSeconds,
    remaining: waitSeconds > 0 ? 0 : Math.max(1, 5 - state.failures),
  };
}

export function resetPinAttempts(store: WalletStore): Promise<void> {
  return store.put<PinAttempts>('pin-attempts', {
    failures: 0,
    lastFailure: 0,
  });
}

const attempts = new WeakMap<WalletStore, Promise<unknown>>();

export function attemptPin<T>(
  store: WalletStore,
  clock: () => number,
  derive: () => Promise<T>
): Promise<PinAttemptResult<T>> {
  const previous = attempts.get(store) ?? Promise.resolve();
  const operation = previous
    .catch(() => {})
    .then(async (): Promise<PinAttemptResult<T>> => {
      const state = await readPinAttempts(store, clock);
      const { now, waitSeconds } = state;
      if (waitSeconds > 0) return { status: 'waiting', remainingSeconds: waitSeconds };
      if (state.failures === Number.MAX_SAFE_INTEGER) throw new Error('ATTEMPTS_INVALID');
      await store.put<PinAttempts>('pin-attempts', {
        failures: state.failures + 1,
        lastFailure: Math.max(now, state.lastFailure),
      });
      let value: T;
      try {
        value = await derive();
      } catch {
        return { status: 'refused' };
      }
      await resetPinAttempts(store);
      return { status: 'opened', value };
    });
  attempts.set(store, operation);
  void operation
    .finally(() => {
      if (attempts.get(store) === operation) attempts.delete(store);
    })
    .catch(() => {});
  return operation;
}
