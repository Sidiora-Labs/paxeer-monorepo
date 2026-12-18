// @vitest-environment jsdom

import React from 'react';

import { render, routerState } from 'ui/shared/layout/testWrapper';
import { expect, it, vi } from 'vitest';

import SearchResults from './SearchResults';

vi.mock('next/router', async() => (await import('ui/shared/layout/testWrapper')).nextRouterModule());
vi.mock('ui/snippets/header/HeaderDesktop', () => ({ default: () => null }));
vi.mock('ui/snippets/header/HeaderMobile', () => ({ default: () => null }));

it('prompts for input instead of showing placeholder rows for an empty search', () => {
  routerState.pathname = '/search-results';
  routerState.query = { q: '  ' };
  const { getByText, queryByText } = render(<SearchResults/>);
  expect(getByText('Start a search')).toBeTruthy();
  expect(queryByText('Loading results…')).toBeNull();
});
