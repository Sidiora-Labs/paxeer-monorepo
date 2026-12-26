// @vitest-environment jsdom

import { RouterContext } from 'next/dist/shared/lib/router-context.shared-runtime';
import React from 'react';

import { marketStyleRules } from 'ui/home/marketData.test-utils';
import { nextRouterModule, render as renderWithProviders } from 'ui/shared/layout/testWrapper';
import { describe, it, expect, vi } from 'vitest';
import { screen } from 'vitest/lib';

vi.hoisted(() => {
  window.__envs = {
    ...window.__envs,
    NEXT_PUBLIC_NAVIGATION_LAYOUT: 'horizontal',
    NEXT_PUBLIC_IS_ACCOUNT_SUPPORTED: 'false',
  };
});

import HeaderDesktop from './HeaderDesktop';

const render = (element: React.ReactElement) => renderWithProviders(
  <RouterContext.Provider value={ nextRouterModule().useRouter() }>{ element }</RouterContext.Provider>,
);

const renderPageSearchBar = () => <div>page search</div>;

describe('desktop header', () => {
  it('renders the single shell header with a compact search field', function rendersCompactSearch() {
    const { container } = render(<HeaderDesktop/>);

    expect(container.querySelector('[data-label="content-search"]')).toBeNull();
    expect(container.querySelector('header')).toBeTruthy();
    expect(screen.getByPlaceholderText('Search by Address / Txn Hash / Block / Token')).toBeTruthy();
  });

  it('keeps a page supplied search box inside the shell header', function keepsPageSearch() {
    const { container } = render(<HeaderDesktop renderSearchBar={ renderPageSearchBar }/>);

    const row = container.querySelector('[data-label="desktop-header"]');

    expect(row).toBeTruthy();
    expect(row?.tagName).toBe('HEADER');
    expect(screen.getByText('page search')).toBeTruthy();
  });
});

it('aligns the branding and menu below the utility row', function headerRows() {
  const { container } = render(<HeaderDesktop/>);
  const row = container.querySelector('[data-label="header-row"]')!;
  expect(Array.from(row.children).slice(0, 2).map(child => child.getAttribute('data-label'))).toEqual([ 'header-brand', 'header-menu' ]);
  const utilities = container.querySelector('[data-label="utility-bar"]')!;
  const search = utilities.querySelector('[data-label="header-search"]')!;
  expect(utilities.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(marketStyleRules(search)).toContain('width:540px');
  expect(marketStyleRules(search.querySelector('form')!)).toContain('height:38px');
});
