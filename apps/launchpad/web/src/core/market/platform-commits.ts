import { decodeV2Contract, type Operations } from '@kindle/sdk';
import { onMarketCommit } from './live-fill';
import { platformMetricsFromResponse, type PlatformMetricsV2 } from './platform-metrics';

// The trade and stats topics refer to the same committed block. One tab
// reads the public envelope and the storage event delivers it to the others.
export function followPlatformCommits(origin: string, operations: Operations, install: (data: PlatformMetricsV2) => void) {
  const key = 'incipio:platform:125:24h:' + origin;
  const controller = new AbortController();
  const { signal } = controller;
  let storage: Storage | undefined;
  try { storage = window.localStorage; } catch { /* Storage can be disabled. */ }

  function receive(event: StorageEvent) {
    if (event.key !== key || !event.newValue) return;
    try {
      const response = decodeV2Contract('PlatformResponse', JSON.parse(event.newValue).response);
      install(platformMetricsFromResponse(response));
    } catch { /* Keep the last verified envelope. */ }
  }
  window.addEventListener('storage', receive);

  let height = -1n;
  let block = '';
  let pending: ReturnType<typeof setTimeout> | undefined;
  const unsubscribe = onMarketCommit(position => {
    if (!position.blockHash || BigInt(position.height) < height || position.blockHash === block) return;
    height = BigInt(position.height);
    block = position.blockHash;
    if (pending) return;
    // Coalesce a burst and allow the independent legacy projection to
    // commit before the one read. No timer is armed on idle connections.
    pending = setTimeout(() => {
      pending = undefined;
      const target = block;
      async function refresh() {
        if (signal.aborted || block !== target) return;
        try {
          const previous = storage?.getItem(key);
          if (previous && JSON.parse(previous).block === target) return;
        } catch { /* An unusable cache must not prevent the read. */ }
        const response = await operations.call('IF_PLATFORM', { query: { window: '24h' } }, { signal });
        if (signal.aborted) return;
        install(platformMetricsFromResponse(response));
        storage?.setItem(key, JSON.stringify({ block: target, response }));
      }
      const work = navigator.locks && storage ? navigator.locks.request(key, { signal }, refresh) : refresh();
      // The next commit or normal query refresh can recover from an outage.
      void work.catch(() => {});
    }, 400);
  });
  return () => {
    unsubscribe();
    clearTimeout(pending);
    controller.abort();
    window.removeEventListener('storage', receive);
  };
}
