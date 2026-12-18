import { chartEntry, chartLoader } from './widgets/trading/chart-scripts';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { NextRequest } from 'next/server';
import { afterEach, expect, test, vi } from 'vitest';
import * as middlewareModule from './middleware';

const { middleware } = middlewareModule;

const LOWER = '0x00000000000000000000000000000000000c0105';
const MIXED = '0x00000000000000000000000000000000000C0105';
const UPPER = '0x00000000000000000000000000000000000C0105'.toUpperCase().replace('0X', '0x');
const BOUNTY = '6f1c2d3e-4a5b-4c6d-8e7f-0a1b2c3d4e5f';
const MALFORMED_ADDRESSES = [
  'not-an-address', 'abc', '0x', '0x123', `${LOWER}0`, LOWER.slice(0, -1), LOWER.replace('0x', '0X'),
  LOWER.replace(/.$/, 'g'), LOWER.slice(2), `${LOWER}%20`, '%E0%A4%A',
];
const MALFORMED_BOUNTIES = ['not-a-bounty', 'abc', '6f1c2d3e4a5b4c6d8e7f0a1b2c3d4e5f', `${BOUNTY}0`, '%E0%A4%A', LOWER];

afterEach(() => { vi.unstubAllGlobals(); });

const call = (path: string, init?: ConstructorParameters<typeof NextRequest>[1]) => middleware(new NextRequest(`https://launchpad.example.test${path}`, init));

/** A not-found answer: the product's not-found page as the body, status 404, the usual headers. */
function expectNotFound(response: Response, path: string) {
  expect(response.status, path).toBe(404);
  expect(new URL(response.headers.get('x-middleware-rewrite') ?? '', 'https://x').pathname, path).toBe('/_not-found');
  expect(response.headers.get('Location'), path).toBeNull();
  expect(response.headers.get('Content-Security-Policy'), path).toContain("default-src 'self'");
  expect(response.headers.get('X-Content-Type-Options'), path).toBe('nosniff');
}

function expectPassThrough(response: Response, path: string) {
  expect(response.status, path).toBe(200);
  expect(response.headers.get('x-middleware-next'), path).toBe('1');
  expect(response.headers.get('x-middleware-rewrite'), path).toBeNull();
  expect(response.headers.get('Location'), path).toBeNull();
}

test('middlewareAnswers404ForMalformedAddress', async () => {
  const fetches = vi.fn(async () => new Response('{}', { status: 500 }));
  vi.stubGlobal('fetch', fetches);
  const addressRoutes = [(a: string) => `/coin/${a}`, (a: string) => `/profile/${a}`, (a: string) => `/token/${a}`, (a: string) => `/tokens/${a}/metadata`];

  // Malformed: answered 404 from the URL alone.
  for (const route of addressRoutes) {
    for (const address of MALFORMED_ADDRESSES) expectNotFound(await call(route(address)), route(address));
  }
  for (const id of MALFORMED_BOUNTIES) expectNotFound(await call(`/bounties/${id}`), `/bounties/${id}`);

  // Well-formed: untouched, in any letter case (no redirect to lower case on these routes today).
  for (const address of [LOWER, MIXED, UPPER]) {
    for (const path of [`/coin/${address}`, `/profile/${address}`, `/tokens/${address}/metadata`]) expectPassThrough(await call(path), path);
  }
  for (const id of [BOUNTY, BOUNTY.toUpperCase(), encodeURIComponent(BOUNTY)]) expectPassThrough(await call(`/bounties/${id}`), `/bounties/${id}`);
  // An address percent-encoded in the URL is the address the page receives.
  expectPassThrough(await call(`/coin/%30x${LOWER.slice(2)}`), 'encoded');
  expect(fetches).not.toHaveBeenCalled();

  // Every route handled before behaves as before.
  for (const address of [LOWER, MIXED]) {
    const legacy = await call(`/token/${address}`);
    expect(legacy.status).toBe(307);
    expect(legacy.headers.get('Location')).toBe(`https://launchpad.example.test/coin/${LOWER}`);
  }
  expect((await call('/new')).headers.get('Location')).toBe('https://launchpad.example.test/explore?preset=new');
  expect((await call('/r/friend')).headers.get('Location')).toBe('https://launchpad.example.test/?ref=friend');
  expect((await call('/r/friend?cardId=card-1')).headers.get('Location')).toBe('https://launchpad.example.test/pnl/card-1?ref=friend');
  for (const path of ['/', '/explore', '/coin', '/bounties', '/profile', '/llms.txt', `/coin/${LOWER}/extra`]) expectPassThrough(await call(path), path);
  const chart = await call('/charting_library/charting_library.js');
  expectPassThrough(chart, 'chart');
  expect(chart.headers.get('Content-Security-Policy')).toContain("'unsafe-eval'");

  // A public card the share service does not know keeps its 404 pass-through; a failed read stays 200.
  vi.stubGlobal('fetch', async () => new Response('{}', { status: 404 }));
  const card = '/pnl/0c4f2b1a-7d3e-4f5a-9b8c-1d2e3f4a5b6c';
  const missingCard = await call(card);
  expect(missingCard.status).toBe(404);
  expect(missingCard.headers.get('x-middleware-next')).toBe('1');
  expect(missingCard.headers.get('x-middleware-rewrite')).toBeNull();
  vi.stubGlobal('fetch', async () => { throw new TypeError('fetch failed'); });
  expectPassThrough(await call(card), card);
});

test('middlewarePassesTheCreateBountyPage', async () => {
  const fetches = vi.fn(async () => new Response('{}', { status: 500 }));
  vi.stubGlobal('fetch', fetches);
  const response = await call('/bounties/new');
  expectPassThrough(response, '/bounties/new');
  expect(response.headers.get('Content-Security-Policy')).toContain("default-src 'self'");
  expect(fetches).not.toHaveBeenCalled();
});

/** A checked route as the middleware declares it: `/<folder>/*<rest>`, `*` the checked segment, and its static siblings. */
type CheckedRoute = { pattern: string; staticSegments: readonly string[] };

test('middlewareKnowsEveryStaticSiblingOfACheckedRoute', async () => {
  const fetches = vi.fn(async () => new Response('{}', { status: 500 }));
  vi.stubGlobal('fetch', fetches);
  const app = join(__dirname, 'app');
  // The checked routes the 404 test exercises: `*` is the checked segment.
  const patterns = ['/bounties/*', '/coin/*', '/profile/*', '/token/*', '/tokens/*/metadata'];
  const found = new Map<string, string[]>();
  for (const pattern of patterns) {
    const [folder, rest] = pattern.slice(1).split('/*');
    const dir = join(app, folder);
    expect(existsSync(dir), dir).toBe(true);
    // Real sub-folders beside the dynamic one (not in square brackets) that are pages at the checked depth.
    const pages = readdirSync(dir, { withFileTypes: true })
      .filter(entry => entry.isDirectory() && !entry.name.startsWith('['))
      .filter(entry => ['page.tsx', 'page.ts', 'page.jsx', 'page.js'].some(file => existsSync(join(dir, entry.name, rest, file))))
      .map(entry => entry.name)
      .sort();
    found.set(pattern, pages);
    for (const page of pages) {
      const path = pattern.replace('*', page);
      expectPassThrough(await call(path), path);
    }
  }
  // The middleware's own list names every checked route and exactly its static pages.
  const routes = (middlewareModule as { CHECKED_ROUTES?: readonly CheckedRoute[] }).CHECKED_ROUTES ?? [];
  expect(routes.map(route => route.pattern).sort(), 'the middleware lists its checked routes').toEqual(patterns);
  for (const route of routes) expect([...route.staticSegments].sort(), route.pattern).toEqual(found.get(route.pattern));
  // Today the create-bounty page is the one static sibling.
  expect(routes.find(route => route.pattern === '/bounties/*')?.staticSegments).toEqual(['new']);
  expect(fetches).not.toHaveBeenCalled();
});

test('only the versioned chart loader gets immutable caching', async () => {
  expect((await call(chartEntry)).headers.get('Cache-Control')).toBe('public, max-age=31536000, immutable');
  expect((await call(chartLoader)).headers.get('Cache-Control')).toBeNull();
  expect((await call(chartLoader + '?v=old')).headers.get('Cache-Control')).toBeNull();
});
