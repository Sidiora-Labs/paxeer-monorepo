// @vitest-environment jsdom

import React from 'react';

import * as mock from 'mocks/search/index';
import { render } from 'ui/shared/layout/testWrapper';
import { expect, it, vi } from 'vitest';
import { fireEvent, waitFor } from 'vitest/lib';

import SearchResultsTable, { groupResults } from './SearchResultsTable';

vi.mock('next/router', async() => (await import('ui/shared/layout/testWrapper')).nextRouterModule());

const items = [ mock.token2, mock.token1, mock.address1, mock.contract1, mock.metatag1, mock.label1, mock.block1, mock.tx1, mock.priceUpdate1 ];

it('keeps each result under its kind, including price updates and metadata', () => {
  const groups = groupResults(items);
  expect(groups.get('transaction')).toEqual([ mock.tx1, mock.priceUpdate1 ]);
  expect(groups.get('address')).toEqual([ mock.address1, mock.contract1, mock.metatag1 ]);
  expect(groups.get('nft')).toEqual([ mock.token1 ]);
  expect(groups.get('token')).toEqual([ mock.token2 ]);
  expect(Array.from(groups.values()).flat()).toHaveLength(items.length);
});

it('switches columns and rows together when a result kind is selected', async() => {
  const pagination = {
    page: 1,
    hasPages: false,
    hasNextPage: false,
    isVisible: false,
    isLoading: false,
    canGoBackwards: false,
    onNextPageClick: vi.fn(),
    onPrevPageClick: vi.fn(),
    resetPage: vi.fn(),
  };
  const { container, getByText } = render(<SearchResultsTable items={ items } searchTerm="o" pagination={ pagination } isLoading={ false }/>);
  expect(getByText('Price')).toBeTruthy();
  expect(getByText('$1.11')).toBeTruthy();
  expect(container.querySelector('[data-tab="address"] [data-count]')?.textContent).toBe('(3)');
  fireEvent.click(getByText('Addresses'));
  await waitFor(() => expect(container.querySelectorAll('tbody tr')).toHaveLength(3));
  expect(getByText('Name tag')).toBeTruthy();
  expect(container.querySelector('table')?.textContent).not.toContain('$1.11');
}, 30_000);
