import { readFileSync } from 'node:fs';
import { afterEach, expect, it, vi } from 'vitest';
import type { V2ContractTypes } from '@kindle/sdk';
import type { ChartOpening } from './chart-opening';
import { claimCoinTap, startCoinTap } from './chart-tap';
import { openingReader, previewSnapshot, previewTap } from './chart-preview';

vi.mock('@/core/sdk-config', () => ({ dataApiUrl: (path: string) => 'https://read.example' + path }));

const page: V2ContractTypes['CandlesResponse'] = JSON.parse(readFileSync(
  new URL('../../core/test-fixtures/candles/five-minute-all-42.json', import.meta.url), 'utf8'
));
const candle = page.data.items.at(-1)!;
const pool = candle.poolAddress;
const recent = { ...page, data: { ...page.data, items: [candle] } };
const opening = { preview: vi.fn(), take: vi.fn() } as unknown as ChartOpening;

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

function tap() {
  vi.spyOn(Date, 'now').mockReturnValue(Date.parse(candle.start) + 5000);
  startCoinTap('/coin/' + pool);
  expect(claimCoinTap('other')).toBeUndefined();
  const request = claimCoinTap(pool)!;
  expect(claimCoinTap(pool)).toBeUndefined();
  return { ...request, page: previewTap(opening, request) };
}

it('starts at click and shares the exact in-flight page once with history', async () => {
  let finish!: (response: Response) => void;
  const read = vi.fn(() => new Promise<Response>(resolve => { finish = resolve; }));
  vi.stubGlobal('fetch', read);
  startCoinTap('/other');
  expect(read).not.toHaveBeenCalled();
  const request = tap();
  expect(read).toHaveBeenCalledOnce();
  expect(request.url.origin).toBe('https://read.example');
  expect(request.end - request.start).toBe(18 * 300);
  const take = openingReader(opening, pool, request);
  const signal = new AbortController().signal;
  expect(take(new URL(request.url + '&cursor=more'), signal)).toBeUndefined();
  const result = take(request.url, signal);
  finish(Response.json(recent));
  expect(await (await result)?.json()).toEqual(recent);
  expect(opening.preview).toHaveBeenCalledWith(expect.objectContaining({ pool, interval: '5' }));
  expect(take(request.url, signal)).toBeUndefined();
  expect(read).toHaveBeenCalledOnce();
});

it.each(['stale', 'quarantined'])('rejects a %s tap page', async quality => {
  vi.stubGlobal('fetch', async () => Response.json({ ...recent, quality }));
  expect(await tap().page).toBeUndefined();
  expect(opening.preview).not.toHaveBeenCalled();
});

it('accepts only the matching candle topic and revision as a preview', () => {
  const entry = { topic: 'market.candles.' + pool + '.5m', payload: candle, revision: candle.revision };
  const snapshot = { topics: [entry] } as unknown as V2ContractTypes['TopicSnapshot'];
  previewSnapshot(opening, 'other', snapshot);
  previewSnapshot(opening, pool, { ...snapshot, topics: [{ ...snapshot.topics[0], revision: '-1' }] });
  expect(opening.preview).not.toHaveBeenCalled();
  previewSnapshot(opening, pool, snapshot);
  expect(opening.preview).toHaveBeenCalledOnce();
});

it('keeps a route page usable after the browser moves to the data origin', async () => {
  vi.stubGlobal('location', new URL('https://site.example/coin/' + pool));
  const path = '/v2/pools/' + pool + '/candles?interval=5m';
  const take = vi.fn().mockResolvedValue(Response.json(recent));
  const read = openingReader({ ...opening, seed: { pool, interval: '5', documents: [], now: 1 }, take }, pool);
  const signal = new AbortController().signal;
  await read(new URL(path, 'https://read.example'), signal);
  expect(take).toHaveBeenCalledWith(new URL(path, 'https://site.example'), signal);
});
