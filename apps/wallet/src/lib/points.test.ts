import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { NextRequest } from 'next/server';
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { GET } from '@/app/api/points/balance/[address]/route';
import { fetchPointsBalance } from './points';

const ADDRESS = `0x${'ab'.repeat(20)}`;
const nativeFetch = globalThis.fetch;
let server: Server;
let origin: string;
let body: string;
let status: number;
let requests: string[];

beforeAll(async () => {
  server = createServer(async (request, response) => {
    const url = new URL(request.url!, origin);
    requests.push(url.pathname);
    if (url.pathname === `/points/balance/${ADDRESS}`) {
      response.writeHead(status, { 'Content-Type': 'application/json' });
      response.end(body);
      return;
    }
    if (url.pathname === `/wallet/api/points/balance/${ADDRESS}/`) {
      const result = await GET(new NextRequest(url), {
        params: Promise.resolve({ address: ADDRESS }),
      });
      response.writeHead(result.status, Object.fromEntries(result.headers));
      response.end(await result.text());
      return;
    }
    response.writeHead(404);
    response.end();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

beforeEach(() => {
  body = JSON.stringify({ found: true, balance: { available: 1234.5, pending: 25 } });
  status = 200;
  requests = [];
  vi.stubEnv('POINTS_API_ORIGIN', origin);
  vi.stubGlobal('fetch', (input: Parameters<typeof fetch>[0], init?: RequestInit) =>
    nativeFetch(typeof input === 'string' ? new URL(input, origin) : input, init)
  );
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

afterAll(async () => {
  await new Promise<void>((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
    server.closeAllConnections();
  });
});

test('reads available points through the wallet route for a normalized address', async () => {
  expect(await fetchPointsBalance(`0x${'AB'.repeat(20)}`)).toBe(1234.5);
  expect(requests).toEqual([
    `/wallet/api/points/balance/${ADDRESS}/`,
    `/points/balance/${ADDRESS}`,
  ]);
});

test.each([0, '0', 42, '42', '12.5'])('reads a scalar balance of %s', async (balance) => {
  body = JSON.stringify({ balance });
  expect(await fetchPointsBalance(ADDRESS)).toBe(Number(balance));
});

test('keeps an answered zero balance', async () => {
  body = JSON.stringify({ found: true, balance: { available: 0 } });
  expect(await fetchPointsBalance(ADDRESS)).toBe(0);
});

test('returns no balance when the service is unset without contacting an upstream', async () => {
  vi.stubEnv('POINTS_API_ORIGIN', undefined);
  expect(await fetchPointsBalance(ADDRESS)).toBeNull();
  expect(requests).toEqual([`/wallet/api/points/balance/${ADDRESS}/`]);
});

test.each([404, 500, 503])('hides an unsuccessful service response (%s)', async (code) => {
  status = code;
  expect(await fetchPointsBalance(ADDRESS)).toBeNull();
  expect(requests).toHaveLength(2);
});

test.each([
  null,
  {},
  { found: false, balance: null },
  { found: false, balance: { available: 99 } },
  { error: 'unavailable', balance: 99 },
  { balance: null },
  { balance: {} },
  { balance: { pending: 10 } },
  { balance: { available: -1 } },
  { balance: true },
  { balance: '' },
  { balance: ' ' },
  { balance: '0x10' },
  { balance: 'Infinity' },
  { balance: 'not a balance' },
])('does not turn a missing or invalid balance into points: %j', async (answer) => {
  body = JSON.stringify(answer);
  expect(await fetchPointsBalance(ADDRESS)).toBeNull();
});

test.each(['not json', '{"balance":1e400}'])('hides an invalid answer: %s', async (answer) => {
  body = answer;
  expect(await fetchPointsBalance(ADDRESS)).toBeNull();
});

test('hides a failed connection', async () => {
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Connection failed')));
  expect(await fetchPointsBalance(ADDRESS)).toBeNull();
});

test('does not contact the points route after cancellation', async () => {
  const controller = new AbortController();
  controller.abort();
  expect(await fetchPointsBalance(ADDRESS, controller.signal)).toBeNull();
  expect(requests).toEqual([]);
});

test('does not start a read that has already been cancelled', async () => {
  const fetcher = vi.fn<typeof fetch>();
  vi.stubGlobal('fetch', fetcher);
  const controller = new AbortController();
  controller.abort();
  expect(await fetchPointsBalance(ADDRESS, controller.signal)).toBeNull();
  expect(fetcher).not.toHaveBeenCalled();
});

test('discards a balance if cancellation occurs while reading the response body', async () => {
  const controller = new AbortController();
  let finishBody!: (body: unknown) => void;
  let bodyStarted!: () => void;
  const started = new Promise<void>((resolve) => {
    bodyStarted = resolve;
  });
  const response = Response.json({ balance: 42 });
  vi.spyOn(response, 'json').mockImplementation(() => {
    bodyStarted();
    return new Promise((resolve) => {
      finishBody = resolve;
    });
  });
  vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(response));
  const reading = fetchPointsBalance(ADDRESS, controller.signal);
  await started;
  controller.abort();
  finishBody({ balance: 42 });
  expect(await reading).toBeNull();
});

test.each(['', '0x123', '../balance', `0x${'g'.repeat(40)}`])(
  'does not request points for an invalid address: %s',
  async (address) => {
    expect(await fetchPointsBalance(address)).toBeNull();
    expect(requests).toEqual([]);
  }
);
