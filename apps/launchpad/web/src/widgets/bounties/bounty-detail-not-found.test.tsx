// @vitest-environment jsdom
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { SdkClient } from '@kindle/sdk';
import { afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { GatewayClientContext } from '@/core/market/client';

const ORIGIN = 'http://127.0.0.1:18082';
const UNKNOWN = '6f1c2d3e-4a5b-4c6d-8e7f-0a1b2c3d4e5f';
const NOT_FOUND = { code: 'NOT_FOUND', message: 'NOT_FOUND', requestId: '0f0e2a8e-5b3c-4d8a-9a1e-2c6d7b8f9a01', retryable: false, retryAfterMs: null, fieldErrors: [], details: null };

const navigation = vi.hoisted(() => ({ notFound: vi.fn(() => { throw new Error('NEXT_HTTP_ERROR_FALLBACK;404'); }) }));
const jar = vi.hoisted(() => ({ names: new Set<string>() }));
vi.mock('next/navigation', async importOriginal => ({ ...(await importOriginal<object>()), notFound: navigation.notFound }));
vi.mock('next/headers', () => ({ cookies: async () => ({ has: (name: string) => jar.names.has(name) }) }));
vi.mock('@/core/backend-origins', async importOriginal => ({
  ...(await importOriginal<object>()),
  backendConfiguration: () => ({ origins: { data: ORIGIN, gateway: ORIGIN, metadata: ORIGIN, pnl: ORIGIN, stats: null, livestream: null, stream: 'ws://127.0.0.1:18082', privateApi: null, privateStream: null }, problems: [] }),
}));

const { BountyDetail } = await import('./bounty-detail');
const { default: BountyPage } = await import('@/app/bounties/[bountyId]/page');

type Request = { url: string; method: string };
let requests: Request[] = [];
function answer(status: number, body: unknown) {
  return async (input: RequestInfo | URL, init?: RequestInit) => {
    requests.push({ url: String(input instanceof Request ? input.url : input), method: init?.method ?? 'GET' });
    return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  };
}

let host: HTMLDivElement;
let root: Root | null = null;
let queries: QueryClient;

beforeAll(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });
beforeEach(() => {
  requests = []; jar.names.clear(); navigation.notFound.mockClear();
  host = document.createElement('div'); document.body.appendChild(host);
  queries = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
});
afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  root = null; host.remove(); queries.clear(); vi.unstubAllGlobals();
});

async function render(node: ReactNode, fetcher: typeof fetch) {
  const client = new SdkClient({ apiOrigin: ORIGIN, identityOrigin: ORIGIN, mediaOrigin: ORIGIN, streamOrigin: 'ws://127.0.0.1:1', approvedStreamOrigins: ['ws://127.0.0.1:1'], production: false }, fetcher);
  root = createRoot(host);
  await act(async () => root!.render(<QueryClientProvider client={queries}><GatewayClientContext.Provider value={client}>{node}</GatewayClientContext.Provider></QueryClientProvider>));
}
async function settle(check: () => void) {
  await expect.poll(async () => { await act(async () => { await new Promise(done => setTimeout(done, 10)); }); check(); return true; }, { timeout: 4000 }).toBe(true);
}
function expectNotFoundState() {
  expect(host.textContent).toContain('Bounty not found');
  const back = Array.from(host.querySelectorAll('a')).filter(link => link.getAttribute('href') === '/bounties');
  expect(back.length).toBeGreaterThan(0);
  expect(host.textContent).not.toContain('not available yet');
  expect(host.textContent).not.toContain('Check back soon');
  expect(host.textContent).not.toContain("can't load right now");
  expect(Array.from(host.querySelectorAll('button')).some(button => button.textContent?.trim() === 'Try again')).toBe(false);
}
async function pageOutcome(bountyId: string) {
  try {
    await BountyPage({ params: Promise.resolve({ bountyId }) });
    return 'rendered';
  } catch (error) {
    if (error instanceof Error && error.message.includes('404')) return 'not-found';
    throw error;
  }
}

test('unknownBountyIsNotFound', async () => {
  const fetcher = answer(404, NOT_FOUND);
  await render(<BountyDetail bountyId={UNKNOWN} />, fetcher as typeof fetch);
  await settle(() => expect(host.textContent).toContain('Bounty not found'));
  expectNotFoundState();
  expect(requests.some(request => request.url.includes(`/v2/bounties/${UNKNOWN}`))).toBe(true);

  // A signed-out visitor gets an HTTP 404 for an id the public read does not know.
  requests = [];
  vi.stubGlobal('fetch', fetcher);
  expect(await pageOutcome(UNKNOWN)).toBe('not-found');
  expect(navigation.notFound).toHaveBeenCalled();
  expect(requests).toEqual([expect.objectContaining({ url: `${ORIGIN}/v2/bounties/${UNKNOWN}`, method: 'GET' })]);

  // Drafts are hidden from the public read, so a visitor with a session reaches the page and reads it signed in.
  navigation.notFound.mockClear(); requests = []; jar.names.add('__Host-kindle_refresh');
  expect(await pageOutcome(UNKNOWN)).toBe('rendered');
  expect(navigation.notFound).not.toHaveBeenCalled();
  expect(requests).toHaveLength(0);

  // A route that is not served (404 without an error body) is not a missing bounty.
  jar.names.clear();
  vi.stubGlobal('fetch', async () => new Response('', { status: 404 }));
  expect(await pageOutcome(UNKNOWN)).toBe('rendered');
});

test('malformedBountyIdIsNotFound', async () => {
  for (const id of ['abc', 'not-a-bounty-id', '6f1c2d3e4a5b4c6d8e7f0a1b2c3d4e5f']) {
    requests = [];
    const fetcher = answer(500, NOT_FOUND);
    await render(<BountyDetail bountyId={id} />, fetcher as typeof fetch);
    await settle(() => expect(host.textContent, id).toContain('Bounty not found'));
    expectNotFoundState();
    expect(requests, id).toHaveLength(0);
    await act(async () => root!.unmount()); root = null; queries.clear();

    vi.stubGlobal('fetch', fetcher);
    navigation.notFound.mockClear();
    expect(await pageOutcome(id), id).toBe('not-found');
    expect(navigation.notFound, id).toHaveBeenCalled();
    expect(requests, id).toHaveLength(0);
  }
  expect(await pageOutcome('%E0%A4%A')).toBe('not-found');
});
