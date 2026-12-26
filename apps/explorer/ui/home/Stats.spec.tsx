// @vitest-environment jsdom

import React from 'react';

import type { Block } from 'types/api/block';

import { SocketProvider } from 'lib/socket/context';
import * as blockMock from 'mocks/blocks/block';
import * as dailyTxsMock from 'mocks/stats/daily_txs';
import * as statsMock from 'mocks/stats/index';
import { render, routerState } from 'ui/shared/layout/testWrapper';
import { describe, it, expect, beforeEach, onTestFinished, vi } from 'vitest';
import { screen } from 'vitest/lib';
import { createTestSocket } from 'vitest/utils/socketServer';

vi.hoisted(() => {
  window.__envs = {
    ...window.__envs,
    NEXT_PUBLIC_STATS_API_HOST: '',
    NEXT_PUBLIC_IS_ACCOUNT_SUPPORTED: 'false',
    NEXT_PUBLIC_MARKETPLACE_CONFIG_URL: '',
  };
});

vi.mock('next/router', async() => (await import('ui/shared/layout/testWrapper')).nextRouterModule());

import { HomeRpcDataContextProvider } from './fallbacks/rpcDataContext';
import LatestBlocks from './LatestBlocks';
import Stats from './Stats';

const TOPIC = 'blocks:new_block';

const socketBlock = (offset: number): Block => ({
  ...blockMock.base,
  height: blockMock.base.height + offset,
  hash: `0x${ (1000 + offset).toString(16).padStart(64, '0') }`,
});

const totalBlocksCounter = (container: HTMLElement) => container
  .querySelector('[data-stat="total_blocks"] [data-value]')?.textContent;

const renderHomeStats = (socketUrl: string, onRender: React.ProfilerOnRenderCallback) => render(
  <SocketProvider url={ socketUrl }>
    <HomeRpcDataContextProvider>
      <React.Profiler id="home-stats" onRender={ onRender }>
        <Stats/>
      </React.Profiler>
      <LatestBlocks/>
    </HomeRpcDataContextProvider>
  </SocketProvider>,
);

// jsdom implements <path> as SVGElement and leaves the geometry methods of SVGGeometryElement out,
// so the chart line animation of the toolkit has nothing to measure without this shim.
if (!('getTotalLength' in SVGElement.prototype)) {
  Object.defineProperty(SVGElement.prototype, 'getTotalLength', { configurable: true, value: () => 0 });
}

const mockHomeApi = (stats = statsMock.base) => {
  fetchMock.mockResponse((request) => {
    const body = (() => {
      if (request.url.includes('/api/v2/main-page/blocks')) {
        return [ blockMock.base, blockMock.base2 ];
      }

      if (request.url.includes('/api/v2/stats/charts/transactions')) {
        return dailyTxsMock.base;
      }

      if (request.url.includes('/api/v2/stats')) {
        return stats;
      }

      return {};
    })();

    return { body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } };
  });
};

vi.setConfig({ testTimeout: 60_000 });

describe('Stats', () => {
  beforeEach(() => {
    routerState.pathname = '/';
    routerState.query = {};
    fetchMock.resetMocks();
    mockHomeApi();
  });

  it('places history alongside the metrics and keeps three extra counters below', async() => {
    const { container } = render(<Stats/>);

    await screen.findByText('30,215,608');

    expect(Array.from(container.querySelectorAll('[data-stat]')).map((item) => item.getAttribute('data-stat')))
      .toEqual([ 'total_txs', 'average_block_time', 'wallet_addresses', 'gas_tracker', 'total_blocks' ]);
    const tiles = container.querySelector('[data-label="home-summary"]') as HTMLElement;
    const history = container.querySelector('[data-label="home-stats-history"]') as HTMLElement;
    expect(tiles.contains(history)).toBeTruthy();
  });

  it('uses the stats fields for the block total, wallet count and gas price', async() => {
    const { container } = render(<Stats/>);

    await screen.findByText('30,215,608');

    expect(container.querySelector('[data-stat="total_blocks"] h2')?.textContent).toBe('Total blocks');
    expect(totalBlocksCounter(container)).toBe('30,215,608');
    expect(container.querySelector('[data-stat] [data-loading]')).toBeNull();
    expect(container.querySelector('[data-stat="wallet_addresses"] [data-value]')?.textContent).toBe('19,667,249');
    expect(container.querySelector('[data-stat="gas_tracker"] [data-value]')?.textContent).toBe('23.75 Gwei');
  });

  it('pairs the transaction total with the UTC day rate and height with average time', async() => {
    vi.useFakeTimers({ toFake: [ 'Date' ] });
    vi.setSystemTime(new Date('2026-01-01T12:00:00Z'));
    onTestFinished(() => {
      vi.useRealTimers();
    });
    const { container } = render(<Stats/>);

    await screen.findByText('82,258,122');

    expect(screen.getByText('Transactions')).toBeTruthy();
    expect(container.textContent).toContain('(0.6 TPS)');
    expect(container.querySelector('[data-stat="total_txs"] [data-value]')?.textContent).toBe('82,258,122');
    expect(screen.getByText('Latest block')).toBeTruthy();
    expect(container.querySelector('[data-stat="average_block_time"] [data-value]')?.textContent).toBe('6.2s');
  });

  it.each([
    [ '12:00:00', '2026-01-01T18:00:00Z', '26815', '(0.6 TPS)' ],
    [ '23:59:50', '2026-01-02T00:00:10Z', '26815', undefined ],
    [ '23:59:50', '2026-01-02T12:00:00Z', '26815', undefined ],
    [ '00:00:30', '2026-01-01T00:02:00Z', '30', undefined ],
    [ '00:01:00', '2026-01-01T00:01:00Z', '60', '(1.0 TPS)' ],
    [ '12:00:00', '2026-01-01T12:00:00Z', null, undefined ],
  ] as const)('uses the %s UTC answer at %s with count %s', async(received, drawn, count, expected) => {
    vi.useFakeTimers({ toFake: [ 'Date' ] });
    onTestFinished(() => {
      vi.useRealTimers();
    });
    vi.setSystemTime(new Date(`2026-01-01T${ received }Z`));
    mockHomeApi({ ...statsMock.base, transactions_today: count });
    const { container, rerender } = render(<Stats/>);
    expect(container.textContent).not.toContain('TPS');
    await screen.findByText('82,258,122');
    if (received === '23:59:50') expect(container.textContent).toContain('(0.3 TPS)');

    vi.setSystemTime(new Date(drawn));
    rerender(<Stats/>);
    if (expected) expect(container.textContent).toContain(expected);
    else expect(container.textContent).not.toContain('TPS');
  });

  it('keeps API totals and history unchanged while the latest block list flushes', async() => {
    const socket = await createTestSocket();

    try {
      const commits: Array<string> = [];
      const { container } = renderHomeStats(socket.url, (id, phase) => {
        commits.push(phase);
      });

      await screen.findByText('30,215,608');

      await vi.waitFor(() => {
        expect(container.querySelector('[data-latest-block]')?.getAttribute('data-latest-block')).toBe(String(blockMock.base.height));
        expect(totalBlocksCounter(container)).toBe('30,215,608');
      }, { timeout: 30_000, interval: 100 });

      await socket.join(TOPIC);

      // One message whose flush lands on a cadence tick, so the burst that follows sits inside one
      // cadence instead of straddling two of them.
      socket.send(TOPIC, 'new_block', { average_block_time: '1000', block: socketBlock(1) });

      await vi.waitFor(() => {
        expect(container.querySelector('[data-latest-block]')?.getAttribute('data-latest-block')).toBe(String(blockMock.base.height + 1));
        expect(totalBlocksCounter(container)).toBe('30,215,608');
      }, { timeout: 30_000, interval: 50 });

      await new Promise((resolve) => {
        setTimeout(resolve, 300);
      });

      const untouched = Array.from(container.querySelectorAll('[data-stat]'));
      const mutations: Array<MutationRecord> = [];
      const observer = new MutationObserver((records) => {
        mutations.push(...records);
      });
      untouched.forEach((element) => observer.observe(element, { childList: true, characterData: true, subtree: true }));

      const historyTitle = container.querySelector('[data-label="home-stats-history"] [data-title]')?.textContent;
      const commitsBeforeBurst = commits.length;

      for (let offset = 2; offset <= 21; offset++) {
        socket.send(TOPIC, 'new_block', { average_block_time: '1000', block: socketBlock(offset) });
        await new Promise((resolve) => {
          setTimeout(resolve, 20);
        });
      }

      expect(commits.length - commitsBeforeBurst).toBe(0);
      expect(container.querySelector('[data-latest-block]')?.getAttribute('data-latest-block')).toBe(String(blockMock.base.height + 1));
      expect(totalBlocksCounter(container)).toBe('30,215,608');

      await vi.waitFor(() => {
        expect(container.querySelector('[data-latest-block]')?.getAttribute('data-latest-block')).toBe(String(blockMock.base.height + 21));
        expect(totalBlocksCounter(container)).toBe('30,215,608');
        expect(container.querySelector('[data-label="home-summary"] a[href^="/block/"]')?.textContent)
          .toBe((blockMock.base.height + 21).toLocaleString());
      }, { timeout: 30_000, interval: 50 });

      expect(mutations).toHaveLength(0);
      expect(container.querySelector('[data-label="home-stats-history"] [data-title]')?.textContent).toBe(historyTitle);

      observer.disconnect();
    } finally {
      await socket.close();
    }
  });

  it('titles the history card with the last fourteen days', async() => {
    const { container } = render(<Stats/>);

    await screen.findByText('30,215,608');

    const column = container.querySelector('[data-label="home-stats-history"]') as HTMLElement;

    expect(column.querySelector('[data-title]')?.textContent).toBe('Blockscout transaction history in 14 days');
  });

  it('shows the native price with its signed change and market cap', async() => {
    const { container } = render(<Stats/>);
    await screen.findByText('30,215,608');

    const summary = container.querySelector('[data-label="home-summary"]')!;
    expect(summary.textContent).toContain('$0.001997 (-7.42%)');
    expect(summary.textContent).toContain('$330,809.96');
    expect(summary.textContent).not.toContain('BTC');
  });
});
