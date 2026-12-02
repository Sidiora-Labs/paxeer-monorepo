import { expect, test } from 'vitest';
import { getActiveRpcUrl, PAXEER_CONFIG } from './constants';
import { convertFromUsd, formatUsdAsFiat, getActiveCurrency, getRate } from './currency';
import { formatBalance, formatCompactNumber, formatPrice, formatUsd } from './format';
import { resolveTokenPrice } from './market/price';
import { explorerUrl, openExplorerPath, openExternalUrl } from './security/navigation';
import { rootNetwork, virtualNetwork } from './networks';

function server_navigation_builds_network_urls_without_opening_windows() {
  expect(getActiveRpcUrl()).toBe(PAXEER_CONFIG.rpcUrl);
  expect(rootNetwork().explorerUrl).toBe('https://paxscan.io');
  expect(explorerUrl('/tx/0x1234')).toBe(`${PAXEER_CONFIG.explorerBase}/tx/0x1234`);
  const network = virtualNetwork(125000003, 'Third chain');
  expect(explorerUrl('/token/0x1234', network)).toBe(`${network.explorerUrl}/token/0x1234`);
  expect(openExplorerPath('/tx/0x1234', network)).toBe(false);
  expect(openExternalUrl('https://paxscan.io')).toBe(false);
}

function shared_currency_and_balance_helpers_preserve_available_values() {
  expect(getActiveCurrency()).toBe('USD');
  expect(getRate('USD')).toBe(1);
  expect(convertFromUsd(12.34, 'USD')).toBe(12.34);
  expect(getRate('EUR')).toBeNull();
  expect(convertFromUsd(12.34, 'EUR')).toBeNull();
  expect(formatUsdAsFiat(12.34, 'en-US', 'EUR')).toBe('$12.34 USD (conversion unavailable)');
  expect(formatUsdAsFiat(0.000001, 'en-US', 'USD')).toBe('$0.000001');
  expect(formatUsd(12.34)).toBe('$12.34');
  expect(formatPrice(12.34)).toBe(formatUsd(12.34));
  expect(formatBalance('123456789012345678901234567890')).toBe('123456789012.3456');
  expect(formatBalance(1234567n, 6, 4)).toBe('1.2345');
  expect(formatCompactNumber(1_500_000)).toBe('1.5M');
}

async function unregistered_token_prices_are_explicitly_unavailable() {
  const result = await resolveTokenPrice(`0x${'1'.repeat(40)}`, { chainId: 125000003 });
  expect(result).toEqual({
    price: null,
    source: 'none',
    state: 'unavailable',
    read_at: expect.any(String),
  });
  expect(Number.isFinite(Date.parse(result.read_at))).toBe(true);
}

test(
  server_navigation_builds_network_urls_without_opening_windows.name,
  server_navigation_builds_network_urls_without_opening_windows
);
test(
  shared_currency_and_balance_helpers_preserve_available_values.name,
  shared_currency_and_balance_helpers_preserve_available_values
);
test(
  unregistered_token_prices_are_explicitly_unavailable.name,
  unregistered_token_prices_are_explicitly_unavailable
);
