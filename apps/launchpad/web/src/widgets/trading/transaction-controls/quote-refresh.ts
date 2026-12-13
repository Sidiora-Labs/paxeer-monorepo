export const renewAfter = 12000;
export const maxAge = 15000;
export const priceUnavailable = "We couldn't read the price.";

// Abort the transport and release the caller even when a suspended connection
// ignores its signal. Keep the whole group of parallel reads inside one budget.
export async function boundedRead<T>(
  parent: AbortSignal | undefined,
  read: (signal: AbortSignal) => Promise<T>,
  timeout = 2000,
): Promise<T> {
  parent?.throwIfAborted();
  const controller = new AbortController();
  const cancel = () => controller.abort(parent?.reason);
  parent?.addEventListener('abort', cancel, { once: true });
  const timer = setTimeout(() => controller.abort(new Error('Price read timed out')), timeout);
  const { signal } = controller;
  const aborted = new Promise<never>((_, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  });
  try {
    return await Promise.race([read(signal), aborted]);
  } catch (error) {
    controller.abort();
    throw error;
  } finally {
    clearTimeout(timer);
    parent?.removeEventListener('abort', cancel);
  }
}

export function canReadPrice() {
  return (typeof document === 'undefined' || !document.hidden) &&
    (typeof navigator === 'undefined' || navigator.onLine !== false);
}

export function onPriceVisibility(change: () => void) {
  if (typeof window === 'undefined') return () => {};
  document.addEventListener('visibilitychange', change);
  window.addEventListener('offline', change);
  window.addEventListener('online', change);
  window.addEventListener('pageshow', change);
  window.addEventListener('focus', change);
  return () => {
    document.removeEventListener('visibilitychange', change);
    window.removeEventListener('offline', change);
    window.removeEventListener('online', change);
    window.removeEventListener('pageshow', change);
    window.removeEventListener('focus', change);
  };
}

// Three price timeouts plus backoff take 5250 ms. Keep the error visible
// during subsequent attempts, including a retry after the node comes back.
export function retryPriceRead<T>(
  read: (signal: AbortSignal) => Promise<T>,
  success: (value: T) => void,
  unavailable: (error: unknown) => void,
) {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout>;
  let failures = 0;
  const attempt = async () => {
    if (!canReadPrice() || controller.signal.aborted) return;
    try {
      const value = await boundedRead(controller.signal, read, 1500);
      if (!controller.signal.aborted) success(value);
    } catch (error) {
      if (controller.signal.aborted) return;
      failures++;
      if (failures === 3) unavailable(error);
      timer = setTimeout(attempt, failures === 1 ? 250 : failures === 2 ? 500 : 1500);
    }
  };
  void attempt();
  return () => {
    controller.abort();
    clearTimeout(timer);
  };
}
