import { afterEach, expect, test, vi } from 'vitest';
import { decodeV2Contract } from '@kindle/sdk';
import mixed from './launch-test-valuation.json';
import candles from './launch-test-candles.json';
import { createReplayUdfDatafeed, type ChartMode } from './udf-datafeed';

const page = decodeV2Contract('CandlesResponse', candles);
const pool = page.data.items[0].poolAddress;
const supply = { raw: '1000000000000000', decimals: 6 };
const origin = 'https://charts.test';
const feeds: ReturnType<typeof createReplayUdfDatafeed>[] = [];
function open(mode: ChartMode) {
  const feed = createReplayUdfDatafeed(pool, mode, undefined, mode === 'mcap' ? supply : undefined,
    { apiOrigin: origin, valuationOrigin: origin });
  feeds.push(feed);
  return feed;
}

afterEach(() => {
  for (const feed of feeds.splice(0)) feed.dispose();
  vi.unstubAllGlobals();
});

const full = { from: 1796912000, to: 1797084800 };
const quiet = { from: 1797067758, to: 1797085758, firstDataRequest: true, countBack: 300 };
function read(feed: ReturnType<typeof open>, period = full) {
  return new Promise<Array<{ time: number; open: number; close: number }>>((resolve, reject) =>
    feed.getBars({}, '1', period, resolve, reject));
}

test.each(['mixed', 'missing'])('fixed issuance draws the recorded Launch Test series with %s supply reads', async kind => {
  const unavailable = mixed.valuations.find(entry => !entry.available)!;
  const history = kind === 'mixed' ? mixed : { ...mixed, valuations: mixed.t.map(() => unavailable) };
  const archive = vi.fn(() => Response.json(history));
  vi.stubGlobal('fetch', async (input: string | URL) => {
    const url = new URL(input);
    if (url.pathname === '/v2/udf/history') return archive();
    if (!url.pathname.endsWith('/candles')) return new Response(null, { status: 404 });
    const from = Date.parse(url.searchParams.get('from')!);
    const to = Date.parse(url.searchParams.get('to')!);
    const items = page.data.items.filter(c => Date.parse(c.start) >= from && Date.parse(c.start) < to);
    return Response.json({ ...page, data: { ...page.data, items } });
  });

  const price = await read(open('price'));
  expect(price.map(b => b.time / 1000)).toEqual(history.t);
  expect(price.map(b => b.close)).toEqual(history.priceHistory.c);
  for (const period of [full, quiet]) {
    const feed = open('mcap');
    const bars = await read(feed, period);
    expect(bars.map(b => b.time)).toEqual(price.map(b => b.time));
    bars.forEach((bar, i) => {
      expect(bar.close).toBeCloseTo(history.valuations[i].c ?? price[i].close * 1e9, 8);
      if (i) expect(bar.open).toBe(bars[i - 1].close);
    });
    feed.dispose();
    expect(await read(open('price'))).toEqual(price);
  }
  expect(archive).not.toHaveBeenCalled();
});
