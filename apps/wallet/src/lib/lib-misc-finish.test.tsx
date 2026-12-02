// @vitest-environment jsdom

import { expect, test } from 'vitest';
import { shortForm } from '@/components/ui/kit-styles';
import { PAXEER_CONFIG, walletApiUrl } from './constants';
import { currencyRatesUrl, DEFAULT_FX_RATES_BASE } from './currency';
import { shortenAddress } from './format';
import { tokenMarketPriceUrl } from './market/price';
import { marketIdentity } from './market/token';
import { rootNetwork, virtualNetwork, VIRTUAL_CHAIN_ID_BASE } from './networks';
import { explorerUrl, openExplorerPath, openExternalUrl } from './security/navigation';
import { PWA_NETWORK_ENV } from '@/pwa/config';

function addresses_use_the_shared_six_and_four_short_form() {
  const address = '0x1234567890abcdef1234567890abcdef1234abcd';
  expect(shortenAddress(address)).toBe('0x1234…abcd');
  expect(shortenAddress(address, 6)).toBe('0x1234…abcd');
  for (const value of ['', '0x1234', '0x12345678901', address, `0x${'a'.repeat(64)}`]) {
    expect(shortenAddress(value)).toBe(shortForm(value));
  }
}

function wallet_api_addresses_end_the_path_before_queries_and_fragments() {
  for (const base of [
    PAXEER_CONFIG.paxscanApi,
    PAXEER_CONFIG.portfolioApiBase,
    PAXEER_CONFIG.blockscoutApiBase,
    PAXEER_CONFIG.indexerApiBase,
    PAXEER_CONFIG.spotApiBase,
    DEFAULT_FX_RATES_BASE,
  ]) {
    for (const suffix of ['', '?limit=20', '?value=a%2Fb#details']) {
      const address = walletApiUrl(`${base}${suffix}`);
      expect(address).toBe(`${base}/${suffix}`);
      expect(walletApiUrl(address)).toBe(address);
      const url = new URL(address, window.location.origin);
      expect(url.pathname.startsWith('/wallet/api/')).toBe(true);
      expect(url.pathname.endsWith('/')).toBe(true);
      expect(url.pathname).not.toContain('//');
    }
    expect(walletApiUrl(`${base}/`, '/latest/USD?value=a%2Fb')).toBe(
      `${base}/latest/USD/?value=a%2Fb`
    );
  }
}

function currency_read_addresses_use_the_shared_url_builder() {
  const variable = PWA_NETWORK_ENV.fxRates;
  const previous = process.env[variable];
  try {
    delete process.env[variable];
    expect(currencyRatesUrl()).toBe('/wallet/api/fx/latest/USD/');
    process.env[variable] = 'https://paxscan.io/wallet/api/fx/';
    expect(currencyRatesUrl()).toBe('https://paxscan.io/wallet/api/fx/latest/USD/');
    process.env[variable] = 'invalid';
    expect(currencyRatesUrl).toThrow();
  } finally {
    if (previous === undefined) delete process.env[variable];
    else process.env[variable] = previous;
  }
}

function market_price_addresses_preserve_the_registered_market_and_symbol() {
  for (const token of ['pax', 'wpax']) {
    const identity = marketIdentity(token, { chainId: PAXEER_CONFIG.chainId });
    expect(identity.market).toBe('pax');
    expect(identity.symbol).toBe(token.toUpperCase());
    if (!identity.market || !identity.symbol) throw new Error('Token has no registered market');
    const address = tokenMarketPriceUrl(identity.market, identity.symbol);
    expect(address).toBe(`/wallet/api/market/pax/price/?symbol=${identity.symbol}`);
  }
  for (const market of ['pax', 'sid', 'sol'] as const) {
    const url = new URL(tokenMarketPriceUrl(market, 'A/B + C'), window.location.origin);
    expect(url.pathname).toBe(`/wallet/api/market/${market}/price/`);
    expect(url.searchParams.get('symbol')).toBe('A/B + C');
  }
}

function navigation_reports_validated_open_calls() {
  expect(openExternalUrl('https://paxscan.io/')).toBe(true);
  for (const address of ['', '/explorer', 'http://paxscan.io', 'javascript:alert(1)']) {
    expect(openExternalUrl(address)).toBe(false);
  }
  const network = virtualNetwork(VIRTUAL_CHAIN_ID_BASE + 7, 'Seventh chain');
  for (const selected of [rootNetwork(), network]) {
    expect(explorerUrl('/tx/0x1234', selected)).toBe(`${selected.explorerUrl}/tx/0x1234`);
    expect(openExplorerPath('/tx/0x1234', selected)).toBe(true);
    expect(openExplorerPath('//paxscan.io', selected)).toBe(false);
    expect(openExplorerPath('/tx/0x1234', { ...selected, explorerUrl: '' })).toBe(false);
  }
}

test(
  addresses_use_the_shared_six_and_four_short_form.name,
  addresses_use_the_shared_six_and_four_short_form
);
test(
  wallet_api_addresses_end_the_path_before_queries_and_fragments.name,
  wallet_api_addresses_end_the_path_before_queries_and_fragments
);
test(
  currency_read_addresses_use_the_shared_url_builder.name,
  currency_read_addresses_use_the_shared_url_builder
);
test(
  market_price_addresses_preserve_the_registered_market_and_symbol.name,
  market_price_addresses_preserve_the_registered_market_and_symbol
);
test(navigation_reports_validated_open_calls.name, navigation_reports_validated_open_calls);
