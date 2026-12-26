// @vitest-environment jsdom

import React from 'react';

import { SocketProvider } from 'lib/socket/context';
import * as blockMock from 'mocks/blocks/block';
import { render, routerState } from 'ui/shared/layout/testWrapper';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from 'vitest/lib';
import { createTestSocket } from 'vitest/utils/socketServer';

vi.mock('next/router', async() => (await import('ui/shared/layout/testWrapper')).nextRouterModule());

import BlockDetails from './BlockDetails';
import useBlockQuery from './useBlockQuery';

const responseInit = {
  headers: {
    'Content-Type': 'application/json',
  },
};

// The page hands the details card the query the block endpoint fills, so the spec drives the real
// hook against the repository's own payload rather than a hand-built query object.
const BlockDetailsWithQuery = ({ heightOrHash }: { heightOrHash: string }) => {
  const query = useBlockQuery({ heightOrHash });

  return <BlockDetails query={ query }/>;
};

const renderDetails = async() => {
  render(<BlockDetailsWithQuery heightOrHash={ String(blockMock.base.height) }/>);

  await screen.findByText('30,146,364');
};

const card = () => document.querySelector('[data-block-details-card]') as HTMLElement;

const labelsOf = (root: HTMLElement) =>
  Array.from(root.querySelectorAll('dt')).map((item) => item.textContent?.replace(/^\?|:$/g, ''));

const valuesOf = (root: HTMLElement) => Array.from(root.querySelectorAll('dd'));

describe('BlockDetails', () => {
  beforeEach(() => {
    routerState.pathname = '/block/[height_or_hash]';
    routerState.query = { height_or_hash: String(blockMock.base.height) };
    fetchMock.resetMocks();
    fetchMock.mockResponse(JSON.stringify(blockMock.base), responseInit);
  });

  it('carries the overview rows in the order the scan layout lists them', async() => {
    await renderDetails();

    expect(labelsOf(card())).toEqual([
      'Block height', 'Status', 'Timestamp', 'Validated by', 'Transactions',
      'Fee recipient', 'Block reward', 'Size', 'Gas used', 'Gas limit', 'Base fee per gas', 'Burnt fees',
    ]);
    expect(card().querySelectorAll('dl')).toHaveLength(3);
    const values = valuesOf(card());
    expect(values[1].textContent).toBe('Confirmed');
    expect(values[4].textContent).toBe('5 txns in this block');
    expect(values[6].textContent).toContain('1.02685360751');
    expect(values[7].textContent).toBe('2,448 bytes');
    expect(values[8].textContent).toContain('544,920');
    expect(values[8].textContent).toContain('4.36%');
    expect(values[11].textContent).toContain('0.0054492');
    expect(values[11].querySelector('svg')).not.toBeNull();
  });

  it('folds the rows the overview leaves out into the more details expander', async() => {
    await renderDetails();

    const expander = document.querySelector('[data-scan-expander]') as HTMLElement;

    expect(expander.getAttribute('data-open')).toBe('false');
    expect(expander.querySelector('[data-label]')?.textContent).toBe('More Details:');
    expect(expander.querySelector('[data-toggle]')?.textContent).toBe('+ Click to show more');

    fireEvent.click(expander.querySelector('[data-toggle]') as Element);

    await waitFor(() => {
      expect(expander.getAttribute('data-open')).toBe('true');
    });

    expect(labelsOf(expander)).toEqual([
      'Hash', 'Parent hash', 'State root', 'Nonce', 'Difficulty', 'Total difficulty', 'Extra data',
      'POA Mania Reward', 'Emission Reward', 'Priority fee / Tip',
    ]);
    expect(expander.textContent).toContain(blockMock.base.hash);
    expect(expander.textContent).toContain(blockMock.base.nonce);
    expect(expander.textContent).toContain('340,282,366,920,938,463,463,374,607,431,768,211,454');
    const field = expander.querySelector('[data-extra-data]') as HTMLTextAreaElement;
    expect(field.readOnly).toBe(true);
    expect(field.value).toBe(blockMock.base.extra_data);
  });

  it('names the price updates share of the transactions the block counts', async() => {
    fetchMock.mockResponse(JSON.stringify({ ...blockMock.base, transactions_count: 6, price_update_count: 1 }), responseInit);

    await renderDetails();

    expect(valuesOf(card())[4].textContent).toBe('6 txns including 1 price update in this block');
  });

  it('shows a dash until the transaction count is known', async() => {
    fetchMock.mockResponse(JSON.stringify({ ...blockMock.base, transactions_count: null, price_update_count: null }), responseInit);

    const socket = await createTestSocket();
    try {
      render(
        <SocketProvider url={ socket.url }>
          <BlockDetailsWithQuery heightOrHash={ String(blockMock.base.height) }/>
        </SocketProvider>,
      );
      await screen.findByText('30,146,364');
      await socket.join('blocks:new_block');
      const row = valuesOf(card())[4];
      expect(row.textContent).toBe('—');
      expect(row.querySelector('a')).toBeNull();
      socket.send('blocks:new_block', 'new_block', { block: { ...blockMock.base, transactions_count: 0 } });
      await waitFor(() => expect(row.textContent).toBe('0 txns in this block'));
      expect(valuesOf(card())[4]).toBe(row);
    } finally {
      await socket.close();
    }
  });

  it('takes the price update count from the block sent again on blocks:new_block', async() => {
    const socket = await createTestSocket();

    try {
      render(
        <SocketProvider url={ socket.url }>
          <BlockDetailsWithQuery heightOrHash={ String(blockMock.base.height) }/>
        </SocketProvider>,
      );

      await screen.findByText('30,146,364');
      await socket.join('blocks:new_block');

      expect(valuesOf(card())[4].textContent).toBe('5 txns in this block');

      socket.send('blocks:new_block', 'new_block', {
        average_block_time: '200',
        block: { ...blockMock.base, height: blockMock.base.height + 1, transactions_count: 8, price_update_count: 3 },
      });
      socket.send('blocks:new_block', 'new_block', {
        average_block_time: '200',
        block: { ...blockMock.base, transactions_count: 7, price_update_count: 2 },
      });

      await waitFor(() => {
        expect(valuesOf(card())[4].textContent).toBe('7 txns including 2 price updates in this block');
      });
    } finally {
      await socket.close();
    }
  });

  it('keeps each known socket count when the other count is null', async() => {
    const socket = await createTestSocket();

    try {
      render(
        <SocketProvider url={ socket.url }>
          <BlockDetailsWithQuery heightOrHash={ String(blockMock.base.height) }/>
        </SocketProvider>,
      );

      await screen.findByText('30,146,364');
      await socket.join('blocks:new_block');
      const send = (transactionCount: number | null, updateCount: number | null) => socket.send('blocks:new_block', 'new_block', {
        average_block_time: '200',
        block: { ...blockMock.base, transactions_count: transactionCount, price_update_count: updateCount },
      });

      send(null, 2);
      await waitFor(() => expect(valuesOf(card())[4].textContent).toBe('5 txns including 2 price updates in this block'));
      send(7, null);
      await waitFor(() => expect(valuesOf(card())[4].textContent).toBe('7 txns including 2 price updates in this block'));
      send(null, null);
      // The next frame confirms the preceding all-null frame has been processed.
      socket.send('blocks:new_block', 'new_block', { block: { ...blockMock.base, transactions_count: 8 } });
      await waitFor(() => expect(valuesOf(card())[4].textContent).toBe('8 txns including 2 price updates in this block'));
      socket.send('blocks:new_block', 'new_block', { block: { ...blockMock.base, transactions_count: undefined, price_update_count: 0 } });
      await waitFor(() => expect(valuesOf(card())[4].textContent).toBe('8 txns in this block'));
    } finally {
      await socket.close();
    }
  });
});
