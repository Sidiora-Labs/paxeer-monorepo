// @vitest-environment jsdom

import type { UseQueryResult } from '@tanstack/react-query';
import React from 'react';

import type { TokenInfo } from 'types/api/token';

import type { ResourceError } from 'lib/api/resources';
import { tokenCounters, tokenInfoERC20b, tokenInfoERC721a } from 'mocks/tokens/tokenInfo';
import { render, routerState } from 'ui/shared/layout/testWrapper';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { waitFor } from 'vitest/lib';

vi.mock('next/router', async() => (await import('ui/shared/layout/testWrapper')).nextRouterModule());

import TokenDetails from './TokenDetails';
import TokenMarkets from './TokenMarkets';

Object.defineProperty(document, 'fonts', {
  configurable: true,
  value: { load: () => Promise.resolve([ {} ]) },
});

const HASH = tokenInfoERC20b.address_hash;

const query = (data: TokenInfo) => ({
  data,
  isPlaceholderData: false,
  isPending: false,
  isError: false,
}) as unknown as UseQueryResult<TokenInfo, ResourceError<unknown>>;

const cardTitles = (container: HTMLElement) =>
  Array.from(container.querySelectorAll('h2')).map((card) => card.textContent);

const cardRows = (container: HTMLElement, title: string) => {
  const card = Array.from(container.querySelectorAll('h2')).find((heading) => heading.textContent === title)?.parentElement as HTMLElement;

  return Array.from(card.querySelectorAll(':scope > div > div:first-child')).map((key) => key.textContent ?? '');
};

describe('TokenDetails', () => {
  beforeEach(() => {
    routerState.pathname = '/token/[hash]';
    routerState.query = { hash: HASH };
    fetchMock.resetMocks();
    fetchMock.mockResponse(JSON.stringify(tokenCounters), { headers: { 'Content-Type': 'application/json' } });
  });

  it('groups metadata into Overview and Other Info', () => {
    const { container } = render(<TokenDetails tokenQuery={ query(tokenInfoERC20b) }/>);

    expect(cardTitles(container)).toEqual([ 'Overview', 'Market', 'Other Info' ]);
  });

  it('carries the supply, the holders and the transfers in the overview card', () => {
    const { container } = render(<TokenDetails tokenQuery={ query(tokenInfoERC20b) }/>);

    expect(cardRows(container, 'Overview')).toEqual([ 'Total supply', 'Holders', 'Transfers' ]);
  });

  it('links the holders and the transfers to their counts once the counters answered', async() => {
    const { container } = render(<TokenDetails tokenQuery={ query(tokenInfoERC20b) }/>);

    await waitFor(() => {
      const overview = Array.from(container.querySelectorAll('h2')).find((heading) => heading.textContent === 'Overview')?.parentElement as HTMLElement;

      expect(overview.textContent).toContain('8,838,883');
      expect(overview.textContent).toContain('88,282,281');
    });
  });

  it('omits unavailable market figures and shows a reported change under Market', () => {
    const data = { ...tokenInfoERC20b, price_change_percentage_24h: -2.5, volume_24h: null };
    const { container } = render(<TokenDetails tokenQuery={ query(data) }/>);

    expect(cardRows(container, 'Market')).toEqual([ 'Price', 'Market cap' ]);
    expect(container.querySelector('[data-token-change="down"]')?.textContent).toBe('2.50%');
  });

  it('shows API market data in tiles without deriving an onchain market cap', () => {
    const { container } = render(<TokenMarkets tokenQuery={ query(tokenInfoERC20b) }/>);
    expect(Array.from(container.querySelectorAll('[data-stat-tile]')).map((tile) => tile.getAttribute('data-stat-tile')))
      .toEqual([ 'Price', 'Market cap', 'Volume (24h)', 'Holders' ]);
    expect(container.querySelector('[data-stat-tile="Price"] [data-stat-value]')?.textContent).toBe('$0.982');
    expect(container.querySelector('[data-stat-tile="Market cap"] [data-stat-value]')?.textContent).toBe('$115,060,192.36');
    expect(container.querySelector('[data-stat-tile="Volume (24h)"] [data-stat-value]')?.textContent).toBe('—');
    expect(container.querySelector('[data-onchain-market-cap]')).toBeNull();

  });

  it('shows small prices, circulating valuation and volume without rounding the holder count', () => {
    const data = {
      ...tokenInfoERC20b, exchange_rate: '0.000701155848436298', circulating_market_cap: '617359.620844', volume_24h: '23838.613915', holders_count: '10001',
    };
    const { container } = render(<TokenMarkets tokenQuery={ query(data) }/>);
    expect(Array.from(container.querySelectorAll('[data-stat-value]'), (tile) => tile.textContent))
      .toEqual([ '$0.0007012', '$617,359.62', '$23,838.61', '10,001' ]);
  });

  it('names the token contract with its decimals in the other-info card', () => {
    const { container } = render(<TokenDetails tokenQuery={ query(tokenInfoERC20b) }/>);

    expect(cardRows(container, 'Other Info')[0]).toBe('Token contract (with 6 decimals)');
    expect(container.querySelector('[data-token-contract] [data-entity-kind="address"]')?.textContent)
      .toContain(`${ HASH.slice(0, 12) }...${ HASH.slice(-4) }`);
  });

  it('keeps all market tiles with dashes when their API fields are absent', () => {
    const { container } = render(<TokenMarkets tokenQuery={ query(tokenInfoERC721a) }/>);
    expect(container.querySelectorAll('[data-stat-tile]')).toHaveLength(4);
    expect(container.querySelector('[data-stat-tile="Price"] [data-stat-value]')?.textContent).toBe('—');
    expect(container.querySelector('[data-stat-tile="Market cap"] [data-stat-value]')?.textContent).toBe('—');
    expect(container.querySelector('[data-stat-tile="Volume (24h)"] [data-stat-value]')?.textContent).toBe('—');

  });

  it('keeps the contract row without a decimals note when the token has no decimals', () => {
    const { container } = render(<TokenDetails tokenQuery={ query(tokenInfoERC721a) }/>);

    expect(cardRows(container, 'Other Info')[0]).toBe('Token contract');
  });
});
