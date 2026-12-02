import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { NextRequest } from 'next/server';
import { afterEach, expect, test, vi } from 'vitest';
import { GET as paxGet } from '../candle/pax/[...path]/route';
import { GET as sidGet } from '../candle/sid/[...path]/route';
import { GET as cvGet } from '../candle/cv/[...path]/route';
import { GET as priceGet } from './[...path]/route';

const appOrigin = `https://${randomUUID()}.invalid`;
const sourceBase = `https://${randomUUID()}.invalid/api`;
const sourceKey = randomUUID();
const history = {
  s: 'ok',
  t: [1700000000, 1700000060],
  o: [1.1, 1.2],
  h: [1.4, 1.5],
  l: [1, 1.1],
  c: [1.2, 1.3],
  v: [20, 30],
};
const price = {
  symbol: 'PAX',
  price: 1.3,
  timestamp: '2026-12-01T12:00:00.000Z',
  open: 1.1,
  high: 1.4,
  low: 1,
};
const routes = [
  { get: paxGet, pathname: '/wallet/api/candle/pax/history', parts: ['history'], market: 'pax' },
  { get: sidGet, pathname: '/wallet/api/candle/sid/history', parts: ['history'], market: 'sid' },
  {
    get: cvGet,
    pathname: '/wallet/api/candle/cv/eth/history',
    parts: ['eth', 'history'],
    market: 'eth',
  },
  {
    get: priceGet,
    pathname: '/wallet/api/market/pax/price',
    parts: ['pax', 'price'],
    market: 'pax',
  },
];

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

function configureSource() {
  vi.stubEnv('MARKET_DATA_UPSTREAM_BASE', sourceBase);
  vi.stubEnv('MARKET_DATA_UPSTREAM_KEY', sourceKey);
}

function requestFor(route: (typeof routes)[number], query = '?symbol=PAX') {
  return new NextRequest(`${appOrigin}${route.pathname}${query}`);
}

async function expectSourceFailure(response: Response) {
  expect(response.status).toBe(502);
  expect(response.headers.get('cache-control')).toBe('no-store');
  expect(await response.json()).toEqual({
    error: { code: 'MARKET_SOURCE_FAILED', message: 'Market data is unavailable' },
  });
}

async function market_routes_answer_503_with_a_named_code_when_the_base_is_unset() {
  const fetchStub = vi.fn<typeof fetch>();
  vi.stubGlobal('fetch', fetchStub);
  for (const base of [undefined, '']) {
    vi.stubEnv('MARKET_DATA_UPSTREAM_BASE', base);
    for (const route of routes) {
      const response = await route.get(requestFor(route), {
        params: Promise.resolve({ path: route.parts }),
      });
      expect(response.status).toBe(503);
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect(await response.json()).toEqual({
        error: { code: 'MARKET_SOURCE_UNSET', message: 'Market data is not configured' },
      });
    }
  }
  expect(fetchStub).not.toHaveBeenCalled();
}

async function market_routes_send_the_key_only_to_the_configured_base() {
  configureSource();
  const fetchStub = vi.fn<typeof fetch>(async (input) => {
    const target = new URL(String(input));
    const data = target.pathname.endsWith('/price') ? price : history;
    return Response.json(
      { ...data, upstream: sourceBase, credential: sourceKey },
      {
        headers: { 'X-API-Key': sourceKey, Location: sourceBase },
      }
    );
  });
  vi.stubGlobal('fetch', fetchStub);
  for (const route of routes) {
    const request = requestFor(route);
    request.headers.set('X-API-Key', randomUUID());
    request.headers.set('Authorization', randomUUID());
    const response = await route.get(request, { params: Promise.resolve({ path: route.parts }) });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(route.get === priceGet ? price : history);
    const publicHeaders = JSON.stringify([...response.headers]);
    expect(publicHeaders).not.toContain(sourceKey);
    expect(publicHeaders).not.toContain(sourceBase);
  }
  expect(fetchStub).toHaveBeenCalledTimes(routes.length);
  for (const [input, init] of fetchStub.mock.calls) {
    const target = new URL(String(input));
    expect(target.origin).toBe(new URL(sourceBase).origin);
    expect(target.pathname.startsWith(`${new URL(sourceBase).pathname}/`)).toBe(true);
    expect(target.href).not.toContain(sourceKey);
    expect(init?.method).toBe('GET');
    expect(init?.redirect).toBe('error');
    expect(init?.cache).toBe('no-store');
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    expect([...new Headers(init?.headers)]).toEqual([
      ['accept', 'application/json'],
      ['x-api-key', sourceKey],
    ]);
  }

  fetchStub.mockClear();
  const baseUrl = new URL(sourceBase);
  const credentialBase = new URL(sourceBase);
  credentialBase.username = randomUUID();
  credentialBase.password = randomUUID();
  const invalidBases = [
    baseUrl.href.replace('https:', 'http:'),
    baseUrl.href.replace('https://', 'https:'),
    '/api',
    `${sourceBase}?target=other`,
    `${sourceBase}#fragment`,
    `${sourceBase}?`,
    `${sourceBase}#`,
    credentialBase.href,
    `${sourceBase}\n`,
  ];
  for (const base of invalidBases) {
    vi.stubEnv('MARKET_DATA_UPSTREAM_BASE', base);
    for (const route of routes) {
      await expectSourceFailure(
        await route.get(requestFor(route), {
          params: Promise.resolve({ path: route.parts }),
        })
      );
    }
  }
  expect(fetchStub).not.toHaveBeenCalled();
  configureSource();
  vi.stubEnv('MARKET_DATA_UPSTREAM_KEY', undefined);
  await expectSourceFailure(
    await priceGet(requestFor(routes[3]), {
      params: Promise.resolve({ path: routes[3].parts }),
    })
  );
  expect(fetchStub).not.toHaveBeenCalled();
  configureSource();

  for (const route of routes) {
    for (const status of [301, 401, 500]) {
      fetchStub.mockImplementation(async () =>
        Response.json(
          { error: `${sourceBase} ${sourceKey}` },
          { status, headers: { Location: sourceBase } }
        )
      );
      await expectSourceFailure(
        await route.get(requestFor(route), {
          params: Promise.resolve({ path: route.parts }),
        })
      );
    }
    fetchStub.mockRejectedValue(new Error(`${sourceBase} ${sourceKey}`));
    await expectSourceFailure(
      await route.get(requestFor(route), {
        params: Promise.resolve({ path: route.parts }),
      })
    );
    for (const response of [
      new Response(JSON.stringify(history), { headers: { 'Content-Type': 'text/plain' } }),
      new Response('{', { headers: { 'Content-Type': 'application/json' } }),
      new Response('{}', {
        headers: { 'Content-Type': 'application/json', 'Content-Length': '1048577' },
      }),
      new Response(' '.repeat(1_048_577), { headers: { 'Content-Type': 'application/json' } }),
    ]) {
      fetchStub.mockResolvedValueOnce(response);
      await expectSourceFailure(
        await route.get(requestFor(route), {
          params: Promise.resolve({ path: route.parts }),
        })
      );
    }
  }
}

async function market_routes_keep_path_and_query_of_a_history_read() {
  configureSource();
  const fetchStub = vi.fn<typeof fetch>(async () => Response.json(history));
  vi.stubGlobal('fetch', fetchStub);
  for (const route of routes.slice(0, 3)) {
    const query =
      '?symbol=PAX&resolution=15&from=1700000000&to=1700000060&countback=2&tag=a%2Fb&tag=c+d';
    const request = requestFor(route, query);
    const response = await route.get(request, { params: Promise.resolve({ path: route.parts }) });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(history);
    const call = fetchStub.mock.calls.at(-1);
    expect(call).toBeDefined();
    const upstream = new URL(String(call![0]));
    expect(upstream.pathname).toBe(`${new URL(sourceBase).pathname}/${route.market}/history`);
    expect(upstream.search).toBe(request.nextUrl.search);
    expect([...upstream.searchParams]).toEqual([...request.nextUrl.searchParams]);
  }
  for (const base of [sourceBase, `${sourceBase}/`, new URL(sourceBase).origin]) {
    vi.stubEnv('MARKET_DATA_UPSTREAM_BASE', base);
    const response = await paxGet(requestFor(routes[0]), {
      params: Promise.resolve({ path: ['history'] }),
    });
    expect(response.status).toBe(200);
    expect(new URL(String(fetchStub.mock.calls.at(-1)![0])).pathname).toBe(
      `${new URL(base).pathname.replace(/\/+$/, '')}/pax/history`
    );
  }
  for (const field of Object.keys(history)) {
    const incomplete: Record<string, unknown> = { ...history };
    delete incomplete[field];
    fetchStub.mockResolvedValueOnce(Response.json(incomplete));
    await expectSourceFailure(
      await paxGet(requestFor(routes[0]), {
        params: Promise.resolve({ path: ['history'] }),
      })
    );
  }
  for (const malformed of [
    { s: 'no_data' },
    { ...history, v: [] },
    { ...history, c: ['1.2', '1.3'] },
    { ...history, s: 'error', message: sourceBase },
  ]) {
    fetchStub.mockResolvedValueOnce(Response.json(malformed));
    await expectSourceFailure(
      await paxGet(requestFor(routes[0]), {
        params: Promise.resolve({ path: ['history'] }),
      })
    );
  }
  fetchStub.mockClear();
  const invalid = await cvGet(requestFor(routes[2]), {
    params: Promise.resolve({ path: ['..', 'history'] }),
  });
  expect(invalid.status).toBe(400);
  const excessive = await paxGet(requestFor(routes[0], `?symbol=${'P'.repeat(257)}`), {
    params: Promise.resolve({ path: ['history'] }),
  });
  expect(excessive.status).toBe(400);
  expect(fetchStub).not.toHaveBeenCalled();
}

async function market_price_route_answers_the_price_keys_of_the_client() {
  configureSource();
  const fetchStub = vi.fn<typeof fetch>(async () => Response.json(price));
  vi.stubGlobal('fetch', fetchStub);
  const response = await priceGet(requestFor(routes[3]), {
    params: Promise.resolve({ path: ['pax', 'price'] }),
  });
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual(price);
  expect(String(fetchStub.mock.calls[0][0])).toBe(`${sourceBase}/pax/price?symbol=PAX`);
  for (const field of Object.keys(price)) {
    const incomplete: Record<string, unknown> = { ...price };
    delete incomplete[field];
    fetchStub.mockResolvedValueOnce(Response.json(incomplete));
    await expectSourceFailure(
      await priceGet(requestFor(routes[3]), {
        params: Promise.resolve({ path: ['pax', 'price'] }),
      })
    );
  }
  for (const malformed of [
    { error: 'No price data available' },
    { ...price, price: '1.3' },
    { ...price, high: null },
    { ...price, symbol: sourceBase },
    { ...price, timestamp: sourceKey },
  ]) {
    fetchStub.mockResolvedValueOnce(Response.json(malformed));
    await expectSourceFailure(
      await priceGet(requestFor(routes[3]), {
        params: Promise.resolve({ path: ['pax', 'price'] }),
      })
    );
  }
}

function market_routes_hold_no_address_literal() {
  for (const filename of [
    '../candle/pax/[...path]/route.ts',
    '../candle/sid/[...path]/route.ts',
    '../candle/cv/[...path]/route.ts',
    '[...path]/route.ts',
    'upstream.ts',
  ]) {
    const source = readFileSync(path.resolve(__dirname, filename), 'utf8');
    expect(source).not.toMatch(/[a-z][a-z0-9+.-]*:\/\//i);
  }
}

test(
  market_routes_answer_503_with_a_named_code_when_the_base_is_unset.name,
  market_routes_answer_503_with_a_named_code_when_the_base_is_unset
);
test(
  market_routes_send_the_key_only_to_the_configured_base.name,
  market_routes_send_the_key_only_to_the_configured_base
);
test(
  market_routes_keep_path_and_query_of_a_history_read.name,
  market_routes_keep_path_and_query_of_a_history_read
);
test(
  market_price_route_answers_the_price_keys_of_the_client.name,
  market_price_route_answers_the_price_keys_of_the_client
);
test(market_routes_hold_no_address_literal.name, market_routes_hold_no_address_literal);
