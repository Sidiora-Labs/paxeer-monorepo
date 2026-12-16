// @vitest-environment jsdom

import { QueryClient } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { CROSSVERSE_TOKEN_MAP, SID_TOKEN_ADDRESS, type PaxHistoryResponse } from '../api';
import { PAXEER_CONFIG } from '../constants';
import { initBlockscout } from '../data/client';
import { CHAIN_ID, TOKENS } from '../swap/sdk/addresses';
import { WALLET_CHAIN_HEADER } from '../wallet-read-contract';
import { readTokenSeries, resolveTokenPrice } from './index';
import { tokenPriceQueryOptions, tokenSeriesQueryOptions } from './queries';

const mappedTokens = Object.entries(CROSSVERSE_TOKEN_MAP);
const [crossverseAddress] = mappedTokens.find(([, symbol]) => symbol === 'sol')!;
const emptyHistory: PaxHistoryResponse = { s: 'ok', t: [], o: [], h: [], l: [], c: [], v: [] };
const history: PaxHistoryResponse = {
  s: 'ok',
  t: [1_700_000_000],
  o: [2],
  h: [4],
  l: [1],
  c: [3],
  v: [20],
};

function stubReads(answer: (url: URL) => Response | Promise<Response>) {
  const requests: URL[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(
        input instanceof Request ? input.url : String(input),
        window.location.origin
      );
      requests.push(url);
      return answer(url);
    })
  );
  return requests;
}

function explorerAnswer(url: URL, data: unknown): Response {
  return Response.json(data, {
    headers: { [WALLET_CHAIN_HEADER]: url.searchParams.get('chain_id') ?? '' },
  });
}

function marketPrice(symbol: string, price: number): Response {
  return Response.json({
    symbol,
    price,
    timestamp: new Date().toISOString(),
    open: 1,
    high: 3,
    low: 1,
  });
}

beforeEach(() => {
  window.localStorage.clear();
  initBlockscout({ baseUrl: PAXEER_CONFIG.blockscoutApiBase });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

async function price_of_the_native_coin_comes_from_the_rate_of_the_explorer() {
  const requests = stubReads((url) => explorerAnswer(url, { coin_price: '1.234567890123456789' }));
  for (const token of ['PAX', 'WPAX', TOKENS.WPAX9.address]) {
    const result = await resolveTokenPrice(token, { chainId: CHAIN_ID });
    expect(result).toEqual({
      price: '1.234567890123456789',
      source: 'explorer',
      state: 'live',
      read_at: expect.any(String),
    });
    expect(Number.isFinite(Date.parse(result.read_at))).toBe(true);
  }
  expect(requests).toHaveLength(3);
  expect(requests.every((url) => url.pathname.endsWith('/api/v2/stats'))).toBe(true);
  expect(requests.every((url) => url.searchParams.get('chain_id') === String(CHAIN_ID))).toBe(true);

  const tokenRequests = stubReads((url) => explorerAnswer(url, { exchange_rate: '0.9987' }));
  expect(await resolveTokenPrice(TOKENS.USDL.address)).toMatchObject({
    price: '0.9987',
    source: 'explorer',
    state: 'live',
  });
  expect(tokenRequests).toHaveLength(1);
  expect(tokenRequests[0].pathname).toBe(
    `/wallet/api/wallet/api/v2/tokens/${TOKENS.USDL.address.toLowerCase()}`
  );
  expect(tokenPriceQueryOptions(TOKENS.USDL.address, { chainId: CHAIN_ID })).toMatchObject({
    queryKey: ['tokenPrice', CHAIN_ID, TOKENS.USDL.address.toLowerCase()],
    staleTime: 60_000,
    refetchInterval: 60_000,
  });
}

async function price_falls_to_the_market_route_when_the_explorer_gives_no_rate() {
  for (const [token, market, symbol] of [
    ['PAX', 'pax', 'PAX'],
    ['WPAX', 'pax', 'WPAX'],
    [SID_TOKEN_ADDRESS, 'sid', 'SID'],
    ...mappedTokens.map(([address, market]) => [address, market, market.toUpperCase()]),
  ]) {
    const requests = stubReads((url) =>
      url.pathname.includes('/api/v2/')
        ? explorerAnswer(url, { coin_price: null, exchange_rate: null })
        : marketPrice(symbol, 0.00000001)
    );
    expect(await resolveTokenPrice(token)).toMatchObject({
      price: '0.00000001',
      source: 'market',
      state: 'live',
    });
    expect(requests).toHaveLength(2);
    expect(requests[1].pathname).toBe(`/wallet/api/market/${market}/price/`);
    expect(requests[1].searchParams.get('symbol')).toBe(symbol);
  }
}

async function price_is_unavailable_and_never_zero_when_no_source_answers() {
  for (const rate of ['failure', '0', '-1', 'NaN', 'Infinity', '1e-3', '', '0x10']) {
    const requests = stubReads((url) =>
      rate === 'failure'
        ? Response.json({ code: 'MARKET_SOURCE_FAILED' }, { status: 502 })
        : url.pathname.includes('/api/v2/')
          ? explorerAnswer(url, { coin_price: rate, exchange_rate: rate })
          : marketPrice('PAX', 0)
    );
    for (const token of ['PAX', SID_TOKEN_ADDRESS, TOKENS.USDL.address]) {
      const result = await resolveTokenPrice(token);
      expect(result).toEqual({
        price: null,
        source: 'none',
        state: 'unavailable',
        read_at: expect.any(String),
      });
      expect(result.price).not.toBe(0);
      expect(result.price).not.toBe('0');
    }
    expect(requests.filter((url) => url.pathname.includes('/market/'))).toHaveLength(2);
  }
  stubReads(() => Promise.reject(new TypeError('Network read failed')));
  expect(await resolveTokenPrice('PAX')).toMatchObject({ price: null, state: 'unavailable' });
}

async function series_tells_a_failed_read_from_an_empty_one() {
  let response = 'failed';
  const requests = stubReads(() =>
    response === 'failed'
      ? Response.json({ code: 'MARKET_SOURCE_FAILED' }, { status: 502 })
      : Response.json(response === 'empty' ? emptyHistory : history)
  );
  const failed = await readTokenSeries(crossverseAddress, '1D');
  response = 'empty';
  const empty = await readTokenSeries(crossverseAddress, '1D');
  expect(failed).toEqual({ state: 'failed', source: 'market', code: 'HTTP_502' });
  expect(empty).toEqual({ state: 'empty', source: 'market', points: [] });
  expect(failed.state).not.toBe(empty.state);
  expect(requests.map((url) => url.pathname)).toEqual([
    '/wallet/api/candle/cv/sol/history',
    '/wallet/api/candle/cv/sol/history',
  ]);
  expect(requests.every((url) => url.searchParams.get('resolution') === '15')).toBe(true);

  response = 'failed';
  const options = tokenSeriesQueryOptions(crossverseAddress, '1D', { chainId: CHAIN_ID });
  expect(options.queryKey).toEqual(['tokenSeries', CHAIN_ID, crossverseAddress, '1D', null]);
  expect(options.staleTime).toBe(30_000);
  const client = new QueryClient();
  try {
    const before = requests.length;
    expect(await client.fetchQuery(options)).toEqual(failed);
    expect(requests.length - before).toBe(2);
    response = 'empty';
    expect(await options.queryFn()).toEqual(empty);
    expect(requests.length - before).toBe(3);
  } finally {
    client.clear();
  }

  response = 'ok';
  expect(await readTokenSeries(SID_TOKEN_ADDRESS, '1H')).toMatchObject({
    state: 'ok',
    source: 'market',
    points: [{ timestamp: 1_700_000_000_000, open: 2, high: 4, low: 1, close: 3, volume: 20 }],
  });
  expect(requests.at(-1)?.pathname).toBe('/wallet/api/candle/sid/history');
  expect(
    await readTokenSeries(TOKENS.USDL.address, '1D', { poolAddress: SID_TOKEN_ADDRESS })
  ).toMatchObject({ state: 'ok', source: 'sidiora' });
  expect(requests.at(-1)?.pathname).toBe('/wallet/api/sdk/candles/history');
  expect(requests.at(-1)?.searchParams.get('symbol')).toBe(SID_TOKEN_ADDRESS);
}

async function native_series_falls_to_the_daily_chart_of_the_explorer() {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-01T12:00:00Z'));
  const chart_data = Array.from({ length: 30 }, (_, i) => ({
    date: new Date(Date.UTC(2026, 10, i + 2)).toISOString().slice(0, 10),
    closing_price: String(i + 1),
  }));
  const requests = stubReads((url) =>
    url.pathname.endsWith('/stats/charts/market')
      ? explorerAnswer(url, { chart_data })
      : Response.json({ code: 'MARKET_SOURCE_FAILED' }, { status: 502 })
  );
  const result = await readTokenSeries('PAX', '1M', { chainId: CHAIN_ID });
  expect(result.state).toBe('ok');
  expect(result.source).toBe('explorer_daily');
  if (result.state !== 'ok') throw new Error('Expected daily chart points');
  expect(result.points).toHaveLength(30);
  expect(result.points[0]).toEqual({ timestamp: Date.UTC(2026, 10, 2), close: 1 });
  expect(result.points.at(-1)).toEqual({ timestamp: Date.UTC(2026, 11, 1), close: 30 });
  expect(requests[0].pathname).toBe('/wallet/api/candle/pax/history');
  expect(requests[0].searchParams.get('resolution')).toBe('240');
  expect(requests[1].pathname).toBe('/wallet/api/wallet/api/v2/stats/charts/market');
  expect(requests[1].searchParams.get('chain_id')).toBe(String(CHAIN_ID));

  const before = requests.length;
  expect(await readTokenSeries('PAX', '1D')).toEqual({
    state: 'failed',
    source: 'market',
    code: 'HTTP_502',
  });
  expect(requests.length - before).toBe(1);
  const wrapped = await readTokenSeries(TOKENS.WPAX9.address, '1W');
  expect(wrapped).toMatchObject({ state: 'ok', source: 'explorer_daily' });
  if (wrapped.state !== 'ok') throw new Error('Expected weekly daily chart points');
  expect(wrapped.points).toHaveLength(7);
}

async function series_of_a_token_without_a_chart_source_is_unsupported() {
  const requests = stubReads(() => {
    throw new Error('Unsupported token must not request a chart');
  });
  expect(await readTokenSeries(TOKENS.USDL.address, '1M')).toEqual({
    state: 'unsupported',
    source: 'none',
  });
  expect(requests).toHaveLength(0);
}

test(
  price_of_the_native_coin_comes_from_the_rate_of_the_explorer,
  price_of_the_native_coin_comes_from_the_rate_of_the_explorer
);
test(
  price_falls_to_the_market_route_when_the_explorer_gives_no_rate,
  price_falls_to_the_market_route_when_the_explorer_gives_no_rate
);
test(
  price_is_unavailable_and_never_zero_when_no_source_answers,
  price_is_unavailable_and_never_zero_when_no_source_answers
);
test(series_tells_a_failed_read_from_an_empty_one, series_tells_a_failed_read_from_an_empty_one);
test(
  native_series_falls_to_the_daily_chart_of_the_explorer,
  native_series_falls_to_the_daily_chart_of_the_explorer
);
test(
  series_of_a_token_without_a_chart_source_is_unsupported,
  series_of_a_token_without_a_chart_source_is_unsupported
);
