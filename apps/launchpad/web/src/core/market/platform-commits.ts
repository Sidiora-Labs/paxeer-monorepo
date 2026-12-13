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
  let statsArrived = false;
  let fallback: ReturnType<typeof setTimeout> | undefined;
  function read(target: string, targetHeight: bigint, retry: boolean) {
    const startedBeforeStats = !statsArrived;
    async function refresh() {
      if (signal.aborted || block !== target) return;
      try {
        const previous = storage?.getItem(key);
        if (previous && JSON.parse(previous).block === target) return;
      } catch { /* An unusable cache must not prevent the read. */ }
      const response = await operations.call('IF_PLATFORM', { query: { window: '24h' } }, { signal });
      if (signal.aborted || block !== target) return;
      // Legacy aggregation and the public stream commit independently. Never
      // mark a block as served by an older aggregate, even across tabs.
      if (response.watermark && BigInt(response.watermark.height) < targetHeight) {
        if (retry) {
          // Stats can arrive while the first trade-triggered read is in flight.
          if (startedBeforeStats && statsArrived) read(target, targetHeight, false);
          else fallback = setTimeout(() => {
            fallback = undefined;
            read(target, targetHeight, false);
          }, 400);
        }
        return;
      }
      install(platformMetricsFromResponse(response));
      storage?.setItem(key, JSON.stringify({ block: target, response }));
    }
    const work = navigator.locks && storage ? navigator.locks.request(key, { signal }, refresh) : refresh();
    void work.catch(() => {});
  }
  const unsubscribe = onMarketCommit((position, source) => {
    if (!position.blockHash || BigInt(position.height) < height) return;
    if (position.blockHash === block) {
      if (source !== 'stats' || statsArrived) return;
      statsArrived = true;
      if (fallback !== undefined) {
        clearTimeout(fallback);
        fallback = undefined;
        read(block, height, false);
      }
      return;
    }
    statsArrived = source === 'stats';
    height = BigInt(position.height);
    block = position.blockHash;
    clearTimeout(fallback);
    fallback = undefined;
    read(block, height, true);
  });
  return () => {
    unsubscribe();
    clearTimeout(fallback);
    controller.abort();
    window.removeEventListener('storage', receive);
  };
}
