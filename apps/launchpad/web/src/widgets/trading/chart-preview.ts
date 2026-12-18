import { decodeV2Contract, type V2ContractTypes } from '@kindle/sdk';
import { dataApiUrl } from '@/core/sdk-config';
import { chartFormatter } from './chart-quote';
import type { ChartOpening } from './chart-opening';
import type { ChartTap } from './chart-tap';
import { canonicalCandleToDisplayBar, decodeChartPage } from './udf-datafeed';

function show(opening: ChartOpening, pool: string, items: V2ContractTypes['Candle'][]) {
  if (!items.length) return;
  const bars = items.map(item => canonicalCandleToDisplayBar(item));
  const last = bars[bars.length - 1].close;
  opening.preview({
    pool, interval: '5', now: Math.floor(Date.now() / 1000), documents: [], bars,
    labels: { [last]: chartFormatter('price', () => null).format(last) },
  });
}

// A close-only preview needs no predecessor. Never use it as proof of the
// start of history. Replay still checks continuity and walks older pages.
export function previewTap(opening: ChartOpening, tap: ChartTap) {
  return tap.body.then(body => {
    const page = decodeChartPage(body, tap.pool, '5m', tap.from, tap.to);
    if (page.quality === 'stale' || !page.watermark || page.nextCursor) return;
    show(opening, tap.pool, page.data.items);
    return page;
  }).catch(() => undefined);
}

export function previewSnapshot(opening: ChartOpening, pool: string, snapshot: V2ContractTypes['TopicSnapshot']) {
  const entry = snapshot.topics.find(row => row.topic === 'market.candles.' + pool + '.5m');
  if (!entry || entry.watermark?.integrity === 'quarantined') return;
  try {
    const candle = decodeV2Contract('Candle', entry.payload);
    if (candle.poolAddress.toLowerCase() === pool && candle.interval === '5m' && candle.revision === entry.revision)
      show(opening, pool, [candle]);
  } catch {
    // Leave stream error handling to the subscription that owns history.
  }
}

// Scope reuse to the exact initial GET. Cursors, older windows, resets and
// live catch-up all retain the ordinary reader and its retry policy.
export function openingReader(opening: ChartOpening, pool: string, tap?: ChartOpening['tap']): ChartOpening['take'] {
  let pending = tap;
  return (url, signal) => {
    if (pending && pending.pool === pool && url.pathname === pending.url.pathname &&
        url.search === pending.url.search && url.origin === pending.url.origin) {
      const request = pending;
      pending = undefined;
      return request.page.then(page => {
        signal.throwIfAborted();
        return page ? Response.json(page) : fetch(request.url, {
          signal, headers: { Accept: 'application/json', 'X-Schema-Version': '2' },
        });
      });
    }
    if (opening.seed?.pool !== pool) return;
    // Route documents are indexed by the original same-origin path.
    if (url.pathname === '/v2/pools/' + pool + '/candles' && url.origin === new URL(dataApiUrl('/')).origin)
      return opening.take(new URL(url.pathname + url.search, location.origin), signal);
    return opening.take(url, signal);
  };
}
