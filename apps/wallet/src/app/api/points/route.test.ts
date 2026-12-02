import { NextRequest } from 'next/server';
import { afterEach, expect, test, vi } from 'vitest';
import { GET } from './balance/[address]/route';

afterEach(() => vi.unstubAllEnvs());

async function points_route_reports_an_unconfigured_service_without_caching() {
  vi.stubEnv('POINTS_API_ORIGIN', undefined);
  const address = `0x${'1'.repeat(40)}`;
  const response = await GET(
    new NextRequest(`https://wallet.invalid/wallet/api/points/balance/${address}/`),
    { params: Promise.resolve({ address }) }
  );
  expect(response.status).toBe(503);
  expect(response.headers.get('cache-control')).toBe('no-store');
  expect(await response.json()).toEqual({
    error: { code: 'points_service_not_configured', message: 'Points service is not configured' },
  });
}

test(
  points_route_reports_an_unconfigured_service_without_caching.name,
  points_route_reports_an_unconfigured_service_without_caching
);
