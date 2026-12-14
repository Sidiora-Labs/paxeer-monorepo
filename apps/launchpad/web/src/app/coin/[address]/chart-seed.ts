import { cache } from 'react';
import { CHART_UDF_ROUTES } from '@/core/charts-udf';
import { chartFormatter } from '@/widgets/trading/chart-quote';
import type { ChartSeed } from '@/widgets/trading/chart-opening';
import {
  CHART_METADATA_DEADLINE_MS, CHART_RESOLUTIONS, chartLibraryConfig, chartSymbolInfo,
  decodeChartPage, needsEarlierCandles, openingPriceBars,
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
  } catch {
    // Let the live feed handle missing documents and normal retries.
    return;
  }
}

// React cache is request-scoped. Metadata and the market share identity
// resolution, but the chart stream never waits for the panel promises.
export const chartStream = cache((_address: string) => {
  let resolve!: (pool: string | null) => void;
  const identity = new Promise<string | null>(done => { resolve = done; });
  return { resolve, identity };
});

export async function readChartSeed(address: string): Promise<ChartSeed | null> {
  const charts = process.env.WEB_CHARTS_UPSTREAM;
  const config = read(charts, CHART_UDF_ROUTES.config);
  const pool = await chartStream(address).identity;
  if (!pool || !/^0x[0-9a-f]{40}$/.test(pool)) return null;
  const now = Math.floor(Date.now() / 1000);
  const interval = '5';
  const { timeframe, seconds } = CHART_RESOLUTIONS[interval];
  const from = new Date(Math.max(0, now - seconds * 302) * 1000).toISOString();
  const to = new Date((now + 120) * 1000).toISOString();
  const symbol = CHART_UDF_ROUTES.symbols + '?symbol=' + pool;
  const windowPath = (from: string, to: string) => '/v2/pools/' + pool + '/candles?' + new URLSearchParams({
    interval: timeframe, from, to, limit: '50',
  });
  const history = windowPath(from, to);
  const [settings, info, candles] = await Promise.all([
    config, read(charts, symbol), read(process.env.WEB_API_UPSTREAM, history, true),
  ]);
  const seed: ChartSeed = { pool, now, interval, documents: [] };
  try {
    if (settings) {
      seed.config = chartLibraryConfig(settings);
      seed.documents.push([CHART_UDF_ROUTES.config, settings]);
    }
    if (info) {
      seed.info = chartSymbolInfo(info, pool, 'price');
      seed.documents.push([symbol, info]);
    }
    if (candles) {
      const page = decodeChartPage(candles, pool, timeframe, from, to);
      seed.documents.push([history, page]);
      // A thin pool can span weeks. One bounded page can prove its
      // entire prefix without walking each empty five-minute window.
      let prefix;
      if (seed.config && seed.info && needsEarlierCandles(page)) {
        const start = new Date(0).toISOString();
        const body = await read(process.env.WEB_API_UPSTREAM, windowPath(start, from), true);
        if (body) prefix = decodeChartPage(body, pool, timeframe, start, from);
      }
      seed.bars = openingPriceBars(page, prefix);
      if (seed.bars) {
        const formatter = chartFormatter('price', () => null);
        seed.labels = {};
        for (const { open, high, low, close } of seed.bars) {
          for (const value of [open, high, low, close]) seed.labels[value] = formatter.format(value);
        }
      }
    }
  } catch {
    // Invalid data cannot answer the widget. Replay validates each input again.
  }
  return seed;
}
