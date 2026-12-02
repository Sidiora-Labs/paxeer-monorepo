import { NextRequest } from 'next/server';
import { afterEach, expect, test, vi } from 'vitest';

const settings = [
  'S3_ENDPOINT_URL',
  'S3_ACCESS_KEY_ID',
  'S3_SECRET_ACCESS_KEY',
  'S3_BUCKET',
] as const;

afterEach(() => {
  vi.unstubAllEnvs();
});

async function store_unset_answers_404_with_a_day_of_caching() {
  for (const name of settings) vi.stubEnv(name, undefined);
  const { GET } = await import('./[address]/route');
  const address = `0x${'a'.repeat(40)}`;
  for (let count = 0; count < 2; count++) {
    const response = await GET(
      new NextRequest(`https://wallet.invalid/wallet/api/token-icon/${address}/`),
      { params: Promise.resolve({ address }) }
    );
    expect(response.status).toBe(404);
    expect(response.headers.get('cache-control')).toBe('public, max-age=86400');
    expect(await response.json()).toEqual({
      error: { code: 'TOKEN_ICON_NOT_FOUND', message: 'Token icon was not found' },
    });
  }
}

test(
  store_unset_answers_404_with_a_day_of_caching.name,
  store_unset_answers_404_with_a_day_of_caching
);
