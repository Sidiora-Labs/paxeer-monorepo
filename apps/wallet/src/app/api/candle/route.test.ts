import { readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test } from 'vitest';
import { GET } from './[...path]/route';

function wallet_charts_use_market_specific_candle_routes() {
  const client = readFileSync(path.resolve(__dirname, '../../../lib/api.ts'), 'utf8');
  const routes = [...client.matchAll(/\/wallet\/api\/candle\/([^\s`'"?]+)/g)].map(
    (match) => match[1]
  );
  expect(routes).toContain('pax/history');
  expect(routes).toContain('sid/history');
  expect(routes).toContain('cv/${cvSymbol}/history');
  expect(routes.every((route) => /^(pax|sid|cv)\//.test(route))).toBe(true);
}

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
test(
  wallet_charts_use_market_specific_candle_routes.name,
  wallet_charts_use_market_specific_candle_routes
);
