import { CHART_UDF_ROUTES } from '@/core/charts-udf';
import { chartFormatter } from '@/widgets/trading/chart-quote';
import type { DailyPreview } from '@/widgets/trading/chart-opening';

const day = 86400;

// Price history is a separate, bounded projection. The canonical candle
// envelopes and the stream can both be partial, even with a healthy tip.
export function dailyPreview(pool: string, body: unknown, from: number, to: number): DailyPreview | null {
  if (!body || typeof body !== 'object') return null;
  const row = body as Record<string, unknown>;
  const mark = row.watermark as Record<string, unknown> | null;
  const times = row.t;
  const closes = row.c;
  if (row.s !== 'ok' || row.mode !== 'price' || row.algorithmVersion !== 'qualified-mark-v3' ||
      (row.quality !== undefined && row.quality !== 'complete') || row.nextCursor != null ||
      !row.snapshotId || mark?.chainId !== '125' || mark.integrity !== 'healthy' ||
      !Array.isArray(times) || !times.length || !Array.isArray(closes)) return null;
  if (![row.o, row.h, row.l, closes, row.v].every(series =>
    Array.isArray(series) && series.length === times.length && series.every(Number.isFinite)
  )) return null;
  if (times.some((time, i) => !Number.isSafeInteger(time) || time % day !== 0 ||
      time < from || time >= to || (i > 0 && time <= times[i - 1])) ||
      closes.some(close => close <= 0)) return null;
  return { pool, closes, label: chartFormatter('price', () => null).format(closes[closes.length - 1]) };
}

export async function readDailyPreview(pool: string, createdAt: string | null) {
  const origin = process.env.WEB_CHARTS_UPSTREAM;
  if (!origin) return null;
  const to = Math.floor(Date.now() / 1000);
  const created = createdAt ? Math.floor(Date.parse(createdAt) / 1000 / day) * day : 0;
  const from = Math.max(created, Math.floor(to / day) * day - 365 * day);
  try {
    const url = new URL(CHART_UDF_ROUTES.history, origin);
    url.search = new URLSearchParams({ symbol: pool, resolution: '1D', from: String(from), to: String(to) }).toString();
    const res = await fetch(url, {
      headers: { Accept: 'application/json', 'X-Schema-Version': '2' },
      cache: 'no-store', signal: AbortSignal.timeout(2000),
    });
    const schema = res.headers.get('X-Schema-Version');
    if (res.ok && (!schema || schema === '2')) return dailyPreview(pool, await res.json(), from, to);
  } catch {
    // An unavailable preview must never block the interactive feed.
  }
  return null;
}
