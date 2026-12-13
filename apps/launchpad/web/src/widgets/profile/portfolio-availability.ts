import { useSyncExternalStore } from 'react';
import { useQueryClient, type QueryKey } from '@tanstack/react-query';
import { isNetworkClassError, retryTransientOnly } from '@/core/transient-retry';

// Display deadline only. The original read stays eligible to settle the query.
import { portfolioBudgetMs, type Settlement, bindAttempt } from './portfolio-budget';
export { portfolioBudgetMs };
export const recoveryIntervalMs = 5_000;
export const outageMessage = 'Portfolio service unavailable.';

function unavailable(error: unknown) {
  if (isNetworkClassError(error)) return true;
  const response = error as { status?: number; retryable?: boolean } | null;
  return response?.retryable !== false && [502, 503, 504].includes(response?.status ?? 0);
}

// Respect explicit server delays and non-retryable errors.
export const portfolioRetry = {
  retry: (count: number, error: Error) => retryTransientOnly.retry(count, error) || unavailable(error),
  retryDelay: (count: number, error: Error) => retryTransientOnly.retry(count, error)
    ? retryTransientOnly.retryDelay(count, error) : recoveryIntervalMs,
};

// Query objects are scoped to a client and released by cache GC. A new
// attempt replaces the subscription, so late answers cannot affect a refetch.
function createStore() {
  let current: Settlement | undefined;
  let unsubscribe: (() => void) | undefined;
  const listeners = new Set<() => void>();
  const notify = () => { for (const listener of listeners) listener(); };
  return {
    bind(read: Settlement) {
      unsubscribe?.();
      current = read;
      unsubscribe = read.subscribe(notify);
      read.detach();
      notify();
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    visible: () => current?.visible() ?? false,
  };
}

type Store = ReturnType<typeof createStore>;
const stores = new WeakMap<object, Store>();
const hidden = () => false;

export function usePortfolioOutage(key: QueryKey, enabled: boolean) {
  const client = useQueryClient();
  const query = client.getQueryCache().find({ queryKey: key })!;
  let store = stores.get(query);
  if (!store) {
    store = createStore();
    stores.set(query, store);
  }
  const outage = useSyncExternalStore(store.subscribe, enabled ? store.visible : hidden, hidden);
  // Once decoded, let the existing session, snapshot and permanent-error
  // panels explain these refusals more precisely than the transport notice.
  const failure = query.state.error as { status?: number; retryable?: boolean } | null;
  const explained = failure?.retryable === false || [401, 403, 404, 409, 412, 501].includes(failure?.status ?? 0);
  return { outage: outage && !explained, bind: store.bind };
}

// A stuck connection can outlive a service restart. Keep the original read
// eligible to win and allow at most one extra GET per shared query at a time.
export async function readWithRecovery<T>(signal: AbortSignal, read: (signal: AbortSignal) => Promise<T>, bind: (read: Settlement) => void): Promise<T> {
  const original = new AbortController();
  let active: Settlement | undefined;
  let probe: AbortController | undefined;
  let timer: ReturnType<typeof setInterval> | undefined;
  const stop = () => {
    clearInterval(timer);
    original.abort();
    probe?.abort();
  };
  signal.throwIfAborted();
  signal.addEventListener('abort', stop, { once: true });
  try {
    return await new Promise<T>((resolve, reject) => {
      timer = setInterval(() => {
        probe?.abort();
        const attempt = new AbortController();
        probe = attempt;
        if (!active?.visible()) return;
        bindAttempt(attempt.signal, read => {
          read.subscribe(() => {
            if (!attempt.signal.aborted && !read.visible()) bind(read);
          });
        });
        read(attempt.signal).then(resolve, error => {
          if (!attempt.signal.aborted && !unavailable(error)) reject(error);
        });
      }, recoveryIntervalMs);
      bindAttempt(original.signal, read => {
        active = read;
        bind(read);
      });
      read(original.signal).then(resolve, reject);
    });
  } finally {
    signal.removeEventListener('abort', stop);
    stop();
  }
}
