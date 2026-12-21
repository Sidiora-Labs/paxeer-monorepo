import { readFileSync } from 'node:fs';
import type { V2ContractTypes } from '@kindle/sdk';
import { expect, test, vi } from 'vitest';
import { canonicalCandleToDisplayBar, createReplayUdfDatafeed, extendCandleProbe, openingPriceBars, previewPriceBars } from './udf-datafeed';

function capture(name: string) {
  return JSON.parse(readFileSync(new URL(`../../core/test-fixtures/candles/${name}.json`, import.meta.url), 'utf8'));
}

// The joined minute capture and the five-minute response share a snapshot.
const minute: V2ContractTypes['Candle'][] = capture('all-one-minute-candles').items;
const five: V2ContractTypes['CandlesResponse'] = capture('five-minute-all-42');
const refusal = capture('window-48-refused');
const pool = minute[0].poolAddress;
const origin = 'http://127.0.0.1:18987';
type Bar = ReturnType<typeof canonicalCandleToDisplayBar>;

test('the opening seed needs both pages from the same snapshot', async () => {
  const head = { ...five, data: { ...five.data, items: five.data.items.slice(0, 40) }, nextCursor: '40' };
  const tail = { ...five, data: { ...five.data, items: five.data.items.slice(40) } };
  expect(openingPriceBars(head)).toBeUndefined();
  const read = vi.fn(async () => tail);
  expect(openingPriceBars(await extendCandleProbe(head, read))).toEqual(openingPriceBars(five));
  expect(read).toHaveBeenCalledWith('40');
  await expect(extendCandleProbe(head, async () => ({ ...tail, revision: '84' }))).rejects.toThrow('continuation');
});

test('the preview accepts a partial current page without a predecessor', () => {
  const page = { ...five, quality: 'partial' as const, nextCursor: null, data: { ...five.data, items: five.data.items.slice(-3) } };
  expect(previewPriceBars(page)).toHaveLength(3);
  expect(previewPriceBars({ ...page, data: { ...page.data, items: [] } })).toBeUndefined();
  const gap = { ...page, data: { ...page.data, items: page.data.items.map((item, index) => index === 2 ? { ...item, completenessStatus: 'backfill_incomplete' } : item) } };
  expect(previewPriceBars(gap)).toBeUndefined();
});

test('an older gap only hides the history through that gap', () => {
  const items = five.data.items.slice(-4);
  const page = { ...five, data: { ...five.data, items: items.map((item, i) =>
    i === 1 ? { ...item, completenessStatus: 'backfill_incomplete' } : item
  ) } };
  expect(previewPriceBars(page)).toEqual(items.slice(-2).map(item => canonicalCandleToDisplayBar(item)));
  expect(previewPriceBars({ ...page, watermark: null })).toBeUndefined();
});

test.each([
  ['1', minute, 59],
  ['5', five.data.items, 42],
] as const)('replays the complete %sm series across the refusal threshold', async (resolution, candles, count) => {
  const reads: { from: string; to: string; limit: number; offset: number; status: number }[] = [];
  vi.stubGlobal('fetch', async (input: string | URL) => {
    const url = new URL(input);
    if (!url.pathname.endsWith('/candles')) return new Response(null, { status: 404 });
    const params = url.searchParams;
    const from = params.get('from')!;
    const to = params.get('to')!;
    const limit = Number(params.get('limit'));
    const offset = Number(params.get('cursor'));
    const range = candles.filter(c => c.interval === params.get('interval') && c.start >= from && c.start < to);
    const items = range.slice(offset, offset + limit);
    const more = offset + items.length < range.length;
    // The server looks one ahead. Even limit 47 fails when there is a 48th row.
    const status = items.length >= 48 || (items.length === 47 && more) ? 503 : 200;
    reads.push({ from, to, limit, offset, status });
    if (status === 503) return Response.json(refusal, { status });
    const page = { ...five, data: { ...five.data, items }, nextCursor: more ? String(offset + items.length) : null };
    expect(Buffer.byteLength(JSON.stringify(page))).toBeLessThan(100_000);
    return Response.json(page);
  });
  const feed = createReplayUdfDatafeed(pool, 'price', undefined, undefined, { apiOrigin: origin, valuationOrigin: origin });
  try {
    const to = Date.parse('2026-12-14T22:54:00Z') / 1000;
    const from = resolution === '1' ? to - 300 * 60 : 0;
    const bars = await new Promise<Bar[]>((resolve, reject) =>
      feed.getBars({}, resolution, { from, to, countBack: 300, firstDataRequest: true }, resolve,
        message => reject(new Error(`${message} ${JSON.stringify(reads)}`)))
    );
    expect(bars).toHaveLength(count);
    expect(bars.map(bar => bar.time)).toEqual(candles.map(c => Date.parse(c.start)));
    bars.forEach((bar, i) => {
      expect(bar.close).toBe(canonicalCandleToDisplayBar(candles[i]).close);
      if (i) expect(bar.open).toBe(bars[i - 1].close);
    });
    expect(reads.every(read => read.limit === 18)).toBe(true);
    expect(reads.some(read => read.offset === 18)).toBe(true);
    if (resolution === '1') {
      expect(reads[1]).toMatchObject({ from: '2026-12-14T18:06:00.000Z', to: '2026-12-14T18:56:00.000Z' });
      expect(reads[2]).toMatchObject({ from: new Date(0).toISOString(), to: reads[1].from, status: 200 });
      expect(reads[3]).toEqual({ ...reads[2], offset: 18 });
    }
  } finally {
    feed.dispose();
    vi.unstubAllGlobals();
  }
});
