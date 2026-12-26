// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import React from 'react';

import { getResourceKey } from 'lib/api/useApiQuery';
import { block1, token2 } from 'mocks/search/index';
import { render, routerState } from 'ui/shared/layout/testWrapper';
import SearchBarDesktop from 'ui/snippets/searchBar/SearchBarDesktop';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, waitFor } from 'vitest/lib';

import SearchResults from './SearchResults';

vi.hoisted(() => {
  window.__envs = { ...window.__envs, NEXT_PUBLIC_MARKETPLACE_CONFIG_URL: '', NEXT_PUBLIC_IS_ACCOUNT_SUPPORTED: 'false' };
});

vi.mock('next/router', async() => (await import('ui/shared/layout/testWrapper')).nextRouterModule());

const past = 'Block 1,000 is not in this explorer. It holds the more recent blocks only.';
const future = 'Learn estimated time for this block to be created.';
const token = { ...token2, name: '1000' };
const huge = '9'.repeat(80);

beforeEach(() => {
  fetchMock.resetMocks();
  window.localStorage.clear();
});

function search(view: string, term: string, latest?: string, items: Array<typeof token | typeof block1> = []) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  if (latest) client.setQueryData(getResourceKey('general:stats'), { total_blocks: latest });
  fetchMock.mockResponse(request => {
    let body = {};
    if (request.url.includes('/search/quick')) body = items;
    else if (request.url.includes('/search?')) body = { items, next_page_params: null };
    return { body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } };
  });
  const page = view === 'results';
  routerState.pathname = page ? '/search-results' : '/';
  routerState.query = page ? { q: term } : {};
  const { container } = render(
    <QueryClientProvider client={ client }>{ page ? <SearchResults/> : <SearchBarDesktop/> }</QueryClientProvider>,
  );
  if (!page) {
    const input = container.querySelector('input')!;
    fireEvent.focus(input);
    for (let i = 1; i <= term.length; i++) {
      fireEvent.change(input, { target: { value: term.slice(0, i) } });
    }
  }
  return client;
}

const waitForSearch = (check: () => void) => waitFor(check, { timeout: 10_000 });
const countdown = () => document.querySelector('a[href*="/block/countdown/"]');
const text = () => document.body.textContent;

describe.each([ 'results', 'suggestions' ])('%s', view => {
  it.each([ [ '1000', '1,000' ], [ '0', '0' ], [ '00012', '12' ] ])('explains missing height %s without a link', async(term, formatted) => {
    search(view, term, '1000');
    await waitForSearch(() => expect(text()).toContain(`Block ${ formatted } is not in this explorer.`));
    expect(countdown()).toBeNull();
    expect(text()).not.toContain(future);
  });

  it('stays neutral until a head arrives and updates without another search', async() => {
    const client = search(view, '1000');
    await waitForSearch(() => expect(text()).toContain('Block 1,000 was not found.'));
    expect(countdown()).toBeNull();
    client.setQueryData(getResourceKey('general:homepage_blocks'), [ { height: 999 } ]);
    await waitForSearch(() => expect(countdown()?.getAttribute('href')).toBe('/block/countdown/1000'));
    client.setQueryData(getResourceKey('general:homepage_blocks'), [ { height: 1001 } ]);
    await waitForSearch(() => expect(text()).toContain(past));
    expect(countdown()).toBeNull();
  });

  it('keeps the token and explains the missing block without a countdown', async() => {
    search(view, '1000', '2000', [ token ]);
    await waitForSearch(() => expect(document.querySelector(`a[href*="/token/${ token.address_hash }"]`)).toBeTruthy());
    expect(text()).toContain(past);
    expect(countdown()).toBeNull();
    expect(text()).not.toContain(future);
  });

  it('links a future block alongside a token', async() => {
    search(view, '1000', '999', [ token ]);
    await waitForSearch(() => expect(countdown()?.getAttribute('href')).toBe('/block/countdown/1000'));
    expect(text()).toContain(future);
    expect(text()).toMatch(/tokens/i);
  });

  it.each([ '9007199254740993', huge ])('keeps exact digits for future height %s', async term => {
    search(view, term, '9007199254740992');
    await waitForSearch(() => expect(countdown()?.getAttribute('href')).toBe(`/block/countdown/${ term }`));
    expect(text()).toContain(future);
  });

  it('leaves comma-separated text to ordinary search', async() => {
    search(view, '1,000', '100');
    await waitForSearch(() => expect(text()).toContain(view === 'results' ? 'Check the spelling' : 'No results found.'));
    expect(countdown()).toBeNull();
  });

  it('retains the block link for a real result without a timestamp', async() => {
    search(view, '1000', '999', [ { ...block1, block_number: 1000, timestamp: undefined } as unknown as typeof block1 ]);
    await waitForSearch(() => expect(document.querySelector(`a[href*="/block/${ block1.block_hash }"]`)).toBeTruthy());
    expect(countdown()).toBeNull();
    expect(text()).not.toContain(future);
  });
});

it('typing 1000 sends only the debounced quick search and redirect check', async() => {
  search('suggestions', '1000', '2000');
  await waitForSearch(() => expect(text()).toMatch(/Block 1,000|estimated time for this block/));
  const urls = fetchMock.mock.calls.map(([ input ]) => new URL(input instanceof Request ? input.url : String(input)));
  expect(urls.map(url => url.pathname).sort()).toEqual([ '/api/v2/search/check-redirect', '/api/v2/search/quick' ]);
  expect(urls.map(url => url.searchParams.get('q'))).toEqual([ '1000', '1000' ]);
});
