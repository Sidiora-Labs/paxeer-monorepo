// @vitest-environment jsdom

import React from 'react';

import { render, routerState } from 'ui/shared/layout/testWrapper';
import { describe, it, expect, beforeEach, vi } from 'vitest';

vi.hoisted(() => {
  window.__envs = {
    ...window.__envs,
    NEXT_PUBLIC_IS_ACCOUNT_SUPPORTED: 'false',
    NEXT_PUBLIC_MARKETPLACE_CONFIG_URL: '',
  };
});

vi.mock('next/router', async() => (await import('ui/shared/layout/testWrapper')).nextRouterModule());

import HomeTableSection from '../HomeTableSection';
import LatestBlocksDegraded from './LatestBlocksDegraded';
import { HomeRpcDataContextProvider } from './rpcDataContext';

vi.setConfig({ testTimeout: 60_000 });

const renderList = (maxNum: number) => render(
  <HomeRpcDataContextProvider>
    <HomeTableSection title="Latest blocks" href={{ pathname: '/blocks' }}>
      <LatestBlocksDegraded maxNum={ maxNum }/>
    </HomeTableSection>
  </HomeRpcDataContextProvider>,
);

describe('LatestBlocksDegraded', () => {
  beforeEach(() => {
    routerState.pathname = '/';
    routerState.query = {};
    fetchMock.resetMocks();
    fetchMock.mockResponse(JSON.stringify({ jsonrpc: '2.0', id: 1, result: null }));
  });

  it('reserves one responsive row for every requested block while the node answers', () => {
    const { container } = renderList(3);

    expect(container.querySelectorAll('[data-latest-block]')).toHaveLength(3);
  });

  it('links to every block in the footer', () => {
    const { container } = renderList(3);

    const link = container.querySelector('a[href="/blocks"]') as HTMLAnchorElement;

    expect(link.textContent).toBe('View all blocks');
    expect(link.getAttribute('aria-label')).toBe('View all blocks');
    expect(link.closest('[data-footer]')).not.toBeNull();
  });
});
