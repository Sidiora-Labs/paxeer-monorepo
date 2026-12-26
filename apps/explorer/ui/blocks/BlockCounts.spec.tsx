// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import React from 'react';

import type { Block, BlocksResponse } from 'types/api/block';

import { getResourceKey } from 'lib/api/useApiQuery';
import { SocketProvider } from 'lib/socket/context';
import { base } from 'mocks/blocks/block';
import * as statsMock from 'mocks/stats/index';
import AddressBlocksValidated from 'ui/address/AddressBlocksValidated';
import AddressBlocksValidatedListItem from 'ui/address/blocksValidated/AddressBlocksValidatedListItem';
import { HomeRpcDataContextProvider } from 'ui/home/fallbacks/rpcDataContext';
import LatestBlocks from 'ui/home/LatestBlocks';
import Blocks from 'ui/pages/Blocks';
import { render, routerState } from 'ui/shared/layout/testWrapper';
import { expect, it, vi } from 'vitest';
import { createTestSocket } from 'vitest/utils/socketServer';

vi.mock('next/router', async() => (await import('ui/shared/layout/testWrapper')).nextRouterModule());

const pending = { ...base, transactions_count: null, price_update_count: null };
const hash = base.miner.hash;
const pages = [
  {
    pathname: '/',
    key: getResourceKey('general:homepage_blocks'),
    view: <HomeRpcDataContextProvider><LatestBlocks/></HomeRpcDataContextProvider>,
    selector: '[data-label="block-validator"] > :last-child',
  },
  {
    pathname: '/blocks',
    key: getResourceKey('general:blocks', { queryParams: { type: 'block' } }),
    view: <Blocks/>,
    selector: 'table[aria-label="Blocks"] tbody td:nth-child(3)',
  },
  {
    pathname: '/address/[hash]',
    key: getResourceKey('general:address_blocks_validated', { pathParams: { hash } }),
    view: <AddressBlocksValidated/>,
    selector: 'table[aria-label="Blocks validated"] tbody td:nth-child(3)',
  },
];

it.each(pages)('keeps independent counts through live updates and refetches on $pathname', async({ pathname, key, view, selector }) => {
  const socket = await createTestSocket();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const home = pathname === '/';
  const topic = pathname === '/address/[hash]' ? `blocks:${ hash.toLowerCase() }` : 'blocks:new_block';
  const items = () => {
    const data = client.getQueryData<Array<Block> | BlocksResponse>(key);
    return Array.isArray(data) ? data : data?.items;
  };
  const send = (block: Block) => socket.send(topic, 'new_block', { average_block_time: '200', block });
  routerState.pathname = pathname;
  routerState.query = { hash };
  fetchMock.resetMocks();
  fetchMock.mockResponse(request => {
    const response = home ? [ pending ] : { items: [ pending ], next_page_params: null };
    const body = request.url.includes('/stats') ? statsMock.base : response;
    return { body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } };
  });
  const { container, unmount } = render(
    <QueryClientProvider client={ client }>
      <SocketProvider url={ socket.url }>{ view }</SocketProvider>
    </QueryClientProvider>,
  );
  try {
    await socket.join(topic);
    const cell = container.querySelector(selector)!;
    expect(cell.textContent).toBe('—');
    send({ ...pending, transactions_count: 5 });
    send({ ...pending, price_update_count: 2 });
    send({ ...pending, size: 123 });
    await vi.waitFor(() => expect(items()?.[0].size).toBe(123), { timeout: 10000 });
    expect(items()).toEqual([ { ...base, size: 123, price_update_count: 2 } ]);
    await vi.waitFor(() => expect(cell.textContent).toBe(home ? '5 txns' : '5'));
    await client.refetchQueries({ queryKey: key });
    expect(items()).toEqual([ { ...base, price_update_count: 2 } ]);
    send({ ...pending, transactions_count: 0, price_update_count: 0 });
    await vi.waitFor(() => expect(cell.textContent).toBe(home ? '0 txns' : '0'), { timeout: 10000 });
    expect(items()?.[0].price_update_count).toBe(0);
    expect(container.querySelector(selector)).toBe(cell);
  } finally {
    unmount();
    client.clear();
    await socket.close();
  }
});

it('updates the mobile validated block count in place', () => {
  const { getByText, rerender } = render(<AddressBlocksValidatedListItem { ...pending } page={ 1 } isLoading={ false }/>);
  const row = getByText('Txn').parentElement!;
  expect(row.textContent).toBe('Txn—');
  rerender(<AddressBlocksValidatedListItem { ...base } page={ 1 } isLoading={ false }/>);
  expect(row.textContent).toBe('Txn5');
});
