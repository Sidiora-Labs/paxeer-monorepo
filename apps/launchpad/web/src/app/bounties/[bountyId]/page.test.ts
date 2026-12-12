import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { metadata as notFoundMetadata } from './not-found';

const ORIGIN = 'http://127.0.0.1:18082';
const UNKNOWN = '6f1c2d3e-4a5b-4c6d-8e7f-0a1b2c3d4e5f';
const NOT_FOUND = { code: 'NOT_FOUND', message: 'NOT_FOUND', requestId: '0f0e2a8e-5b3c-4d8a-9a1e-2c6d7b8f9a01', retryable: false, retryAfterMs: null, fieldErrors: [], details: null };

const jar = vi.hoisted(() => ({ names: new Set<string>() }));
vi.mock('next/headers', () => ({ cookies: async () => ({ has: (name: string) => jar.names.has(name) }) }));
vi.mock('@/core/backend-origins', async importOriginal => ({
  ...(await importOriginal<object>()),
  backendConfiguration: () => ({ origins: { data: ORIGIN, gateway: ORIGIN, metadata: ORIGIN, pnl: ORIGIN, stats: null, livestream: null, stream: 'ws://127.0.0.1:18082', privateApi: null, privateStream: null }, problems: [] }),
}));

const route = await import('./page');

let requests: string[] = [];
function answer(status: number, body: unknown): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    requests.push(String(input instanceof Request ? input.url : input));
    return new Response(body === null ? '' : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;
}

/** What the route's metadata decides before any of the page is sent. */
async function metadataOutcome(bountyId: string): Promise<'404' | 'page'> {
  try {
    await route.generateMetadata({ params: Promise.resolve({ bountyId }) });
    return 'page';
  } catch (error) {
    if ((error as { digest?: string }).digest === 'NEXT_HTTP_ERROR_FALLBACK;404') return '404';
    throw error;
  }
}

beforeEach(() => { requests = []; jar.names.clear(); });
afterEach(() => { vi.unstubAllGlobals(); });

test('unknownBountyAnswers404', async () => {
  expect(typeof route.generateMetadata).toBe('function');
  expect(notFoundMetadata.title).toBe('Bounty not found');

  // Malformed ids are decided without a read.
  vi.stubGlobal('fetch', answer(500, NOT_FOUND));
  for (const id of ['not-a-bounty', 'abc', '6f1c2d3e4a5b4c6d8e7f0a1b2c3d4e5f', '%E0%A4%A']) {
    expect(await metadataOutcome(id), id).toBe('404');
  }
  expect(requests).toHaveLength(0);

  // An id the public read does not know is decided in the metadata, with one read.
  vi.stubGlobal('fetch', answer(404, NOT_FOUND));
  expect(await metadataOutcome(UNKNOWN)).toBe('404');
  expect(requests).toEqual([`${ORIGIN}/v2/bounties/${UNKNOWN}`]);

  // A visitor with a session reaches the page, where the signed-in read decides (drafts).
  requests = []; jar.names.add('__Host-kindle_access');
  expect(await metadataOutcome(UNKNOWN)).toBe('page');
  expect(requests).toHaveLength(0);

  // A read that is not served or fails is not a missing bounty.
  jar.names.clear();
  vi.stubGlobal('fetch', answer(404, null));
  expect(await metadataOutcome(UNKNOWN)).toBe('page');
  vi.stubGlobal('fetch', answer(503, null));
  expect(await metadataOutcome(UNKNOWN)).toBe('page');
});

const KNOWN = '0b7c1d2e-3f4a-4b5c-8d6e-7f8091a2b3c4';
const TEMPLATE = /template: '([^']+)'/.exec(readFileSync(new URL('../../layout.tsx', import.meta.url), 'utf8'))![1];

function bountyRead(title: string, overrides: Record<string, unknown> = {}) {
  return {
    data: { bounty: { bountyId: KNOWN, title, description: 'Explain the fee strategy', creatorWallet: '0x1111111111111111111111111111111111111111', assetAddress: '0x2222222222222222222222222222222222222222', budgetRaw: '250000000', poolAddress: null, state: 'open' } },
    generatedAt: '2026-12-11T00:00:00.000Z', nextCursor: null, quality: 'complete', requestId: '0f0e2a8e-5b3c-4d8a-9a1e-2c6d7b8f9a02', revision: null, watermark: null, ...overrides,
  };
}

/** The document title a known id gets: the route's title in the root layout's template. */
async function documentTitle(bountyId: string): Promise<string> {
  const metadata = await route.generateMetadata({ params: Promise.resolve({ bountyId }) });
  return TEMPLATE.replace('%s', String(metadata.title));
}

test('bountyTitleNamesTheBounty', async () => {
  vi.stubGlobal('fetch', answer(200, bountyRead('Write a thread about the fee strategy')));
  expect(await documentTitle(KNOWN)).toBe('Write a thread about the fee strategy | Sidiora Launch');
  // The read the metadata already makes; nothing more.
  expect(requests).toEqual([`${ORIGIN}/v2/bounties/${KNOWN}`]);

  // A long title is cut to 60 characters on a word boundary, with an ellipsis.
  const long = 'Record a walkthrough of the launch flow for first time creators on mobile and desktop';
  vi.stubGlobal('fetch', answer(200, bountyRead(long)));
  const cut = (await route.generateMetadata({ params: Promise.resolve({ bountyId: KNOWN }) })).title as string;
  expect(cut).toBe('Record a walkthrough of the launch flow for first time…');
  expect(cut.length).toBeLessThanOrEqual(60);
  expect(long.startsWith(cut.slice(0, -1))).toBe(true);
  expect(long[cut.length - 1]).toBe(' ');

  // A single word longer than the limit is cut at the limit.
  vi.stubGlobal('fetch', answer(200, bountyRead('x'.repeat(100))));
  expect((await route.generateMetadata({ params: Promise.resolve({ bountyId: KNOWN }) })).title).toBe(`${'x'.repeat(59)}…`);

  // Control and direction characters and runs of white space do not reach the tab.
  vi.stubGlobal('fetch', answer(200, bountyRead('  Meme\u202E   contest\u0007 \n week 2 ')));
  expect(await documentTitle(KNOWN)).toBe('Meme contest week 2 | Sidiora Launch');
});

test('bountyTitleSurvivesAFailedRead', async () => {
  const outcomes: Array<[string, typeof fetch]> = [
    ['not served', answer(404, null)],
    ['unavailable', answer(503, null)],
    ['failed', answer(500, { ...NOT_FOUND, code: 'UNEXPECTED_FAILURE', message: 'UNEXPECTED_FAILURE' })],
    ['unreadable', answer(200, { data: null })],
    ['quarantined', answer(200, bountyRead('Write a thread', { quality: 'quarantined' }))],
    ['another bounty', answer(200, bountyRead('Write a thread', { data: { bounty: { ...bountyRead('').data.bounty, bountyId: UNKNOWN, title: 'Write a thread' } } }))],
    ['blank title', answer(200, bountyRead(' \u202E '))],
    ['unreachable', (async () => { throw new TypeError('fetch failed'); }) as typeof fetch],
  ];
  for (const [name, fetcher] of outcomes) {
    vi.stubGlobal('fetch', fetcher);
    expect(await documentTitle(KNOWN), name).toBe('Bounty | Sidiora Launch');
  }

  // A visitor with a session is not read for (drafts): the generic title, never "not found".
  vi.stubGlobal('fetch', answer(200, bountyRead('Write a thread')));
  requests = []; jar.names.add('__Host-kindle_refresh');
  expect(await documentTitle(KNOWN)).toBe('Bounty | Sidiora Launch');
  expect(requests).toHaveLength(0);
});
