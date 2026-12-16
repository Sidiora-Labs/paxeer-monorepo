// @vitest-environment jsdom

import React from 'react';

import type { TokenInfo } from 'types/api/token';

import * as tokenMock from 'mocks/tokens/tokenInfo';
import { render } from 'ui/shared/layout/testWrapper';
import useQueryWithPages from 'ui/shared/pagination/useQueryWithPages';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, waitFor } from 'vitest/lib';

vi.mock('next/router', async() => (await import('ui/shared/layout/testWrapper')).nextRouterModule());

// The list renders the real table and the real list item for every token, which jsdom lays out well
// past the default per-test budget.
vi.setConfig({ testTimeout: 60_000 });

import Tokens from './Tokens';

const scamToken: TokenInfo = { ...tokenMock.tokenInfoERC20c, reputation: 'scam' };

const items = [ tokenMock.tokenInfo, tokenMock.tokenInfoERC20b, scamToken ];

const responseInit = { headers: { 'Content-Type': 'application/json' } };

const Harness = () => {
  const query = useQueryWithPages({ resourceName: 'general:tokens' });

  return (
    <Tokens
      query={ query }
      hasActiveFilters={ false }
      actions={ <div data-test-actions>actions</div> }
    />
  );
};

const renderList = async() => {
  const result = render(<Harness/>);

  await waitFor(() => expect(result.container.querySelectorAll('[data-token-row]').length).toBeGreaterThan(0));

  return result;
};

describe('Tokens', () => {
  beforeEach(() => {
    fetchMock.resetMocks();
    fetchMock.mockResponse(JSON.stringify({ items, next_page_params: null }), responseInit);
  });

  it('bases change visibility on the rows of the current page', async function tokensUseVisibleChanges() {
    const changedItems = [ items[0], { ...items[1], price_change_percentage_24h: 0 } ];
    fetchMock.resetMocks();
    fetchMock.mockResponse(JSON.stringify({ items: changedItems, next_page_params: null }), responseInit);
    const { container } = await renderList();

    expect(container.querySelectorAll('[data-token-price] [data-market-field="change"]')).toHaveLength(1);
    expect(container.querySelector('[data-market-field="change"]')?.textContent).toBe('0.00%');
  });

  it('counts the token contracts found in the card header', async() => {
    const { container } = await renderList();

    expect(container.querySelector('[data-list-page] [data-title]')?.textContent)
      .toBe('A total of 3 token contracts found');
  });

  it('notes how many of them the reputation keeps', async() => {
    const { container } = await renderList();

    expect(container.querySelector('[data-list-page] [data-note]')?.textContent)
      .toBe('Showing 2 tokens with an ok or a neutral reputation');
  });

  it('counts past the page it is on when another page follows', async() => {
    fetchMock.resetMocks();
    fetchMock.mockResponse(
      JSON.stringify({ items, next_page_params: { holders_count: 1, items_count: 3, name: '', market_cap: null } }),
      responseInit,
    );

    const { container } = await renderList();

    expect(container.querySelector('[data-list-page] [data-title]')?.textContent)
      .toBe('More than 3 token contracts found');
  });

  it('puts the actions and the pagination in the header and the row selector in the footer', async() => {
    fetchMock.resetMocks();
    fetchMock.mockResponse(JSON.stringify({ items, next_page_params: { items_count: 3 } }), responseInit);
    const { container } = await renderList();

    expect(container.querySelector('[data-list-page] [data-actions] [data-test-actions]')).not.toBeNull();
    expect(container.querySelector('[data-list-page] [data-actions] [data-scan-pagination]')).not.toBeNull();
    expect(container.querySelector('[data-list-page] [data-footer-rows] [data-scan-show-rows]')).not.toBeNull();
    expect(container.querySelector('[data-list-page] [data-footer-pagination] [data-scan-pagination]')).not.toBeNull();
  });

  it('keeps a second local page reachable when the page size shrinks', async() => {
    const many = Array.from({ length: 26 }, (_, index) => ({ ...items[0], address_hash: '0x' + String(index).padStart(40, '0') }));
    fetchMock.resetMocks();
    fetchMock.mockResponse(JSON.stringify({ items: many, next_page_params: null }), responseInit);
    const { container } = await renderList();
    fireEvent.change(container.querySelector('[data-scan-show-rows] select')!, { target: { value: '25' } });
    await waitFor(() => expect(container.querySelectorAll('[data-token-row]')).toHaveLength(25));
    fireEvent.click(container.querySelector('[data-header-pagination] [data-control="next"]')!);
    await waitFor(() => expect(container.querySelector('[data-token-rank]')?.textContent).toBe('26'));
  });
});
