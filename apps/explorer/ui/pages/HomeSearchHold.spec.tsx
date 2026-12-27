// @vitest-environment jsdom

import { act, waitFor } from '@testing-library/react';
import React from 'react';

import * as blockMock from 'mocks/blocks/block';
import * as dailyTxsMock from 'mocks/stats/daily_txs';
import * as statsMock from 'mocks/stats/index';
import { tokenInfoERC20b } from 'mocks/tokens/tokenInfo';
import * as txMock from 'mocks/txs/tx';
import { render, routerState } from 'ui/shared/layout/testWrapper';
import { describe, expect, it, beforeEach, vi } from 'vitest';
import { fireEvent, screen } from 'vitest/lib';

vi.hoisted(() => {
  window.__envs = {
    ...window.__envs,
    NEXT_PUBLIC_NAVIGATION_LAYOUT: 'horizontal',
    NEXT_PUBLIC_STATS_API_HOST: '',
    NEXT_PUBLIC_IS_ACCOUNT_SUPPORTED: 'false',
    NEXT_PUBLIC_MARKETPLACE_CONFIG_URL: '',
  };
});

vi.mock('next/router', async() => (await import('ui/shared/layout/testWrapper')).nextRouterModule());

// The lower sections are heavy to render and are not the subject here.
// eslint-disable-next-line @typescript-eslint/naming-convention
vi.mock('ui/home/Stats', () => ({ 'default': () => null, MarketCharts: () => null }));
vi.mock('ui/home/LatestBlocks', () => ({ 'default': () => <div>Block snapshot</div> }));
const transactions = vi.hoisted(() => {
  let release: () => void = () => {};
  const ready = new Promise<void>(resolve => {
    release = resolve;
  });
  return { ready, release };
});
vi.mock('ui/home/Transactions', async() => {
  await transactions.ready;
  return { 'default': () => <div>Transaction snapshot</div> };
});
vi.mock('ui/home/PromotionalBanners', () => ({ 'default': () => null }));
vi.mock('ui/home/TickerStrip', () => ({ 'default': () => <div data-label="ticker-strip"/> }));

import Home, { preloadHomeModules } from './Home';

if (!('getTotalLength' in SVGElement.prototype)) {
  Object.defineProperty(SVGElement.prototype, 'getTotalLength', { configurable: true, value: () => 0 });
}

function mockHomeApi() {
  fetchMock.mockImplementation((request) => {
    let url: string;
    if (typeof request === 'string') url = request;
    else if (request instanceof URL) url = request.href;
    else url = request.url;
    if (url.includes('/api/v2/search/quick')) {
      return Promise.resolve(new Response(JSON.stringify([ tokenInfoERC20b ]), { headers: { 'Content-Type': 'application/json' } }));
    }
    let body: unknown = statsMock.base;
    if (url.includes('/api/v2/tokens')) body = { items: [ tokenInfoERC20b ], next_page_params: null };
    if (url.includes('/api/v2/main-page/blocks')) body = [ blockMock.base, blockMock.base2 ];
    if (url.includes('/api/v2/main-page/transactions')) body = [ txMock.base, txMock.base2 ];
    if (url.includes('/api/v2/stats/charts/transactions')) body = dailyTxsMock.base;
    return Promise.resolve(new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } }));
  });
}

const wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

describe('Home search hold', () => {
  beforeEach(() => {
    routerState.pathname = '/';
    routerState.query = {};
    fetchMock.resetMocks();
    mockHomeApi();
  });

  function startSearch() {
    const { container } = render(<Home/>);
    const input = screen.getByRole('searchbox', { name: 'Search' });
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: 'azbit' } });
    return () => container.querySelector('[data-label="ticker-strip"]');
  }

  it('mounts blocks while the transaction module is still loading', async() => {
    render(<Home/>);
    try {
      expect(await screen.findByText('Block snapshot')).toBeTruthy();
      expect(screen.queryByText('Transaction snapshot')).toBeNull();
    } finally {
      transactions.release();
    }
    expect(await screen.findByText('Transaction snapshot')).toBeTruthy();
  });

  it('uses quick search without contacting the names index when names are off', async() => {
    startSearch();
    const urls = () => fetchMock.mock.calls.map(([ input ]) => input instanceof Request ? input.url : String(input));
    await waitFor(() => expect(urls().some(url => url.includes('/api/v2/search/quick'))).toBe(true));
    expect(urls().filter(url => /\/api\/v1\/(?:125\/)?(?:domains|addresses|protocols)/.test(url))).toEqual([]);
  });

  it('holds the lower home content while a search is pending and releases it with the answer', async() => {
    let answer: () => void = () => {};
    const answered = new Promise<void>(resolve => {
      answer = resolve;
    });
    const respond = fetchMock.getMockImplementation();
    fetchMock.mockImplementation(async(...args) => {
      const request = args[0];
      const url = request instanceof Request ? request.url : String(request);
      if (url.includes('/api/v2/search/quick')) await answered;
      return respond?.(...args) as Promise<Response>;
    });
    const ticker = startSearch();
    await act(() => wait(700));
    expect(ticker()).toBeNull();
    answer();
    // Shorter than what is left of the limit: the answer ends the hold, not the timer.
    await waitFor(() => expect(ticker()).not.toBeNull(), { timeout: 2000 });
  });

  it('lets a held search end after three seconds and stays released', async() => {
    fetchMock.mockImplementation(() => new Promise(() => {}));
    const ticker = startSearch();
    await act(() => wait(2000));
    expect(ticker()).toBeNull();
    await waitFor(() => expect(ticker()).not.toBeNull(), { timeout: 6000 });
    await act(() => wait(2000));
    expect(ticker()).not.toBeNull();
  });

  it('keeps every letter while blocks mount during an unfinished search', async() => {
    fetchMock.mockImplementation(() => new Promise(() => {}));
    const ticker = startSearch();
    const input = screen.getByRole('searchbox', { name: 'Search' }) as HTMLInputElement;
    for (const letter of 'chain') {
      fireEvent.change(input, { target: { value: input.value + letter } });
      await act(() => wait(80));
    }
    expect(await screen.findByText('Block snapshot')).toBeTruthy();
    expect(input.value).toBe('azbitchain');
    expect(ticker()).toBeNull();
  });

  it('does not hold on a failed module preload', () => {
    const failed = vi.fn(async() => {
      throw new Error('chunk failed');
    });
    const loaded = vi.fn(async() => undefined);
    preloadHomeModules([ failed, loaded ]);
    expect(failed).toHaveBeenCalledOnce();
    expect(loaded).toHaveBeenCalledOnce();
  });
});
