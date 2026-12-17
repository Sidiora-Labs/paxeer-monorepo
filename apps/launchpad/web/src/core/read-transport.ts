import { HttpRequestError, TimeoutError, http, type Transport } from 'viem';

const reads = new Set(['eth_call', 'eth_getStorageAt', 'eth_blockNumber']);
export function transportFailure(error: unknown) {
  for (let cause = error; cause instanceof Error; cause = cause.cause) {
    if (cause instanceof TimeoutError || cause instanceof HttpRequestError) return true;
  }
  return false;
}

// Only fail over a scoped read on transport failure. A revert is an answer.
export function readTransport(normal: Transport, primary: string, secondary?: string): Transport {
  return options => {
    const original = normal(options);
    // A single node gets the group budget. A shorter HTTP timer can replay
    // a completed constructor while the browser is still handling its body.
    const timeout = secondary && secondary !== primary ? 3200 : 7000;
    const endpoint = (url: string) => http(url, { retryCount: 0, timeout })(options).request;
    const first = endpoint(primary);
    const second = secondary && secondary !== primary ? endpoint(secondary) : undefined;
    return {
      ...original,
      request: (async (...[args, config]: Parameters<typeof first>) => {
        const parent = config?.signal;
        if (!parent || !reads.has(args.method)) return original.request(args, config);
        parent.throwIfAborted();
        const request = async (send: typeof first) => {
          const result = await send(args, { ...config, retryCount: 0, dedupe: false });
          parent.throwIfAborted();
          return result;
        };
        try {
          return await request(first);
        } catch (error) {
          parent.throwIfAborted();
          if (!second || !transportFailure(error)) throw error;
          return request(second);
        }
      }) as typeof original.request,
    };
  };
}
