// @vitest-environment jsdom

import { QueryClient } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { initBlockscout, type Token } from '@/lib/data';
import { readDiscoverList } from '@/lib/discover';
import { resolveTokenPrice } from '@/lib/market';
import { tokenSeriesQueryOptions } from '@/lib/market/queries';
import { parseWalletReadRequest, walletReadResponseHeaders } from '@/lib/wallet-read-contract';
import { discoverRows } from '@/widgets/discover/discoverRows';
import { DISCOVER_TOKEN_WORDING } from '@/widgets/discover/discoverTokens';
import { tokenChartView, tokenViewIdentity, tokenViewPrice } from './tokenViewStates';

const address = '0x1234567890123456789012345678901234567890';
const token: Token = {
  address_hash: address,
  name: 'Example token',
  symbol: 'EXM',
  type: 'ERC-20',
  decimals: '18',
  exchange_rate: '2.75',
  holders_count: '4',
  total_supply: '100000000000000000000',
  circulating_market_cap: null,
  volume_24h: null,
  icon_url: null,
};

let requests: string[];
let unexpected: string[];
let history: 'ok' | 'no_data' | 'failed';

beforeEach(() => {
  localStorage.clear();
  initBlockscout({ baseUrl: '/wallet/api/wallet' });
  requests = [];
  unexpected = [];
  history = 'ok';
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(
        input instanceof Request ? input.url : String(input),
        window.location.origin
      );
      requests.push(url.pathname);
      const headers = url.pathname.startsWith('/wallet/api/wallet/')
        ? walletReadResponseHeaders(parseWalletReadRequest(url))
        : {};
      switch (url.pathname) {
        case `/wallet/api/wallet/api/v2/tokens/${address}`:
          return Response.json(token, { headers });
        case '/wallet/api/wallet/api/v2/tokens':
          return Response.json({ items: [token], next_page_params: null }, { headers });
        case '/wallet/api/sdk/ranking/rankings/trending':
          return Response.json({ items: [] });
        case '/wallet/api/candle/pax/history':
          return history === 'failed'
            ? Response.json({ message: 'Price history unavailable' }, { status: 503 })
            : Response.json(
                history === 'no_data'
                  ? { s: 'no_data' }
                  : {
                      s: 'ok',
                      t: [1700000000, 1700000900],
                      o: [2, 3],
                      h: [3, 4],
                      l: [1, 2],
                      c: [2.5, 3.5],
                      v: [10, 20],
                    }
              );
        default:
          unexpected.push(url.pathname);
          return Response.json({ message: 'Unexpected read' }, { status: 404 });
      }
    })
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  expect(unexpected).toEqual([]);
});

test('token_price_is_resolved_for_a_token_that_is_not_held', async () => {
  const price = await resolveTokenPrice(address, { chainId: 125 });
  expect(price).toMatchObject({ state: 'live', source: 'explorer', price: '2.75' });
  expect(tokenViewPrice(price)).toBe(2.75);
  expect(requests).toEqual([`/wallet/api/wallet/api/v2/tokens/${address}`]);
  expect(tokenViewPrice(undefined)).toBeNull();
  expect(
    tokenViewPrice(undefined, {
      crossversePrice: NaN,
      poolPrice: 'Infinity',
      holding: { price_usd: '-1', balance: '0' },
    })
  ).toBeNull();
});

test('token_chart_state_tells_failed_from_empty_and_from_unsupported', async () => {
  const client = new QueryClient();
  const options = { ...tokenSeriesQueryOptions('pax', '1D', { chainId: 125 }), staleTime: 0 };
  try {
    history = 'no_data';
    expect(tokenChartView(await client.fetchQuery(options))).toEqual({
      state: 'empty',
      points: [],
      retry: false,
    });
    history = 'failed';
    expect(tokenChartView(await client.fetchQuery(options))).toEqual({
      state: 'failed',
      points: [],
      retry: true,
    });
    history = 'ok';
    expect(tokenChartView(await client.fetchQuery(options))).toEqual({
      state: 'ok',
      retry: false,
      points: [
        { time: 1700000000000, price: 2.5 },
        { time: 1700000900000, price: 3.5 },
      ],
    });
    const count = requests.length;
    expect(tokenChartView(await client.fetchQuery(tokenSeriesQueryOptions(address, '1D')))).toEqual(
      {
        state: 'unsupported',
        points: [],
        retry: false,
      }
    );
    expect(requests).toHaveLength(count);
    expect(tokenChartView(undefined, true)).toEqual({ state: 'failed', points: [], retry: true });
  } finally {
    client.clear();
  }
});

test('token_identity_shows_the_short_address_when_the_symbol_is_absent', () => {
  const short = '0x1234\u20267890';
  expect(tokenViewIdentity(address, [null, '', '  '], [undefined])).toEqual({
    symbol: short,
    name: short,
  });
  expect(tokenViewIdentity(address, [], ['Example token'])).toEqual({
    symbol: short,
    name: 'Example token',
  });
  expect(tokenViewIdentity(address, [' EXM '], [])).toEqual({ symbol: 'EXM', name: 'EXM' });
});

test('discover_rows_name_the_source_of_the_list', async () => {
  const data = await readDiscoverList('trending');
  const result = discoverRows(
    { data: [], isFetching: false, isError: false },
    { data, isFetching: false, isError: false }
  );
  expect(result).toMatchObject({
    state: 'rows',
    source: 'explorer',
    rows: [
      {
        source: 'explorer',
        tokenAddress: address,
        name: 'Example token',
        symbol: 'EXM',
        price: 2.75,
        poolAddress: null,
        rank: null,
        priceChange24h: null,
      },
    ],
  });
  expect(result.rows).toHaveLength(1);
  expect(DISCOVER_TOKEN_WORDING.fallback).toBe(
    'Tokens known to the explorer. Rankings are not available right now.'
  );
  expect(requests).toEqual([
    '/wallet/api/sdk/ranking/rankings/trending',
    '/wallet/api/wallet/api/v2/tokens',
  ]);
});
