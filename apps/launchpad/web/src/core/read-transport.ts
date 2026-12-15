import { HttpRequestError, TimeoutError, http, type Transport } from 'viem';

const reads = new Set(['eth_call', 'eth_getStorageAt', 'eth_blockNumber']);
// Normal eth_call responses take 300-400 ms. Leave headroom so only slow
// reads race the network's sole archive node, even with browser overhead.
const readHedgeDelayMs = 700;

export function transportFailure(error: unknown) {
  for (let cause = error; cause instanceof Error; cause = cause.cause) {
    if (cause instanceof TimeoutError || cause instanceof HttpRequestError) return true;
  }
  return false;
}

// Race complete RPC responses, including the body. A revert is an answer.
// Only scoped reads may be duplicated. Leave the wallet transport alone.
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
        const controller = new AbortController();
        const cancel = () => controller.abort(parent.reason);
        parent.addEventListener('abort', cancel, { once: true });
        const request = (send: typeof first) => send(args, {
          ...config, signal: controller.signal, retryCount: 0, dedupe: false,
        });
        let timer: ReturnType<typeof setTimeout> | undefined;
        try {
          if (!second) return await request(first);
          return await new Promise<unknown>((resolve, reject) => {
            let started = false;
            let failures = 0;
            const failed = (error: unknown) => {
              if (parent.aborted || !transportFailure(error) || ++failures === 2) reject(error);
              else startSecond();
            };
            const startSecond = () => {
              if (started || controller.signal.aborted) return;
              started = true;
              void request(second).then(resolve, failed);
            };
            timer = setTimeout(startSecond, readHedgeDelayMs);
            void request(first).then(resolve, failed);
          });
        } finally {
          clearTimeout(timer);
          parent.removeEventListener('abort', cancel);
          controller.abort();
        }
      }) as typeof original.request,
    };
  };
}
