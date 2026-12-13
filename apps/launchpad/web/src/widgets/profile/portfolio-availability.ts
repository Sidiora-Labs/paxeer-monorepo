import { useEffect, useState } from 'react';
import type { UseQueryResult } from '@tanstack/react-query';
import { isNetworkClassError, retryTransientOnly } from '@/core/transient-retry';

// Reserve time for navigation, hydration and the independent chain reads.
export const portfolioBudgetMs = 2_000;
export const recoveryIntervalMs = 5_000;
export const outageMessage = 'Portfolio service unavailable.';

function unavailable(error: unknown) {
  if (isNetworkClassError(error)) return true;
  const response = error as { status?: number; retryable?: boolean } | null;
  return response?.retryable !== false && [502, 503, 504].includes(response?.status ?? 0);
}

// Keep the query in flight through transient failures. A retry never resets
// the display deadline. Respect explicit server delays and non-retryable errors.
export const portfolioRetry = {
  retry: (count: number, error: Error) => retryTransientOnly.retry(count, error) || unavailable(error),
  retryDelay: (count: number, error: Error) => retryTransientOnly.retry(count, error)
    ? retryTransientOnly.retryDelay(count, error) : recoveryIntervalMs,
};

export function usePortfolioOutage(key: string, query: Pick<UseQueryResult, 'fetchStatus' | 'failureReason'>, enabled: boolean) {
  const [expired, setExpired] = useState<string>();
  const waiting = enabled && query.fetchStatus !== 'idle';
  useEffect(() => {
    if (!waiting) return;
    const timer = setTimeout(() => setExpired(key), portfolioBudgetMs);
    return () => { clearTimeout(timer); setExpired(undefined); };
  }, [waiting, key]);
  return waiting && (expired === key || unavailable(query.failureReason));
}

// A stuck connection can outlive a service restart. Keep the original read
// eligible to win and allow at most one extra GET per shared query at a time.
export async function readWithRecovery<T>(signal: AbortSignal, read: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const original = new AbortController();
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
        read(attempt.signal).then(resolve, error => {
          if (!attempt.signal.aborted && !unavailable(error)) reject(error);
        });
      }, recoveryIntervalMs);
      read(original.signal).then(resolve, reject);
    });
  } finally {
    signal.removeEventListener('abort', stop);
    stop();
  }
}
