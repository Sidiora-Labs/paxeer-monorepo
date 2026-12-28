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
import { act, renderHook } from 'vitest/lib';
import { createTestSocket } from 'vitest/utils/socketServer';

import useBlocksNewBlock from './useBlocksNewBlock';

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

function blockAt(offset: number): Block {
  const height = base.height + offset;
  return { ...pending, height, hash: `0x${ height.toString(16).padStart(64, '0') }` };
}

it.each([
  { ...pages[1], length: 75 },
  { ...pages[2], length: 75 },
  { ...pages[1], length: 50 },
])('counts distinct missing heights on $pathname with $length rows', async({ pathname, key, view, selector, length }) => {
  const socket = await createTestSocket();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const topic = pathname === '/blocks' ? 'blocks:new_block' : `blocks:${ hash.toLowerCase() }`;
  const send = (block: Block) => socket.send(topic, 'new_block', { average_block_time: '200', block });
  const page = {
    items: Array.from({ length }, (_, i) => blockAt(-i)),
    next_page_params: { block_number: base.height - length + 1, items_count: 50 },
  };
  routerState.pathname = pathname;
  routerState.query = { hash };
  fetchMock.resetMocks();
  fetchMock.mockResponse(request => ({
    body: JSON.stringify(request.url.includes('/stats') ? statsMock.base : page),
    headers: { 'Content-Type': 'application/json' },
  }));
  const { container, unmount } = render(
    <QueryClientProvider client={ client }>
      <SocketProvider url={ socket.url }>{ view }</SocketProvider>
    </QueryClientProvider>,
  );
  const notice = () => container.querySelector('tbody tr:first-child')?.textContent;
  const transactions = () => container.querySelector(selector)?.textContent;
  try {
    await socket.join(topic);
    send({ ...blockAt(0), transactions_count: 4 });
    await vi.waitFor(() => expect(transactions()).toBe('4'), { timeout: 10000 });
    expect(notice()).toBe('scanning new blocks...');

    for (const offset of [ 2, 4, 3 ]) {
      send(blockAt(offset));
    }
    for (const offset of [ 2, 3, 4 ]) {
      send({ ...blockAt(offset), transactions_count: 5, price_update_count: 2 });
    }
    send({ ...blockAt(3), hash: base.hash });
    send({ ...blockAt(0), transactions_count: 6 });
    await vi.waitFor(() => expect(transactions()).toBe('6'), { timeout: 10000 });
    expect(notice()).toBe('3 more blocks have come in');
    expect(client.getQueryData<BlocksResponse>(key)?.items).toHaveLength(length);

    page.items[0] = blockAt(4);
    await client.refetchQueries({ queryKey: key });
    send({ ...blockAt(4), transactions_count: 7, price_update_count: 3 });
    await vi.waitFor(() => expect(transactions()).toBe('7'), { timeout: 10000 });
    expect(notice()).toBe('3 more blocks have come in');
    expect(client.getQueryData<BlocksResponse>(key)?.items[0].price_update_count).toBe(3);
  } finally {
    unmount();
    client.clear();
    await socket.close();
  }
});

it('counts distinct fork hashes at one height afresh on each mount', async() => {
  for (const type of [ 'reorg', 'uncle' ] as const) {
    const socket = await createTestSocket();
    const client = new QueryClient();
    const key = getResourceKey('general:blocks', { queryParams: { type } });
    const items = Array.from({ length: 75 }, (_, i) => ({ ...blockAt(-i), type }));
    client.setQueryData(key, { items, next_page_params: null });
    const { result, unmount } = renderHook(() => useBlocksNewBlock({ type, isDisabled: false }), {
      wrapper: ({ children }) => (
        <QueryClientProvider client={ client }>
          <SocketProvider url={ socket.url }>{ children }</SocketProvider>
        </QueryClientProvider>
      ),
    });
    try {
      await socket.join('blocks:new_block');
      expect(result.current.newItemsCount).toBe(0);
      const send = (block: Block) => socket.send('blocks:new_block', 'new_block', { average_block_time: '200', block });
      // The cache sees the final message before React commits the batched counter.
      await act(async() => {
        for (let i = 1; i <= 150; i++) {
          const fork = { ...blockAt(i), height: base.height, type };
          send(fork);
          send({ ...fork, transactions_count: 3 });
        }
        send({ ...items[0], transactions_count: 4 });
        await vi.waitFor(() => expect(client.getQueryData<BlocksResponse>(key)?.items[0].transactions_count).toBe(4), { timeout: 10000 });
      });
      expect(result.current.newItemsCount).toBe(150);
    } finally {
      unmount();
      client.clear();
      await socket.close();
    }
  }
});

it('updates the mobile validated block count in place', () => {
  const { getByText, rerender } = render(<AddressBlocksValidatedListItem { ...pending } page={ 1 } isLoading={ false }/>);
  const row = getByText('Txn').parentElement!;
  expect(row.textContent).toBe('Txn—');
  rerender(<AddressBlocksValidatedListItem { ...base } page={ 1 } isLoading={ false }/>);
  expect(row.textContent).toBe('Txn5');
});
