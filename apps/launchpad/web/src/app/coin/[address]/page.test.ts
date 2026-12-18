import { readFileSync } from 'node:fs';
import { beforeEach, expect, test, vi } from 'vitest';
import { HttpError } from '@kindle/sdk';

const POOL = '0x00000000000000000000000000000000000c0105';
const TOKEN = '0x00000000000000000000000000000000000a0105';
const TEMPLATE = /template: '([^']+)'/.exec(readFileSync(new URL('../../layout.tsx', import.meta.url), 'utf8'))![1];

const resolver = vi.hoisted(() => ({ resolvePoolSnapshot: vi.fn() }));
vi.mock('@/core/market/pool-resolver', async importOriginal => ({ ...(await importOriginal<object>()), resolvePoolSnapshot: resolver.resolvePoolSnapshot }));
/** The request the metadata is resolved for: only its user agent is read. */
const request = vi.hoisted(() => ({ userAgent: '' }));
vi.mock('next/headers', () => ({ headers: async () => new Headers(request.userAgent ? { 'user-agent': request.userAgent } : {}) }));

const { generateMetadata } = await import('./page');
const { PoolNotFoundError, PoolUnavailableError } = await import('@/core/market/pool-resolver');

function snapshot(token: { name: string; symbol: string } | null) {
  return {
    pool: { chainId: '125', poolAddress: POOL, tokenAddress: TOKEN },
    token: token ? { address: TOKEN, ...token } : null,
    metadata: null, stats: null, creator: null, createdAt: null, generatedAt: '2026-12-11T00:00:00.000Z', resolvedBy: 'detail',
    unavailable: { stats: null, metadata: null, registry: null },
  };
}

async function titleFor(address: string): Promise<string> {
  const metadata = await generateMetadata({ params: Promise.resolve({ address }), searchParams: Promise.resolve({}) });
  return TEMPLATE.replace('%s', String(metadata.title));
}

beforeEach(() => { resolver.resolvePoolSnapshot.mockReset(); request.userAgent = ''; });

test('the coin preview uses the published logo and description, retaining inherited images without a logo', async () => {
  const coin = snapshot({ name: 'Moon Cat', symbol: 'MCAT' });
  const props = { params: Promise.resolve({ address: POOL }), searchParams: Promise.resolve({}) };
  resolver.resolvePoolSnapshot.mockResolvedValue({
    ...coin, token: { ...coin.token, logoAssetId: 'published' }, metadata: { description: ' A lunar cat ' },
  });
  const preview = await generateMetadata(props);
  expect(preview.description).toBe('A lunar cat');
  expect(preview.openGraph).toMatchObject({
    title: 'Moon Cat (MCAT)', description: 'A lunar cat',
    images: [{ url: expect.stringContaining(`/logo/${TOKEN}.png`), alt: 'Moon Cat (MCAT)' }],
  });
  resolver.resolvePoolSnapshot.mockResolvedValue(coin);
  expect((await generateMetadata(props)).openGraph).toBeUndefined();
});

test('coinTitleNamesTheCoin', async () => {
  resolver.resolvePoolSnapshot.mockResolvedValue(snapshot({ name: 'Moon Cat', symbol: 'MCAT' }));
  expect(await titleFor(POOL.toUpperCase().replace('0X', '0x'))).toBe('Moon Cat (MCAT) | incipio');
  expect(resolver.resolvePoolSnapshot).toHaveBeenCalledTimes(1);
  expect(resolver.resolvePoolSnapshot.mock.calls[0][0]).toBe(POOL);

  // Text controls in coin names do not reach the document title.
  resolver.resolvePoolSnapshot.mockResolvedValue(snapshot({ name: 'Moon\u202E Cat', symbol: 'MC\u0007AT' }));
  expect(await titleFor(POOL)).toBe('Moon Cat (MCAT) | incipio');

  // A coin that cannot be read keeps the present title.
  resolver.resolvePoolSnapshot.mockRejectedValue(new Error('unreachable'));
  expect(await titleFor(POOL)).toBe('Coin market | incipio');
  resolver.resolvePoolSnapshot.mockResolvedValue(snapshot(null));
  expect(await titleFor(POOL)).toBe('Coin market | incipio');

  // A malformed address reads nothing.
  resolver.resolvePoolSnapshot.mockClear();
  expect(await titleFor('not-a-coin')).toBe('Coin market | incipio');
  expect(resolver.resolvePoolSnapshot).not.toHaveBeenCalled();
});

const BROWSER = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36';
const GOOGLEBOT = 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)';
/** Crawlers this framework version writes the metadata into the document head for (HTML-limited, by user agent). */
const WAITING_CRAWLERS = [
  'Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)',
  'facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)',
  'Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)',
  'Mozilla/5.0 (compatible; Discordbot/2.0; +https://discordapp.com)',
];

/** What the coin metadata decides: a title, or notFound() ('404'). */
async function metadataOutcome(address: string, ua: string): Promise<'404' | string> {
  request.userAgent = ua;
  try {
    const metadata = await generateMetadata({ params: Promise.resolve({ address }), searchParams: Promise.resolve({}) });
    return String(metadata.title);
  } catch (error) {
    if ((error as { digest?: string }).digest === 'NEXT_HTTP_ERROR_FALLBACK;404') return '404';
    throw error;
  }
}

test('unknownCoinIsNotFoundForMetadata', async () => {
  // The pool detail and search both answer that no such coin exists.
  resolver.resolvePoolSnapshot.mockRejectedValue(new PoolNotFoundError(POOL));
  for (const ua of WAITING_CRAWLERS) expect(await metadataOutcome(POOL, ua), ua).toBe('404');
  expect(resolver.resolvePoolSnapshot).toHaveBeenCalledTimes(WAITING_CRAWLERS.length);

  // A client the metadata streams to (a browser; Googlebot in this framework version) gets the page,
  // titled "Coin not found": it shows the not-found state, or the indexing state when the on-chain
  // registry knows the coin.
  for (const ua of [BROWSER, GOOGLEBOT, '']) expect(await metadataOutcome(POOL, ua), ua).toBe('Coin not found');

  // A known coin is titled for every client.
  resolver.resolvePoolSnapshot.mockResolvedValue(snapshot({ name: 'Moon Cat', symbol: 'MCAT' }));
  for (const ua of [...WAITING_CRAWLERS, BROWSER, GOOGLEBOT]) expect(await metadataOutcome(POOL, ua), ua).toBe('Moon Cat (MCAT)');
});

test('failedReadIsNotANotFound', async () => {
  const crawler = WAITING_CRAWLERS[0];
  // The same crawler gets a 404 for an answer that says the coin does not exist ...
  resolver.resolvePoolSnapshot.mockRejectedValue(new PoolNotFoundError(POOL));
  expect(await metadataOutcome(POOL, crawler)).toBe('404');

  // ... and never for a read that failed: not served, refused, timed out, unreachable or unreadable.
  const failures: unknown[] = [
    new PoolUnavailableError('IF_POOL_DETAIL', 503),
    new PoolUnavailableError('IF_SEARCH', null),
    new HttpError(500, undefined, 'UNEXPECTED_FAILURE'),
    new HttpError(503, undefined, 'DEPENDENCY_UNAVAILABLE'),
    new HttpError(429, undefined, 'RATE_LIMITED'),
    new DOMException('The operation was aborted due to timeout', 'TimeoutError'),
    new TypeError('fetch failed'),
    new Error('Pool integrity quarantined'),
  ];
  for (const failure of failures) {
    resolver.resolvePoolSnapshot.mockRejectedValue(failure);
    expect(await metadataOutcome(POOL, crawler), String(failure)).toBe('Coin market');
  }
  // A pool whose token is not resolved yet exists: it is titled generically, not answered 404.
  resolver.resolvePoolSnapshot.mockResolvedValue(snapshot(null));
  expect(await metadataOutcome(POOL, crawler)).toBe('Coin market');
}, 120_000);

test('unknownCoinIsTitledNotFound', async () => {
  // The page's own read says no such coin exists: a client the metadata streams to (a browser) gets
  // "Coin not found" in its tab, as the page says; crawlers that wait for the head still get notFound().
  resolver.resolvePoolSnapshot.mockRejectedValue(new PoolNotFoundError(POOL));
  for (const ua of [BROWSER, GOOGLEBOT, '']) {
    request.userAgent = ua;
    expect(await titleFor(POOL), ua).toBe('Coin not found | incipio');
  }
  for (const ua of WAITING_CRAWLERS) expect(await metadataOutcome(POOL, ua), ua).toBe('404');

  // A failed read keeps the generic title.
  for (const failure of [new PoolUnavailableError('IF_POOL_DETAIL', 503), new TypeError('fetch failed')]) {
    resolver.resolvePoolSnapshot.mockRejectedValue(failure);
    request.userAgent = BROWSER;
    expect(await titleFor(POOL), String(failure)).toBe('Coin market | incipio');
  }
});
