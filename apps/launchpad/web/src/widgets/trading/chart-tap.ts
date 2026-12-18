import { dataApiUrl } from '@/core/sdk-config';

// Keep the shell independent of the chart library and the candle decoder.
export const CANDLE_PAGE_LIMIT = 18;
const seconds = 300;
const lifetime = 15_000;

function request(pool: string) {
  const now = Math.floor(Date.now() / 1000);
  // The endpoint pages oldest first. Ask for a single page that includes
  // the current bucket even when every five-minute interval is occupied.
  const end = (Math.floor(now / seconds) + 1) * seconds;
  const start = end - seconds * CANDLE_PAGE_LIMIT;
  const from = new Date(start * 1000).toISOString();
  const to = new Date(end * 1000).toISOString();
  const query = new URLSearchParams({ interval: '5m', from, to, limit: String(CANDLE_PAGE_LIMIT) });
  const url = new URL(dataApiUrl('/v2/pools/' + pool + '/candles?' + query));
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), lifetime);
  const body: Promise<unknown> = fetch(url, {
    headers: { Accept: 'application/json', 'X-Schema-Version': '2' },
    signal: controller.signal,
  }).then(response => {
    const schema = response.headers.get('X-Schema-Version');
    if (response.ok && (!schema || schema === '2')) return response.json();
  }).catch(() => undefined).finally(() => clearTimeout(timer));
  return { pool, from, to, start, end, body, controller, url, now };
}

export type ChartTap = ReturnType<typeof request>;
let pending: ChartTap | undefined;

export function startCoinTap(path: string) {
  const pool = /^\/coin\/(0x[\da-f]{40})\/?$/i.exec(path)?.[1].toLowerCase();
  if (!pool) return;
  pending?.controller.abort();
  pending = request(pool);
}

export function claimCoinTap(pool: string) {
  if (!pending || pending.pool !== pool.toLowerCase()) return;
  const tap = pending;
  pending = undefined;
  if (Date.now() - tap.now * 1000 < lifetime) return tap;
}
