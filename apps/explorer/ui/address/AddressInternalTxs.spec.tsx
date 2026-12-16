// @vitest-environment jsdom

import React from 'react';

import * as addressMock from 'mocks/address/address';
import { base } from 'mocks/txs/internalTxs';
import { render, routerState } from 'ui/shared/layout/testWrapper';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { waitFor } from 'vitest/lib';

vi.hoisted(() => {
  window.__envs = {
    ...window.__envs,
    NEXT_PUBLIC_RE_CAPTCHA_APP_SITE_KEY: 'test-site-key',
  };
});

vi.mock('next/router', async() => (await import('ui/shared/layout/testWrapper')).nextRouterModule());

// The address lists render fifty placeholder rows of real table items, which jsdom lays out well past the
// default per-test budget.
vi.setConfig({ testTimeout: 60_000 });

import AddressInternalTxs from './AddressInternalTxs';

const HASH = addressMock.hash;

describe('AddressInternalTxs', () => {
  beforeEach(() => {
    routerState.pathname = '/address/[hash]';
    routerState.query = { hash: HASH, tab: 'internal_txns' };
    fetchMock.resetMocks();
    fetchMock.mockResponse(JSON.stringify({ items: [], next_page_params: null }), { headers: { 'Content-Type': 'application/json' } });
  });

  it.each([ undefined, 0 ])('counts the visible internal transactions when the total is %s', async(count) => {
    fetchMock.mockResponse(JSON.stringify({ items: [ base ], next_page_params: null }), { headers: { 'Content-Type': 'application/json' } });
    const { container } = render(<AddressInternalTxs internalTxsCount={ count }/>);
    await waitFor(() => expect(container.querySelector('[data-title]')?.textContent).toBe('1 internal transaction on this page'));
  });

  it('does not count placeholder rows during loading', () => {
    const { container } = render(<AddressInternalTxs internalTxsCount={ 13120 }/>);

    expect(container.querySelector('[data-scan-table-card] [data-title]')?.textContent)
      .toBe('Internal transactions');
  });

  it('carries the filter and the page-data download in the card header', () => {
    const { container } = render(<AddressInternalTxs internalTxsCount={ 13120 }/>);

    expect((container.querySelector('[data-scan-table-card] [data-actions]') as HTMLElement).textContent)
      .toContain('Download Page Data');
  });

  it('leaves the direction to the rows instead of the card header', () => {
    routerState.query = { hash: HASH, tab: 'internal_txns', filter: 'to' };

    const { container } = render(<AddressInternalTxs internalTxsCount={ 13120 }/>);

    expect(container.querySelector('[data-scan-table-card] [data-actions] [data-direction]')).toBeNull();
    expect((container.querySelector('[data-scan-table-card] [data-actions]') as HTMLElement).textContent)
      .toContain('Download Page Data');
  });

  it('omits the view-all row and pagination footer when empty', async() => {
    const { container } = render(<AddressInternalTxs/>);
    await waitFor(() => expect(container.textContent).toContain('There are no matching entries'));
    expect(container.querySelector('[data-view-all]')).toBeNull();
    expect(container.querySelector('[data-footer]')).toBeNull();
  });

  it('closes the card with the view-all row and keeps the CSV export beneath it', () => {
    const { container } = render(<AddressInternalTxs internalTxsCount={ 13120 }/>);

    const viewAll = container.querySelector('[data-scan-table-card] [data-view-all] a') as HTMLElement;

    expect(viewAll.getAttribute('href')).toBe('/internal-txs');
    expect(viewAll.textContent).toBe('View all internal transactions →');
    expect(Array.from(container.querySelectorAll('[data-scan-table-card] [data-actions] [download], [data-csv-export-label]'))
      .map((item) => item.textContent?.trim()))
      .toEqual([ 'Download Page Data', 'Date-range CSV Export' ]);
  });
});
