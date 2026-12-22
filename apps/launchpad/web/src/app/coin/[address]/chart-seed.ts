import { cache } from 'react';
import type { PoolStats } from '@/core/market/pool-resolver';
import { chartFormatter } from '@/widgets/trading/chart-quote';
import type { ChartSeed } from '@/widgets/trading/chart-opening';
import {
  CHART_METADATA_DEADLINE_MS, CHART_RESOLUTIONS,
  CANDLE_PAGE_LIMIT, decodeChartPage, extendCandleProbe, needsEarlierCandles, openingPriceBars,
  previewPriceBars,
} from '@/widgets/trading/udf-datafeed';

async function read(origin: string | undefined, path: string, candle = false) {
  if (!origin) return;
  try {
    const headers = new Headers({ Accept: 'application/json' });
    if (candle) headers.set('X-Schema-Version', '2');
    const response = await fetch(new URL(path, origin), {
      headers, cache: 'no-store', signal: AbortSignal.timeout(CHART_METADATA_DEADLINE_MS),
    });
    const version = response.headers.get('X-Schema-Version');
    if (!response.ok || (candle && version && version !== '2')) return;
    return await response.json() as unknown;
  } catch { return; }
}

export const chartStream = cache((_address: string) => {
  type Detail = { pool: string | null; stats: PoolStats | null };
  let publish!: (value: Detail) => void;
  const identity = new Promise<Detail>(done => { publish = done; });
  return { identity, resolve: (pool: string | null, stats: PoolStats | null = null) => publish({ pool, stats }) };
});

export async function readChartSeed(address: string): Promise<ChartSeed | null> {
  // Start the history read from the route address while the page resolves its
  // canonical identity. Pool URLs use the same address, and token aliases are
  // discarded below before their seed can reach the chart.
  const requestedPool = address.toLowerCase();
  const speculative = readChartSeedForPool(requestedPool);
  const { pool } = await chartStream(address).identity;
  if (!pool || !/^0x[0-9a-f]{40}$/.test(pool)) return null;
  if (pool !== requestedPool) return readChartSeedForPool(pool);
  return speculative;
}

async function readChartSeedForPool(pool: string): Promise<ChartSeed | null> {
  const now = Math.floor(Date.now() / 1000), interval = '5';
  const { timeframe, seconds } = CHART_RESOLUTIONS[interval];
  const from = new Date(Math.max(0, now - seconds * 302) * 1000).toISOString();
  const to = new Date((now + 120) * 1000).toISOString();
  const seed: ChartSeed = { pool, now, interval, documents: [] };
  async function windowPage(start: string, end: string, keep = false) {
    const fetchPage = async (cursor?: string) => {
      const path = '/v2/pools/' + seed.pool + '/candles?' + new URLSearchParams({
        interval: timeframe, from: start, to: end, limit: String(CANDLE_PAGE_LIMIT), ...(cursor ? { cursor } : {}),
      });
      const body = await read(process.env.WEB_API_UPSTREAM, path, true);
      const page = decodeChartPage(body, seed.pool, timeframe, start, end);
      if (page.quality !== 'complete' || page.watermark?.integrity !== 'healthy') seed.historyOnly = true;
      if (keep) seed.documents.push([path, page]);
      return page;
    };
    return extendCandleProbe(await fetchPage(), fetchPage);
  }
  const candles = await windowPage(from, to, true).catch(() => undefined);
  try {
    if (candles) {
      let previewPage = candles;
      if (!candles.data.items.length) {
        const day = 86400;
        const dailyFrom = new Date(Math.max(0, now - 365 * day) * 1000).toISOString();
        const dailyTo = new Date((now + 120) * 1000).toISOString();
        const path = '/v2/pools/' + seed.pool + '/candles?' + new URLSearchParams({ interval: '1d', from: dailyFrom, to: dailyTo, limit: String(CANDLE_PAGE_LIMIT) });
        const daily = decodeChartPage(await read(process.env.WEB_API_UPSTREAM, path, true), seed.pool, '1d', dailyFrom, dailyTo);
        if (daily.data.items.length) { previewPage = daily; seed.documents.push([path, daily]); }
      }
      // An empty preview must not fall back to widget bars when the last candle has a gap.
      seed.previewBars = previewPriceBars(previewPage) ?? [];
      let prefix;
      if (seed.config && seed.info && needsEarlierCandles(candles)) prefix = await windowPage(new Date(0).toISOString(), from);
      seed.bars = openingPriceBars(candles, prefix);
      const labelBars = seed.bars ?? seed.previewBars;
      if (labelBars) {
        const formatter = chartFormatter('price', () => null); seed.labels = {};
        for (const { open, high, low, close } of labelBars) for (const value of [open, high, low, close]) seed.labels[value] = formatter.format(value);
      }
    }
  } catch { /* Invalid data cannot answer the widget. */ }
  return seed;
}
