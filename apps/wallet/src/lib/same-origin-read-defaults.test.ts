// @vitest-environment jsdom

import { statSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { PwaConfigError } from '@/pwa/config';

beforeEach(() => {
  vi.resetModules();
  localStorage.clear();
  sessionStorage.clear();
  vi.stubEnv('NEXT_PUBLIC_MARKET_DATA_API', undefined);
  vi.stubEnv('NEXT_PUBLIC_FX_RATES_API', undefined);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  localStorage.clear();
  sessionStorage.clear();
});

function recordPriceReads() {
  const fetcher = vi.fn<typeof fetch>(async () =>
    Response.json({
      symbol: 'PAX',
      price: 1.25,
      timestamp: '2026-01-01T00:00:00Z',
      open: 1,
      high: 2,
      low: 1,
    })
  );
  vi.stubGlobal('fetch', fetcher);
  return fetcher;
}

async function price_read_uses_the_market_route_of_the_app_when_no_base_is_configured() {
  const { fetchPaxPriceLatest, fetchCrossversePrice } = await import('./api');
  const fetcher = recordPriceReads();

  for (const setting of [undefined, '']) {
    vi.stubEnv('NEXT_PUBLIC_MARKET_DATA_API', setting);
    fetcher.mockClear();
    expect((await fetchPaxPriceLatest()).latest).toBe(1.25);
    expect((await fetchCrossversePrice('sol')).latest).toBe(1.25);
    expect(fetcher.mock.calls.map(([url]) => url)).toEqual([
      '/wallet/api/market/pax/price/?symbol=PAX',
      '/wallet/api/market/sol/price/?symbol=SOL',
    ]);
  }
}
test(
  price_read_uses_the_market_route_of_the_app_when_no_base_is_configured.name,
  price_read_uses_the_market_route_of_the_app_when_no_base_is_configured
);

async function price_read_uses_the_configured_base_when_one_is_set() {
  const { fetchPaxPriceLatest, fetchCrossversePrice } = await import('./api');
  const fetcher = recordPriceReads();
  vi.stubEnv('NEXT_PUBLIC_MARKET_DATA_API', 'https://market.example/prices/');

  expect((await fetchPaxPriceLatest()).latest).toBe(1.25);
  expect((await fetchCrossversePrice('sol')).latest).toBe(1.25);
  expect(fetcher.mock.calls.map(([url]) => url)).toEqual([
    'https://market.example/prices/pax/price/?symbol=PAX',
    'https://market.example/prices/sol/price/?symbol=SOL',
  ]);

  for (const setting of ['invalid', 'ftp://market.example/prices']) {
    vi.stubEnv('NEXT_PUBLIC_MARKET_DATA_API', setting);
    fetcher.mockClear();
    await expect(fetchPaxPriceLatest()).rejects.toMatchObject({
      name: PwaConfigError.name,
      variable: 'NEXT_PUBLIC_MARKET_DATA_API',
    });
    await expect(fetchCrossversePrice('sol')).rejects.toMatchObject({
      name: PwaConfigError.name,
      variable: 'NEXT_PUBLIC_MARKET_DATA_API',
    });
    expect(fetcher).not.toHaveBeenCalled();
  }
}
test(
  price_read_uses_the_configured_base_when_one_is_set.name,
  price_read_uses_the_configured_base_when_one_is_set
);

function recordRateRead(currencies: readonly string[]) {
  const rates = Object.fromEntries(
    currencies.map((currency, index) => [currency, currency === 'USD' ? 1 : index + 0.5])
  );
  const fetcher = vi.fn<typeof fetch>(async () => Response.json({ result: 'success', rates }));
  vi.stubGlobal('fetch', fetcher);
  return { fetcher, rates };
}

async function rate_read_uses_the_rate_route_of_the_app_when_no_base_is_configured() {
  for (const setting of [undefined, '']) {
    vi.resetModules();
    vi.stubEnv('NEXT_PUBLIC_FX_RATES_API', setting);
    const { ensureRates, getRate, FIAT_CURRENCIES } = await import('./currency');
    const { fetcher, rates } = recordRateRead(FIAT_CURRENCIES);

    await ensureRates();

    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher.mock.calls[0][0]).toBe('/wallet/api/fx/latest/USD/');
    expect(getRate('EUR')).toBe(rates.EUR);
    expect(getRate('EUR')).toBeGreaterThan(0);
  }
}
test(
  rate_read_uses_the_rate_route_of_the_app_when_no_base_is_configured.name,
  rate_read_uses_the_rate_route_of_the_app_when_no_base_is_configured
);

async function rate_read_uses_the_configured_base_when_one_is_set() {
  vi.stubEnv('NEXT_PUBLIC_FX_RATES_API', 'https://rates.example/fiat/');
  const { ensureRates, getRate, FIAT_CURRENCIES } = await import('./currency');
  const { fetcher, rates } = recordRateRead(FIAT_CURRENCIES);

  await ensureRates();

  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(fetcher.mock.calls[0][0]).toBe('https://rates.example/fiat/latest/USD/');
  expect(getRate('EUR')).toBe(rates.EUR);
  expect(getRate('EUR')).toBeGreaterThan(0);
}
test(
  rate_read_uses_the_configured_base_when_one_is_set.name,
  rate_read_uses_the_configured_base_when_one_is_set
);

async function default_read_bases_name_route_files_of_the_app() {
  const { DEFAULT_MARKET_DATA_BASE } = await import('./api');
  const { DEFAULT_FX_RATES_BASE } = await import('./currency');
  const { PWA_BASE_PATH } = await import('@/pwa/caching');

  for (const [base, suffix] of [
    [DEFAULT_MARKET_DATA_BASE, '[...path]/route.ts'],
    [DEFAULT_FX_RATES_BASE, 'latest/USD/route.ts'],
  ]) {
    expect(base.startsWith(`${PWA_BASE_PATH}/api/`)).toBe(true);
    expect(base.endsWith('/')).toBe(false);
    const route = path.join(__dirname, '../app', base.slice(PWA_BASE_PATH.length), suffix);
    expect(statSync(route).isFile()).toBe(true);
  }
}
test(
  default_read_bases_name_route_files_of_the_app.name,
  default_read_bases_name_route_files_of_the_app
);
