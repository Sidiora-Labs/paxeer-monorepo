// @vitest-environment jsdom

import React from 'react';

import * as addressMock from 'mocks/address/address';
import * as tx from 'mocks/txs/tx';
import { render, routerState } from 'ui/shared/layout/testWrapper';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { waitFor } from 'vitest/lib';
import flushPromises from 'vitest/utils/flushPromises';

vi.hoisted(() => {
  window.__envs = {
    ...window.__envs,
    NEXT_PUBLIC_RE_CAPTCHA_APP_SITE_KEY: 'test-site-key',
    NEXT_PUBLIC_CROSS_CHAIN_TXS_ENABLED: 'true',
    NEXT_PUBLIC_PAXEER_X_ENABLED: 'true',
    NEXT_PUBLIC_INTERCHAIN_INDEXER_API_HOST: 'http://localhost:8051',
  };
});

vi.mock('next/router', async() => (await import('ui/shared/layout/testWrapper')).nextRouterModule());

// The address lists render fifty placeholder rows of real table items, which jsdom lays out well past the
// default per-test budget.
vi.setConfig({ testTimeout: 60_000 });

import AddressTxs from './AddressTxs';

const HASH = addressMock.hash;
const LOCAL_PATH = `/api/v2/addresses/${ HASH }/transactions`;
const CROSS_CHAIN_PATH = `/api/v1/interchain/messages:byAddress/${ HASH }`;

const requestedPaths = () => fetchMock.mock.calls.map((call) => decodeURIComponent(new URL(String(call[0]), 'http://localhost').pathname));

describe('AddressTxs', () => {
  beforeEach(() => {
    routerState.pathname = '/address/[hash]';
    routerState.query = { hash: HASH, tab: 'txs_local' };
    fetchMock.resetMocks();
    fetchMock.mockResponse(JSON.stringify({ items: [], next_page_params: null }), { headers: { 'Content-Type': 'application/json' } });
  });

  it.each([ undefined, 0 ])('counts the visible transactions when the total is %s', async(count) => {
    fetchMock.mockResponse(JSON.stringify({ items: [ tx.base ], next_page_params: null }), { headers: { 'Content-Type': 'application/json' } });
    const { container } = render(<AddressTxs txsCount={ count }/>);
    await waitFor(() => expect(container.querySelector('[data-title]')?.textContent).toBe('1 transaction on this page'));
  });

  it('does not count placeholder rows during loading', () => {
    const { container } = render(<AddressTxs txsCount={ 741895 }/>);

    expect(container.querySelector('[data-scan-table-card] [data-title]')?.textContent)
      .toBe('Transactions');
  });

  it('does not count placeholder rows without a tab counter', () => {
    const { container } = render(<AddressTxs/>);

    expect(container.querySelector('[data-scan-table-card] [data-title]')?.textContent)
      .toBe('Transactions');
  });

  it('puts the date-range CSV export in the card header', () => {
    const { container } = render(<AddressTxs txsCount={ 741895 }/>);

    const actions = container.querySelector('[data-scan-table-card] [data-actions]') as HTMLElement;

    expect(actions.textContent).toContain('Export CSV by date range');
  });

  it('leaves the direction to the rows instead of the card header', () => {
    routerState.query = { hash: HASH, tab: 'txs_local', filter: 'from' };

    const { container } = render(<AddressTxs txsCount={ 10 }/>);

    expect(container.querySelector('[data-scan-table-card] [data-actions] [data-direction]')).toBeNull();
    expect((container.querySelector('[data-scan-table-card] [data-actions]') as HTMLElement).textContent)
      .toContain('Export CSV by date range');
  });

  it('keeps the embedded transactions list inside the single card the tab opens', () => {
    const { container } = render(<AddressTxs txsCount={ 741895 }/>);

    expect(container.querySelectorAll('[data-scan-table-card]')).toHaveLength(1);
    expect(container.querySelectorAll('[data-scan-table-card] [data-title]')).toHaveLength(1);
    expect(container.querySelectorAll('[data-scan-table-card] [data-body] table').length).toBeGreaterThan(0);
  });

  it('shows native submissions for a feeder without ordinary transactions', async() => {
    fetchMock.mockResponse(async(request) => {
      const url = new URL(request.url);
      const isFeed = url.pathname.endsWith('/feed/updates') && url.searchParams.get('feeder') === HASH;
      return {
        body: JSON.stringify({ items: isFeed ? [ { ...tx.priceUpdate, from: { hash: HASH } } ] : [], next_page_params: null }),
        headers: { 'Content-Type': 'application/json' },
      };
    });
    const { container } = render(<AddressTxs txsCount={ 0 }/>);
    await waitFor(() => expect(container.textContent).toContain('Price update'));
    expect(container.textContent).not.toContain('0 transactions found');
    expect(container.querySelector(`a[href="/feed/update/${ tx.priceUpdate.hash }"]`)).not.toBeNull();
  });

  it('omits the view-all row and pagination footer when empty', async() => {
    const { container } = render(<AddressTxs/>);
    await waitFor(() => expect(container.textContent).toContain('No transactions for this address'));
    expect(container.querySelector('[data-view-all]')).toBeNull();
    expect(container.querySelector('[data-footer]')).toBeNull();
  });

  it('closes the card with a centred view-all row and the CSV export beneath it', () => {
    const { container } = render(<AddressTxs txsCount={ 741895 }/>);

    const viewAll = container.querySelector('[data-scan-table-card] [data-view-all] a') as HTMLElement;

    expect(viewAll.getAttribute('href')).toBe('/txs');
    expect(viewAll.textContent).toBe('View all transactions →');
    expect(Array.from(container.querySelectorAll('[data-csv-export-label]')).map((item) => item.textContent))
      .toEqual([ 'Export CSV by date range', 'CSV Export' ]);
  });

  it('relates direction to the current address, keeping both links and the preview', async() => {
    fetchMock.mockResponse(JSON.stringify({
      items: [
        { ...tx.base, from: addressMock.withoutName, to: tx.base.from },
        { ...tx.base2, from: tx.base.from, to: addressMock.withoutName },
        { ...tx.base3, from: addressMock.withoutName, to: addressMock.withoutName },
      ],
      next_page_params: null,
    }), { headers: { 'Content-Type': 'application/json' } });
    const { container } = render(<AddressTxs txsCount={ 3 }/>);
    await waitFor(() => expect(container.querySelector('[data-title]')?.textContent).toBe('A total of 3 transactions found'));
    expect(container.querySelectorAll('[data-scan-preview]')).toHaveLength(3);
    for (const direction of [ 'incoming', 'outgoing', 'neutral' ]) {
      const row = container.querySelector(`[aria-label="${ direction }"]`)?.closest('tr');
      expect(row?.querySelectorAll('a[href^="/address/"]')).toHaveLength(2);
      expect(row?.querySelector('a[href^="/tx/"]')).toBeTruthy();
    }
  });

  it('asks for the local list when the address page lands without a tab', async() => {
    routerState.query = { hash: HASH };

    render(<AddressTxs/>);

    await waitFor(() => {
      expect(requestedPaths()).toContain(LOCAL_PATH);
    });
    expect(requestedPaths()).not.toContain(CROSS_CHAIN_PATH);
  });

  it('asks for the cross-chain list only once its sub-tab is picked', async() => {
    routerState.query = { hash: HASH, tab: 'txs_cross_chain' };

    render(<AddressTxs/>);

    await waitFor(() => {
      expect(requestedPaths()).toContain(CROSS_CHAIN_PATH);
    });
    await flushPromises();
    expect(requestedPaths()).not.toContain(LOCAL_PATH);
  });
});
