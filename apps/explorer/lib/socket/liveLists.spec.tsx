// @vitest-environment jsdom

import { type QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { setImmediate } from 'node:timers/promises';
import React, { act } from 'react';

import useQueryClientConfig from 'lib/api/useQueryClientConfig';
import { base as block } from 'mocks/blocks/block';
import { base as stats } from 'mocks/stats';
import { base as tx } from 'mocks/txs/tx';
import { HomeRpcDataContextProvider } from 'ui/home/fallbacks/rpcDataContext';
import LatestBlocks from 'ui/home/LatestBlocks';
import LatestTxs from 'ui/home/LatestTxs';
import Blocks from 'ui/pages/Blocks';
import { render, routerState } from 'ui/shared/layout/testWrapper';
import TxsTabs from 'ui/txs/TxsTabs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent } from 'vitest/lib';
import { createTestSocket } from 'vitest/utils/socketServer';

import { SocketProvider } from './context';

vi.mock('next/router', async() => (await import('ui/shared/layout/testWrapper')).nextRouterModule());

const paused = 'Live updates are paused. This list refreshes every 10 seconds.';
const options = { timeout: 600_000, reconnectAfterMs: () => 100 };
const lists = [
  { name: 'home blocks', path: '/', endpoint: '/main-page/blocks', view: <LatestBlocks/>, blocks: true },
  { name: 'home transactions', path: '/', endpoint: '/main-page/transactions', view: <LatestTxs/>, blocks: false },
  { name: 'blocks', path: '/blocks', endpoint: '/blocks', view: <Blocks/>, blocks: true },
  { name: 'transactions', path: '/txs', endpoint: '/transactions', view: <TxsTabs/>, blocks: false },
];

const hash = (height: number) => '0x' + height.toString(16).padStart(64, '0');
const blockAt = (height: number) => ({ ...block, height, hash: hash(height) });
const txAt = (height: number) => ({ ...tx, block_number: height, hash: hash(height) });

async function tick(ms: number) {
  await act(async() => {
    await vi.advanceTimersByTimeAsync(ms);
    await setImmediate();
    await setImmediate();
  });
}

function visibility(state: DocumentVisibilityState) {
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(state);
  act(() => {
    document.dispatchEvent(new Event('visibilitychange'));
  });
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe.each(lists)('$name', ({ path, endpoint, view, blocks }) => {
  const home = path === '/';
  const topic = blocks ? 'blocks:new_block' : 'transactions:new_transaction';

  async function start({ page = 1, reduced = false, pending = false, count = 1 } = {}) {
    const socket = await createTestSocket(true);
    vi.useFakeTimers({ toFake: [ 'Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval' ] });
    if (reduced) {
      const media = window.matchMedia;
      vi.spyOn(window, 'matchMedia').mockImplementation(query => ({ ...media(query), matches: query.includes('reduced-motion') || media(query).matches }));
    }
    routerState.pathname = path;
    routerState.query = { ...page > 1 && { page: String(page) }, ...pending && { tab: 'pending' } };
    const requests: Array<string> = [];
    const response = { heights: Array.from({ length: count }, (_, i) => 100 - i), status: 200 };
    fetchMock.resetMocks();
    fetchMock.mockResponse(request => {
      const url = new URL(request.url);
      const list = url.pathname === '/api/v2' + endpoint;
      if (list) requests.push(url.search);
      const items = response.heights.map(height => blocks ? blockAt(height) : txAt(height));
      const snapshot = home ? items : { items, next_page_params: blocks ? { block_number: 100, items_count: 50 } : null };
      const body = list ? snapshot : stats;
      return { body: JSON.stringify(body), status: list ? response.status : 200, headers: { 'Content-Type': 'application/json' } };
    });

    let client: QueryClient;
    function Provider() {
      client = useQueryClientConfig();
      return (
        <QueryClientProvider client={ client }>
          <SocketProvider url={ socket.url } options={ options }>
            <HomeRpcDataContextProvider>{ view }</HomeRpcDataContextProvider>
          </SocketProvider>
        </QueryClientProvider>
      );
    }
    const { container, unmount } = render(<Provider/>);
    const close = async() => {
      unmount();
      client.clear();
      await socket.close();
    };
    try {
      await tick(10);
      await tick(10);
      const rows = (height: number) => container.querySelectorAll(`a[href="${ blocks ? '/block/' + height : '/tx/' + hash(height) }"]`).length;
      expect(rows(100)).toBe(1);
      if (page === 1) await socket.join(pending ? 'transactions:new_pending_transaction' : topic);
      return {
        close, socket, requests, response, rows, container,
        text: () => container.textContent,
        accept: async() => {
          socket.accept(topic);
          await tick(5);
          await tick(5);
        },
      };
    } catch (error) {
      await close();
      throw error;
    }
  }

  it('waits for a join, polls visible rows, backs off on errors and resets after success', async() => {
    const list = await start();
    try {
      expect(list.requests).toHaveLength(1);
      await tick(4_900);
      expect(list.text()).not.toContain(paused);
      await tick(100);
      expect(list.text()).toContain(paused);
      list.response.heights = [ 101, 101, 100 ];
      await tick(4_900);
      expect(list.requests).toHaveLength(1);
      await tick(100);
      expect(list.requests).toHaveLength(2);
      expect(list.rows(101)).toBe(1);
      list.response.heights = [ 99 ];
      await tick(10_000);
      expect(list.requests).toHaveLength(3);
      expect(list.rows(101)).toBe(1);
      for (const [ i, delay ] of [ 20_000, 40_000, 60_000, 60_000 ].entries()) {
        list.response.status = i % 2 ? 429 : 503;
        await tick(i ? 100 : 10_000);
        expect(list.requests).toHaveLength(4 + i);
        expect(list.rows(101)).toBe(1);
        await tick(delay - 100);
        expect(list.requests).toHaveLength(4 + i);
      }
      list.response.status = 200;
      list.response.heights = [ 102 ];
      await tick(100);
      expect(list.requests).toHaveLength(8);
      expect(list.rows(102)).toBe(1);
      await tick(10_000);
      expect(list.requests).toHaveLength(9);
      visibility('hidden');
      await tick(60_000);
      expect(list.requests).toHaveLength(9);
      visibility('visible');
      await tick(10_000);
      expect(list.requests).toHaveLength(10);
    } finally {
      await list.close();
    }
  });

  it('recovers a lost connection with one final read and clears the notice and counts', async() => {
    const list = await start();
    try {
      await list.accept();
      await tick(20_000);
      expect(list.requests).toHaveLength(1);
      if (blocks) {
        list.socket.send(topic, 'new_block', { block: blockAt(102) });
      } else {
        list.socket.send(topic, 'transaction', { transaction: 2 });
      }
      await tick(5);
      await tick(2_100);
      if (blocks && !home) expect(list.text()).toContain('1 more block');
      if (!blocks) expect(list.text()).toContain(home ? '2 more transactions' : '2 new transactions');
      list.socket.disconnect();
      await tick(10);
      await tick(150);
      await list.socket.join(topic);
      expect(list.text()).toContain(paused);
      list.response.heights = [ 102, 101, 100 ];
      await tick(10_000);
      expect(list.requests).toHaveLength(2);
      expect(list.rows(102)).toBe(1);
      list.response.heights = [ 103, 102, 101 ];
      await list.accept();
      expect(list.requests).toHaveLength(3);
      expect(list.rows(103)).toBe(1);
      expect(list.text()).not.toContain(paused);
      expect(list.text()).not.toMatch(/\d+ (more|new) (block|transaction)/);
      await tick(60_000);
      expect(list.requests).toHaveLength(3);
    } finally {
      await list.close();
    }
  });

  it('defers the last read until visible when the channel joins in the background', async() => {
    const list = await start();
    try {
      visibility('hidden');
      await tick(5_000);
      await tick(30_000);
      await list.accept();
      expect(list.requests).toHaveLength(1);
      visibility('visible');
      await tick(30_000);
      expect(list.requests).toHaveLength(2);
      expect(list.text()).not.toContain(paused);
    } finally {
      await list.close();
    }
  });

  if (home) {
    it('refreshes the snapshot with reduced motion', async() => {
      const list = await start({ reduced: true });
      try {
        list.response.heights = [ 101 ];
        await tick(5_000);
        await tick(10_000);
        expect(list.requests).toHaveLength(2);
        expect(list.rows(101)).toBe(1);
      } finally {
        await list.close();
      }
    });
  } else {
    it('does not poll page two', async() => {
      const list = await start({ page: 2 });
      try {
        await tick(5_000);
        await tick(60_000);
        expect(list.requests).toHaveLength(1);
        expect(list.text()).not.toContain(paused);
      } finally {
        await list.close();
      }
    });

    it('stops on the second local page even with the first server cursor', async() => {
      const list = await start({ count: 26 });
      try {
        const next = list.container.querySelector('button[aria-label="Next page"]')!;
        fireEvent.click(next);
        await tick(100);
        expect(list.rows(75)).toBe(1);
        await tick(30_000);
        expect(list.requests).toHaveLength(1);
        expect(list.text()).not.toContain(paused);
      } finally {
        await list.close();
      }
    });

    if (!blocks) {
      it('reads only the pending filter on its tab', async() => {
        const list = await start({ pending: true });
        try {
          await tick(5_000);
          await tick(10_000);
          expect(list.requests).toEqual([ '?filter=pending', '?filter=pending' ]);
        } finally {
          await list.close();
        }
      });
    }
  }
});
