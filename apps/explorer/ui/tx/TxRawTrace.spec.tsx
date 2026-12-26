// @vitest-environment jsdom

import { fireEvent, waitFor } from '@testing-library/react';
import React from 'react';

import * as txMock from 'mocks/txs/tx';
import { beforeEach, describe, expect, it, test } from 'vitest';

import {
  TxRawTrace, renderTransaction, rawTraceOnDemandCompletionReachesPanel, rawTraceEmptyCompletionReachesPanel,
} from './txDetailsRpcAndTrace.fixtures';
import type { TxQuery } from './useTxQuery';

const buildTxQuery = (data: typeof txMock.base | undefined, overrides: Partial<TxQuery> = {}): TxQuery => ({
  data,
  isError: false,
  isPending: false,
  isPlaceholderData: false,
  socketStatus: undefined,
  setRefetchEnabled: () => undefined,
  ...overrides,
} as unknown as TxQuery);

describe('TxRawTrace', () => {
  beforeEach(() => {
    fetchMock.resetMocks();
    fetchMock.mockResponse(JSON.stringify([]), { headers: { 'Content-Type': 'application/json' } });
  });

  it('heads the shared table card with the raw trace title', () => {
    const { container } = renderTransaction(<TxRawTrace txQuery={ buildTxQuery(txMock.base) }/>, txMock.base.hash);

    expect(container.querySelector('[data-scan-table-card] [data-title]')?.textContent).toBe('Raw trace');
  });

  it('renders the trace snippet inside the card body', () => {
    const { container } = renderTransaction(<TxRawTrace txQuery={ buildTxQuery(txMock.base) }/>, txMock.base.hash);

    const body = container.querySelector('[data-scan-table-card] [data-body]');

    expect(body?.querySelector('section')).not.toBeNull();
    expect(body?.textContent).toContain('[]');
  });

  it('retries indexing ten times two seconds apart, then waits for a manual retry', async() => {
    const requests: Array<number> = [];
    fetchMock.mockResponse(async(request) => {
      if (!request.url.includes('/raw-trace')) {
        return { body: '[]', headers: { 'Content-Type': 'application/json' } };
      }
      requests.push(Date.now());
      return {
        status: requests.length <= 11 ? 503 : 200,
        body: requests.length <= 11 ? JSON.stringify({ message: 'Trace is not ready yet' }) : '[]',
        headers: { 'Content-Type': 'application/json' },
      };
    });
    const panel = renderTransaction(<TxRawTrace txQuery={ buildTxQuery(txMock.base) }/>, txMock.base.hash);

    await panel.findByText(/Trace is not ready yet/);
    expect(panel.queryByRole('alert')).toBeNull();
    expect(panel.queryByText('Try again')).toBeNull();
    const button = await panel.findByRole('button', { name: 'Try again' }, { timeout: 30000 });
    expect(requests).toHaveLength(11);
    requests.slice(1).forEach((time, index) => expect(time - requests[index]).toBeGreaterThanOrEqual(1990));
    fireEvent.click(button);
    await panel.findByText('No trace entries found.');
    expect(requests).toHaveLength(12);
  }, 40000);

  it('explains expired traces without an alert or another request', async() => {
    fetchMock.mockResponse(JSON.stringify({ message: 'Trace is no longer available' }), {
      status: 404, headers: { 'Content-Type': 'application/json' },
    });
    const panel = renderTransaction(<TxRawTrace txQuery={ buildTxQuery(txMock.base) }/>, txMock.base.hash);

    await panel.findByText('The network keeps traces of recent transactions only.');
    expect(panel.queryByRole('alert')).toBeNull();
    expect(panel.queryByText('Try again')).toBeNull();
    await new Promise((resolve) => setTimeout(resolve, 2200));
    expect(fetchMock.mock.calls.filter(([ url ]) => String(url).includes('/raw-trace'))).toHaveLength(1);
  });

  it('keeps unrelated missing transactions distinct from expired traces', async() => {
    fetchMock.mockResponse(JSON.stringify({ message: 'Not found' }), {
      status: 404, headers: { 'Content-Type': 'application/json' },
    });
    const panel = renderTransaction(<TxRawTrace txQuery={ buildTxQuery(txMock.base) }/>, txMock.base.hash);
    await waitFor(() => expect(panel.container.textContent).toContain('Something went wrong'));
  });

  it('waits for a pending transaction instead of asking for its trace', () => {
    const { container } = renderTransaction(<TxRawTrace txQuery={ buildTxQuery(txMock.pending) }/>, txMock.base.hash);

    expect(container.textContent).toContain('This transaction is pending confirmation.');
    expect(container.querySelector('[data-scan-table-card]')).toBeNull();
  });

  it('reports a failed transaction request instead of the card', () => {
    const { container } = renderTransaction(<TxRawTrace txQuery={ buildTxQuery(undefined, { isError: true }) }/>, txMock.base.hash);

    expect(container.textContent).toContain('Something went wrong');
    expect(container.querySelector('[data-scan-table-card]')).toBeNull();
  });
});

test(rawTraceOnDemandCompletionReachesPanel, rawTraceOnDemandCompletionReachesPanel, 10000);
test(rawTraceEmptyCompletionReachesPanel, rawTraceEmptyCompletionReachesPanel);
