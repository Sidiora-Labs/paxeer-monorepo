import { useEffect, useState } from 'react';
import { canReadPrice, onPriceVisibility, retryPriceRead } from './transaction-controls/quote-refresh';

// Pool identity, market chain and allowance are independent prerequisites.
// Once resolved, keep each until its own inputs change.
export function usePriceInput<T>(read: ((signal: AbortSignal) => Promise<T>) | undefined, version = 0) {
  const [result, setResult] = useState<{ read: typeof read; version: number; value?: T; failed?: boolean }>();
  const [revision, retry] = useState(0);
  useEffect(() => {
    if (!read) return;
    let done = false;
    let stop: (() => void) | undefined;
    const start = () => {
      if (done) return;
      if (!canReadPrice()) {
        stop?.();
        stop = undefined;
        return;
      }
      if (stop) return;
      stop = retryPriceRead(read, value => {
        done = true;
        setResult({ read, version, value });
      }, () => setResult({ read, version, failed: true }));
    };
    const unsubscribe = onPriceVisibility(start);
    start();
    return () => {
      unsubscribe();
      stop?.();
    };
  }, [read, revision, version]);
  const current = result?.version === version && result.read === read ? result : undefined;
  return { value: current?.value ?? null, failed: current?.failed, retry: () => retry(v => v + 1) };
}
