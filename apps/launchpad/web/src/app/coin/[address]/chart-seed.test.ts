import { afterEach, expect, test, vi } from 'vitest';
import { readChartSeed } from './chart-seed';

const pool = '0x2f504f623005992800b5bd48cf0e7169b0299d28';
const originalUpstream = process.env.WEB_API_UPSTREAM;

afterEach(() => {
  if (originalUpstream === undefined) delete process.env.WEB_API_UPSTREAM;
  else process.env.WEB_API_UPSTREAM = originalUpstream;
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

test('starts the candle request before pool identity resolves', async () => {
  process.env.WEB_API_UPSTREAM = 'https://api.example.test';
  const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 404 }));

  void readChartSeed(pool);
  await Promise.resolve();
  expect(fetch).toHaveBeenCalled();
  expect(String(fetch.mock.calls[0]?.[0])).toContain(`/v2/pools/${pool}/candles`);
});
