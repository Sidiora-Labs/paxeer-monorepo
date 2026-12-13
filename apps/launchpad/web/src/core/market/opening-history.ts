import type { V2ContractTypes } from '@kindle/sdk';

type Page = V2ContractTypes['CandlesResponse'];

interface Opening {
  pool: string;
  interval: string;
  now: number;
  origin: string;
  controller: AbortController;
  page: Promise<Page | null>;
  expiry: ReturnType<typeof setTimeout>;
}

// The widget opens 300 slots. Cover clock skew and request one more
// bucket for the predecessor needed by the first displayed candle.
export function openingRange(now: number, seconds: number) {
  return { from: Math.max(0, now - seconds * 301), to: now + 120 };
}

let opening: Opening | undefined;

function discard() {
  if (!opening) return;
  clearTimeout(opening.expiry);
  opening.controller.abort();
  opening = undefined;
}

export function startHistory(pool: string, interval: string) {
  if (opening?.pool === pool && opening.interval === interval) return;
  discard();
  const controller = new AbortController();
  const now = Math.floor(Date.now() / 1000);
  const origin = location.origin;
  const page = import('@/widgets/trading/udf-datafeed').then(({ fetchCanonicalCandlePage, resolutionToSeconds }) => {
    controller.signal.throwIfAborted();
    const seconds = resolutionToSeconds(interval);
    const { from, to } = openingRange(now, seconds);
    return fetchCanonicalCandlePage(pool, interval, new Date(Math.max(0, from - seconds) * 1000).toISOString(),
      new Date(to * 1000).toISOString(), 50, undefined, controller.signal, origin);
  }).catch(() => null);
  opening = { pool, interval, origin, now, page, controller, expiry: setTimeout(discard, 2000) };
}

export function confirmHistory(pool: string) {
  if (opening?.pool !== pool) return;
  clearTimeout(opening.expiry);
  // Bound retention even if the destination fails to mount.
  opening.expiry = setTimeout(discard, 10000);
}

export function openingTime(pool: string, interval: string) {
  return opening?.pool === pool && opening.interval === interval ? opening.now : Math.floor(Date.now() / 1000);
}

/** Only the first matching accessible range can claim the validated page. */
export async function takeHistory(pool: string, interval: string, seconds: number, from: number,
  to: number, origin: string | undefined, signal: AbortSignal) {
  const slot = opening;
  if (!slot || slot.origin !== origin || slot.pool !== pool || slot.interval !== interval ||
      openingRange(slot.now, seconds).from !== from || openingRange(slot.now, seconds).to !== to) return null;
  clearTimeout(slot.expiry);
  opening = undefined;
  const cancel = () => slot.controller.abort();
  signal.addEventListener('abort', cancel, { once: true });
  try {
    return await slot.page;
  } finally {
    signal.removeEventListener('abort', cancel);
    signal.throwIfAborted();
  }
}
