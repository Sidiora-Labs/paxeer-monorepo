import { afterEach, expect, test, vi } from 'vitest';
import { GET } from './route';

const SHA = 'f791ad00a3b5663bd4dc1954ed7c8715e9ff50f7';

afterEach(() => {
  vi.unstubAllEnvs();
});

async function health() {
  const response = GET();
  expect(response.status).toBe(200);
  expect(response.headers.get('Cache-Control')).toBe('no-store');
  return (await response.json()) as Record<string, unknown>;
}

test('health reports the commit the web was built from', async () => {
  vi.stubEnv('NEXT_PUBLIC_BUILD_COMMIT', SHA);
  expect(await health()).toEqual({ status: 'ok', commit: SHA });
});

test.each([
  ['unset', undefined],
  ['empty', ''],
  ['short', 'f791ad0'],
  ['not hex', 'z791ad00a3b5663bd4dc1954ed7c8715e9ff50f7'],
])('health reports an unknown commit when the build commit is %s', async (_name, value) => {
  vi.stubEnv('NEXT_PUBLIC_BUILD_COMMIT', value);
  expect(await health()).toEqual({ status: 'ok', commit: 'unknown' });
});
