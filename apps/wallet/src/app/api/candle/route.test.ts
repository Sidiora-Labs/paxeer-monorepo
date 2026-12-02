import { expect, test } from 'vitest';
import { GET } from './[...path]/route';

async function retired_candle_route_reports_unavailable_without_caching() {
  const response = await GET();
  expect(response.status).toBe(503);
  expect(response.headers.get('cache-control')).toBe('no-store');
  expect(await response.json()).toEqual({
    error: {
      code: 'CANDLE_UPSTREAM_RETIRED',
      message: 'Candle data is unavailable because its upstream has been retired',
    },
  });
}

test(
  retired_candle_route_reports_unavailable_without_caching.name,
  retired_candle_route_reports_unavailable_without_caching
);
