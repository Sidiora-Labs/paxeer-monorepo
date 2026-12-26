// @vitest-environment jsdom

import React from 'react';

import { render, routerState } from 'ui/shared/layout/testWrapper';
import { expect, it, vi } from 'vitest';
import { waitFor } from 'vitest/lib';

import SearchResults from './SearchResults';

vi.mock('next/router', async() => (await import('ui/shared/layout/testWrapper')).nextRouterModule());
vi.mock('ui/snippets/header/HeaderDesktop', () => ({ 'default': () => null }));
vi.mock('ui/snippets/header/HeaderMobile', () => ({ 'default': () => null }));

it('prompts for input instead of showing placeholder rows for an empty search', () => {
  routerState.pathname = '/search-results';
  routerState.query = { q: '  ' };
  const { getByText, queryByText } = render(<SearchResults/>);
  expect(getByText('Start a search')).toBeTruthy();
  expect(queryByText('Loading results…')).toBeNull();
});

it('searches for a full name without contacting the names index when names are off', async() => {
  routerState.pathname = '/search-results';
  routerState.query = { q: 'sample.pax' };
  fetchMock.resetMocks();
  fetchMock.mockResponse(JSON.stringify({ items: [], next_page_params: null }), { headers: { 'Content-Type': 'application/json' } });
  const { container } = render(<SearchResults/>);
  await waitFor(() => expect(container.textContent).toContain('Check the spelling'));
  const urls = fetchMock.mock.calls.map(([ input ]) => input instanceof Request ? input.url : String(input));
  expect(urls.some(url => url.includes('/api/v2/search?'))).toBe(true);
  expect(urls.filter(url => /\/api\/v1\/(?:125\/)?(?:domains|addresses|protocols)/.test(url))).toEqual([]);
});
