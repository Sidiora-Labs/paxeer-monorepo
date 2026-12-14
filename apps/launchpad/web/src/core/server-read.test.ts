import { afterEach, expect, test, vi } from 'vitest';
import { serverRead } from './server-read';
import { marketRetryPolicy } from './cache-policy';
import { rateLimitDelay } from './retry-pace';

const incoming = new Headers();
vi.mock('next/headers', () => ({ headers: async () => incoming }));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

test('only an opted-in edge can supply the last valid address', async () => {
  const received: Headers[] = [];
  vi.stubGlobal('fetch', async (_: string, init: RequestInit) => {
    received.push(new Headers(init.headers));
    return new Response();
  });
  const read = () => serverRead('https://api.example.test', { headers: { accept: 'application/json' } });
  vi.stubEnv('WEB_TRUST_PROXY', 'false');
  incoming.set('x-forwarded-for', '192.0.2.5');
  await read();
  vi.stubEnv('WEB_TRUST_PROXY', 'true');
  incoming.set('cookie', 'private');
  for (const value of ['192.0.2.5, invalid', 'fe80::1%eth0', '192.0.2.5, 2001:db8::1', '192.0.2.6']) {
    incoming.set('x-forwarded-for', value);
    await read();
  }
  expect(received.map(h => h.get('x-forwarded-for'))).toEqual([null, null, null, '2001:db8::1', '192.0.2.6']);
  expect(received.every(h => !h.has('cookie') && h.get('accept') === 'application/json')).toBe(true);
});

test('server renders stop on 429 while browsers preserve the stated wait', () => {
  const error = Object.assign(new Error(), { status: 429 });
  vi.stubGlobal('window', undefined);
  expect(marketRetryPolicy.retry(0, error)).toBe(false);
  expect(rateLimitDelay(error)).toBe(1000);
  vi.stubGlobal('window', {});
  expect(marketRetryPolicy.retry(0, error)).toBe(true);
  expect(rateLimitDelay({ status: 429, retryAfterMs: 23000 })).toBe(23000);
  expect(rateLimitDelay({ status: 429, retryable: false })).toBeNull();
});
