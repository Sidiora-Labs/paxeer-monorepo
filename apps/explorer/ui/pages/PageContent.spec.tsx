// @vitest-environment jsdom

import { render, waitFor } from '@testing-library/react';
import React from 'react';

import * as address from 'mocks/address/address';
import { base as block } from 'mocks/blocks/block';
import { tokenInfo } from 'mocks/tokens/tokenInfo';
import { base as transaction } from 'mocks/txs/tx';
import { nextRouterModule, routerState } from 'ui/shared/layout/testWrapper';
import { beforeAll, describe, expect, it, vi } from 'vitest';

import { addressDetailFixtures, tokenDetailFixtures } from './LivePageConsumers.fixtures';

vi.mock('next/router', () => nextRouterModule());
vi.mock('lib/hooks/useIsMobile', () => ({ 'default': () => true }));
vi.mock('ui/home/Stats', () => ({ 'default': () => null, MarketCharts: React.Fragment }));
vi.mock('ui/home/LatestBlocks', () => ({ 'default': () => null }));
vi.mock('ui/home/Transactions', () => ({ 'default': () => null }));
vi.mock('ui/home/TickerStrip', () => ({ 'default': () => null }));

const pages = [
  { name: 'Home', path: '/', query: {}, load: () => import('./Home') },
  { name: 'Block', path: '/block/[height_or_hash]', query: { height_or_hash: String(block.height) }, load: () => import('./Block') },
  { name: 'Transaction', path: '/tx/[hash]', query: { hash: transaction.hash }, load: () => import('./Transaction') },
  { name: 'Address', path: '/address/[hash]', query: { hash: address.hash }, load: () => import('./Address') },
  { name: 'Token', path: '/token/[hash]', query: { hash: tokenInfo.address_hash }, load: () => import('./Token') },
  { name: 'Search results', path: '/search-results', query: { q: 'test' }, load: () => import('./SearchResults') },
  { name: 'Tokens', path: '/tokens', query: {}, load: () => import('./Tokens') },
];

describe.each([ 'none', '', 'coin' + 'zilla' ])('retired provider "%s"', (provider) => {
  beforeAll(() => {
    vi.resetModules();
    window.__envs = {
      ...window.__envs,
      NEXT_PUBLIC_AD_TEXT_PROVIDER: provider,
      NEXT_PUBLIC_AD_BANNER_PROVIDER: provider,
      NEXT_PUBLIC_NAVIGATION_LAYOUT: 'horizontal',
    };
  });

  it.each(pages)('$name renders without advertising', async({ path, query, load }) => {
    routerState.pathname = path;
    routerState.query = query;
    fetchMock.resetMocks();
    fetchMock.mockResponse(async(request) => {
      const url = new URL(request.url).pathname;
      const data = addressDetailFixtures.get(url) ?? tokenDetailFixtures.get(url) ??
        (url.endsWith(transaction.hash) ? transaction : undefined) ??
        (url.endsWith('/' + block.height) ? block : { items: [], next_page_params: null });
      return { body: JSON.stringify(data), headers: { 'Content-Type': 'application/json' } };
    });
    const { 'default': Page } = await load();
    const { Provider } = await import('toolkit/chakra/provider');
    const { wrapper: TestApp } = await import('vitest/lib');
    const { AppContextProvider } = await import('lib/contexts/app');
    const pageProps = { cookies: '', referrer: '', query, apiData: null, uuid: '', adBannerProvider: provider };
    const { container } = render(
      <Provider>
        <TestApp>
          <AppContextProvider pageProps={ pageProps }><Page/></AppContextProvider>
        </TestApp>
      </Provider>,
    );
    await waitFor(() => expect(container.querySelector(path === '/' ? '[data-label="home-lists"]' : 'h1')).toBeTruthy());
    expect(container.querySelector('iframe, [data-ad-slot]')).toBeNull();
    expect(container.textContent).not.toContain('Sponsored');
  });
});
