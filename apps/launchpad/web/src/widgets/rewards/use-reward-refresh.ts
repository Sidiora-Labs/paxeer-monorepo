import { useCallback, useEffect, useRef, type RefObject } from 'react';
import { useMarketTopics } from '@/core/realtime/use-data-stream';
import { marketTopics } from '@/core/realtime/data-stream';
import type { V2ContractTypes } from '@kindle/sdk';

type Trade = V2ContractTypes['Trade'];
type Read = (options: { cancelRefetch: false }) => Promise<{data?: {watermark?: {height: string} | null}}>;
const interval = 2000;

// A burst gets one leading read and at most one queued read. Keep the target
// height while the PnL checkpoint catches up, including across a hidden tab.
export function useRewardRefresh(pools: string[], height: string | undefined, signal: AbortSignal | undefined, read: Read, lastRead: RefObject<number>) {
  const wake = useRef<(height?: bigint, immediate?: boolean) => void>(() => {});
  const refresh = useCallback((height?: bigint, immediate?: boolean) => wake.current(height, immediate), []);
  useEffect(() => {
    if (!signal) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const session = signal;
    let target = 0n;
    let dirty = false;
    let busy = false;
    let active = true;
    let retries = 0;
    let urgent = false;
    function schedule() {
      if (!active || session.aborted || document.hidden || busy || timer || !dirty) return;
      const delay = urgent ? 0 : lastRead.current + interval - performance.now();
      if (delay > 0) timer = setTimeout(() => {
        timer = undefined;
        schedule();
      }, Math.ceil(delay));
      else void run();
    }
    async function run() {
      urgent = false;
      busy = true;
      dirty = false;
      lastRead.current = performance.now();
      try {
        const result = await read({cancelRefetch: false});
        const watermark = result?.data?.watermark;
        if (watermark && BigInt(watermark.height) >= target) target = 0n;
        if (target && retries++ < 2) dirty = true;
      } finally {
        busy = false;
        schedule();
      }
    }
    wake.current = (block = 0n, immediate = false) => {
      // A verified receipt should not wait behind trade coalescing.
      if (immediate) {
        urgent = true;
        clearTimeout(timer);
        timer = undefined;
      }
      if (block > target) target = block;
      retries = 0;
      dirty = true;
      schedule();
    };
    document.addEventListener('visibilitychange', schedule);
    return () => {
      active = false;
      wake.current = () => {};
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', schedule);
    };
  }, [signal, read, lastRead]);

  const topics = signal ? pools.map(marketTopics.trades) : [];
  function observe(payload: unknown) {
    const row = payload as Trade | null;
    if (row?.feeDisposition !== 'distributed_usdl' || !pools.includes(row.poolAddress.toLowerCase())) return;
    const block = BigInt(row.position.height);
    if (block > BigInt(height ?? '0')) refresh(block);
  }
  useMarketTopics(topics, {
    onEvent: event => observe(event.payload),
    onSnapshot: snapshot => snapshot.topics.forEach(entry => observe(entry.payload)),
  });
  return refresh;
}
