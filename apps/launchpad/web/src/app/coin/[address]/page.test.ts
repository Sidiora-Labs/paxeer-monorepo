import { readFileSync } from 'node:fs';
import { beforeEach, expect, test, vi } from 'vitest';

const POOL = '0x00000000000000000000000000000000000c0105';
const TOKEN = '0x00000000000000000000000000000000000a0105';
const TEMPLATE = /template: '([^']+)'/.exec(readFileSync(new URL('../../layout.tsx', import.meta.url), 'utf8'))![1];

const resolver = vi.hoisted(() => ({ resolvePoolSnapshot: vi.fn() }));
vi.mock('@/core/market/pool-resolver', async importOriginal => ({ ...(await importOriginal<object>()), resolvePoolSnapshot: resolver.resolvePoolSnapshot }));

const { generateMetadata } = await import('./page');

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

beforeEach(() => { resolver.resolvePoolSnapshot.mockReset(); });

test('coinTitleNamesTheCoin', async () => {
  resolver.resolvePoolSnapshot.mockResolvedValue(snapshot({ name: 'Moon Cat', symbol: 'MCAT' }));
  expect(await titleFor(POOL.toUpperCase().replace('0X', '0x'))).toBe('Moon Cat (MCAT) | Sidiora Launch');
  expect(resolver.resolvePoolSnapshot).toHaveBeenCalledTimes(1);
  expect(resolver.resolvePoolSnapshot.mock.calls[0][0]).toBe(POOL);

  // Text controls in coin names do not reach the document title.
  resolver.resolvePoolSnapshot.mockResolvedValue(snapshot({ name: 'Moon\u202E Cat', symbol: 'MC\u0007AT' }));
  expect(await titleFor(POOL)).toBe('Moon Cat (MCAT) | Sidiora Launch');

  // A coin that cannot be read keeps the present title.
  resolver.resolvePoolSnapshot.mockRejectedValue(new Error('unreachable'));
  expect(await titleFor(POOL)).toBe('Coin market | Sidiora Launch');
  resolver.resolvePoolSnapshot.mockResolvedValue(snapshot(null));
  expect(await titleFor(POOL)).toBe('Coin market | Sidiora Launch');

  // A malformed address reads nothing.
  resolver.resolvePoolSnapshot.mockClear();
  expect(await titleFor('not-a-coin')).toBe('Coin market | Sidiora Launch');
  expect(resolver.resolvePoolSnapshot).not.toHaveBeenCalled();
});
