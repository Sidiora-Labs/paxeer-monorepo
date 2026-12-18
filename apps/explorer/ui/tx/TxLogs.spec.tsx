// @vitest-environment jsdom

import { waitFor } from '@testing-library/react';
import React from 'react';

import type { Log, LogsResponseTx } from 'types/api/log';

import * as addressMock from 'mocks/address/address';
import * as decodedInputMock from 'mocks/txs/decodedInputData';
import * as txMock from 'mocks/txs/tx';
import { render, routerState } from 'ui/shared/layout/testWrapper';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('next/router', async() => (await import('ui/shared/layout/testWrapper')).nextRouterModule());

import TxLogs from './TxLogs';
import type { TxQuery } from './useTxQuery';

vi.setConfig({ testTimeout: 60_000 });

const transferLog: Log = {
  address: addressMock.withName,
  topics: [
    '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef',
    '0x000000000000000000000000d789a607ceac2f0e14867de4eb15b15c9ffb5859',
    '0x0000000000000000000000007d20a8d54f955b4483a66ab335635ab66e151c51',
    null,
  ],
  data: '0x0000000000000000000000000000000000000000000000000000000000000001',
  index: 0,
  decoded: decodedInputMock.withIndexedFields,
  transaction_hash: txMock.base.hash,
  block_timestamp: txMock.base.timestamp,
};

const spendLog: Log = {
  ...transferLog,
  index: 1,
  decoded: decodedInputMock.withoutIndexedFields,
};

const response = (items: Array<Log>): LogsResponseTx => ({ items, next_page_params: null });

const unverified = [ 1, 2, 3 ].map((index) => ({
  ...transferLog,
  index,
  decoded: null,
  address: { ...transferLog.address, is_verified: false, hash: '0x' + String(index).repeat(40) },
}));
const verified = { ...transferLog, decoded: null, address: { ...transferLog.address, is_verified: true } };

const rejectEveryLog = () => false;
const secondLog = (log: Log) => log.index === 2;

const buildTxQuery = (data: typeof txMock.base | undefined, overrides: Partial<TxQuery> = {}): TxQuery => ({
  data,
  isError: false,
  isPending: false,
  isPlaceholderData: false,
  socketStatus: undefined,
  setRefetchEnabled: () => undefined,
  ...overrides,
} as unknown as TxQuery);

describe('TxLogs', () => {
  beforeEach(() => {
    routerState.pathname = '/tx/[hash]';
    routerState.query = { hash: txMock.base.hash };
    fetchMock.resetMocks();
    fetchMock.mockResponse(
      JSON.stringify(response([ transferLog, spendLog ])),
      { headers: { 'Content-Type': 'application/json' } },
    );
  });

  it.each([
    { name: 'none', items: [ verified, transferLog ], expected: [] },
    { name: 'one', items: [ unverified[0] ], expected: [ unverified[0] ] },
    { name: 'several', items: unverified, expected: unverified },
    { name: 'mixed', items: [ unverified[0], verified, transferLog, unverified[2] ], expected: [ unverified[0], unverified[2] ] },
  ])('shows verification only on the affected logs ($name)', async({ items, expected }) => {
    fetchMock.mockResponse(JSON.stringify(response(items)), { headers: { 'Content-Type': 'application/json' } });
    const { container } = render(<TxLogs txQuery={ buildTxQuery(txMock.base) }/>);
    await waitFor(() => {
      expect(container.querySelectorAll('dl')).toHaveLength(items.length);
      expect(container.querySelectorAll('a[href$="/contract-verification"]')).toHaveLength(expected.length);
    }, { timeout: 10_000 });
    const alerts = container.querySelectorAll('[role="alert"]');
    expect(alerts).toHaveLength(expected.length ? 1 : 0);
    const links = Array.from(container.querySelectorAll('a[href$="/contract-verification"]'));
    expect(links.map(link => link.getAttribute('href'))).toEqual(expected.map(log => `/address/${ log.address.hash }/contract-verification`));
    if (expected.length === 1) {
      expect(alerts[0].textContent).toContain('verified. Verify the contract here');
      expect(alerts[0].parentElement?.querySelector('dl')).toBeTruthy();
    } else if (expected.length > 1) {
      expect(alerts[0].parentElement?.hasAttribute('data-receipt-logs')).toBe(true);
      links.forEach((link, index) => {
        expect(link.textContent).toBe('Not verified');
        expect(link.closest('dd')?.querySelector('a')?.getAttribute('href')).toContain(expected[index].address.hash);
      });
    }
  });

  it('groups only the logs left by the filter', async() => {
    fetchMock.mockResponse(JSON.stringify(response(unverified)), { headers: { 'Content-Type': 'application/json' } });
    const { container } = render(<TxLogs txQuery={ buildTxQuery(txMock.base) } logsFilter={ secondLog }/>);
    await waitFor(() => expect(container.textContent).toContain('Verify the contract here'));
    expect(container.textContent).not.toContain('Not verified');
  });

  it('holds the logs in individual cards under its own count line', async() => {
    const { container } = render(<TxLogs txQuery={ buildTxQuery(txMock.base) }/>);

    await waitFor(() => {
      expect(container.querySelector('[data-receipt-logs] [data-note]')?.textContent)
        .toBe('A total of 2 logs found');
    }, { timeout: 10_000 });

    expect(container.querySelector('[data-receipt-logs] [data-title]')?.textContent)
      .toBe('Transaction receipt event logs');
  });

  it('waits for the receipt before counting events', async() => {
    fetchMock.mockResponse(JSON.stringify(response([])), { headers: { 'Content-Type': 'application/json' } });
    const { container } = render(<TxLogs txQuery={ buildTxQuery(txMock.base) }/>);
    expect(container.textContent).toContain('Loading transaction logs');
    expect(container.textContent).not.toContain('logs found');
    await waitFor(() => expect(container.textContent).toContain('There are no logs for this transaction.'));
  });

  it('counts a single log in the singular', async() => {
    fetchMock.resetMocks();
    fetchMock.mockResponse(JSON.stringify(response([ transferLog ])), { headers: { 'Content-Type': 'application/json' } });

    const { container } = render(<TxLogs txQuery={ buildTxQuery(txMock.base) }/>);

    await waitFor(() => {
      expect(container.querySelector('[data-receipt-logs] [data-note]')?.textContent)
        .toBe('A total of 1 log found');
    });
  });

  it('renders every log it holds inside the card body', async() => {
    const { container } = render(<TxLogs txQuery={ buildTxQuery(txMock.base) }/>);

    await waitFor(() => {
      expect(container.querySelector('[data-receipt-logs] [data-note]')?.textContent)
        .toBe('A total of 2 logs found');
    });

    const body = container.querySelector('[data-receipt-logs]');

    expect(body?.querySelectorAll('dl')).toHaveLength(2);
    expect(body?.textContent).toContain('Transfer');
    expect(body?.textContent).toContain('CreditSpended');
  });

  it('says so when the filter leaves no log to show', async() => {
    const { container } = render(<TxLogs txQuery={ buildTxQuery(txMock.base) } logsFilter={ rejectEveryLog }/>);

    await waitFor(() => {
      const emptyText = Array.from(container.querySelectorAll('span'))
        .find((node) => node.textContent === 'There are no logs for this transaction.');

      expect(emptyText).toBeTruthy();
    }, { timeout: 10_000 });

    expect(container.querySelector('[data-receipt-logs]')).toBeNull();
  });

  it('waits for a pending transaction instead of asking for its logs', () => {
    const { container } = render(<TxLogs txQuery={ buildTxQuery(txMock.pending) }/>);

    expect(container.textContent).toContain('This transaction is pending confirmation.');
    expect(container.querySelector('[data-receipt-logs]')).toBeNull();
  });

  it('reports a failed transaction request instead of the card', () => {
    const { container } = render(<TxLogs txQuery={ buildTxQuery(undefined, { isError: true }) }/>);

    expect(container.textContent).toContain('Something went wrong');
    expect(container.querySelector('[data-receipt-logs]')).toBeNull();
  });
});
