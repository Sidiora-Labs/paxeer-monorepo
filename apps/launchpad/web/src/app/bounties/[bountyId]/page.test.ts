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
