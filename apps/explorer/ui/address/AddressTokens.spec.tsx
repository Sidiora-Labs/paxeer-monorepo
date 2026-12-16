// @vitest-environment jsdom

import React from 'react';

import * as addressMock from 'mocks/address/address';
import { render, routerState } from 'ui/shared/layout/testWrapper';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { waitFor } from 'vitest/lib';

vi.mock('next/router', async() => (await import('ui/shared/layout/testWrapper')).nextRouterModule());

// The address lists render fifty placeholder rows of real table items, which jsdom lays out well past the
// default per-test budget.
vi.setConfig({ testTimeout: 60_000 });

import AddressTokens from './AddressTokens';

const HASH = addressMock.hash;

const requestedPaths = () => fetchMock.mock.calls.map((call) => new URL(String(call[0]), 'http://localhost').pathname);

describe('AddressTokens', () => {
  beforeEach(() => {
    routerState.pathname = '/address/[hash]';
    routerState.query = { hash: HASH, tab: 'tokens_erc20' };
    fetchMock.resetMocks();
    fetchMock.mockResponse(JSON.stringify({ items: [], next_page_params: null }), { headers: { 'Content-Type': 'application/json' } });
  });

  it('does not count placeholder balances while loading', () => {
    const { container } = render(<AddressTokens tokensCount={ 312 }/>);

    expect(container.querySelector('[data-scan-table-card] [data-title]')?.textContent)
      .toBe('Token balances');
  });

  it('does not count placeholder rows without a tab counter', () => {
    const { container } = render(<AddressTokens/>);

    expect(container.querySelector('[data-scan-table-card] [data-title]')?.textContent)
      .toBe('Token balances');
  });

  it('omits the view-all row and pagination footer when empty', async() => {
    const { container } = render(<AddressTokens/>);
    await waitFor(() => expect(container.textContent).toContain('There are no matching entries'));
    expect(container.querySelector('[data-view-all]')).toBeNull();
    expect(container.querySelector('[data-footer]')).toBeNull();
  });

  it('closes the card with the view-all row', () => {
    const { container } = render(<AddressTokens tokensCount={ 312 }/>);

    const viewAll = container.querySelector('[data-scan-table-card] [data-view-all] a') as HTMLElement;

    expect(viewAll.getAttribute('href')).toBe('/tokens');
    expect(viewAll.textContent).toBe('View all tokens →');
  });

  it('keeps both token tabs on the pill strip', () => {
    const { container } = render(<AddressTokens tokensCount={ 312 }/>);

    const tabs = Array.from(container.querySelectorAll('[role="tab"]')).map((item) => item.textContent);

    expect(tabs.some((title) => title?.startsWith('NFTs'))).toBe(true);
    expect(tabs.length).toBeGreaterThanOrEqual(2);
  });

  it('routes the legacy NFT list id to the NFT list endpoint', async() => {
    routerState.query = { hash: HASH, tab: 'tokens_nfts_list' };

    render(<AddressTokens/>);

    await waitFor(() => {
      expect(requestedPaths()).toContain(`/api/v2/addresses/${ HASH }/nft`);
    });
    expect(requestedPaths()).not.toContain(`/api/v2/addresses/${ HASH }/nft/collections`);
  });
});
