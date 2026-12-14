import { expect, test } from 'vitest';
import { rateLimitDelay } from '@/core/retry-pace';
import { PoolNotFoundError, PoolUnavailableError } from './pool-resolver';
import { launchRetryDelay } from './use-pool-snapshot';

test.each([new PoolNotFoundError('pool'), new PoolUnavailableError('IF_POOL_DETAIL', 503),
  new TypeError('fetch failed'), { status: 429 }])('launch misses back off from the hydrated error and stop at 30 seconds (%s)', error => {
  expect(launchRetryDelay(0, 100, 0, error, 100)).toBe(310);
  expect(launchRetryDelay(0, 100, 0, error, 300)).toBe(110);
  expect(launchRetryDelay(0, 500, 2, error, 500)).toBe(620);
  expect(launchRetryDelay(0, 22000, 7, error, 22000)).toBe(8000);
  expect(launchRetryDelay(0, 22001, 7, error, 22001)).toBe(false);
  expect(launchRetryDelay(0, 100, 0, error, 30000)).toBe(false);
});

test('a bare limit uses a short resource wait and an explicit deadline is respected', () => {
  expect(rateLimitDelay({ status: 429 })).toBe(1000);
  const error = { status: 429, retryAfterMs: 60000 };
  expect(rateLimitDelay(error)).toBe(60000);
  expect(launchRetryDelay(0, 1, 1, error, 1)).toBe(false);
});
