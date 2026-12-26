// @vitest-environment jsdom

import React from 'react';

import { base as block } from 'mocks/blocks/block';
import { base as homeStats } from 'mocks/stats';
import Stats from 'ui/pages/Stats';
import { render, routerState } from 'ui/shared/layout/testWrapper';
import TxsStats from 'ui/txs/TxsStats';
import VerifiedContractsCounters from 'ui/verifiedContracts/VerifiedContractsCounters';
import { beforeEach, expect, it, vi } from 'vitest';
import { fireEvent, waitFor } from 'vitest/lib';

vi.hoisted(() => {
  window.__envs = { ...window.__envs, NEXT_PUBLIC_NETWORK_ID: '125', NEXT_PUBLIC_HISTORY_START: '2026-09-27', NEXT_PUBLIC_NETWORK_CURRENCY_SYMBOL: 'PAX' };
});
vi.mock('next/router', async() => (await import('ui/shared/layout/testWrapper')).nextRouterModule());

const counters = [
  [ 'totalBlocks', 'Total blocks', '31299174' ],
  [ 'averageBlockTime', 'Average block time', '0.1919191919191919' ],
  [ 'completedTxns', 'Completed txns', '716932' ],
  [ 'totalAccounts', 'Total accounts', '3307' ],
  [ 'totalTokens', 'Total tokens', '123' ],
  [ 'totalNativeCoinTransfers', 'Total PAX transfers', '887754' ],
  [ 'lastNewVerifiedContracts', 'Number of verified contracts today', '11' ],
  [ 'totalTxns', 'Total txns', '729880' ],
  [ 'unknown', 'Active validators', '1' ],
].map(([ id, title, value ]) => ({ id, title, value, description: '' }));
const gas = { id: 'networkUtilization', title: 'Network utilization', description: '', resolutions: [ 'DAY' ] };
const evm = { ...gas, id: 'newTxns', title: 'New transactions' };
const sections = [
  { id: 'transactions', title: 'Transactions', charts: [ evm, { ...evm, id: 'txnsGrowth' } ] },
  { id: 'gas', title: 'Gas', charts: [ gas, { ...gas, id: 'gasUsedGrowth' } ] },
  { id: 'contracts', title: 'Contracts', charts: [ { ...gas, id: 'verifiedContractsGrowth' }, { ...gas, id: 'unknown' } ] },
  { id: 'user_ops', title: 'User operations', charts: [] },
];
const today = new Date().toISOString().slice(0, 10);
const paths: Array<string> = [];
let answers: Record<string, unknown>;
const failed = new Set<string>();

beforeEach(() => {
  routerState.pathname = '/stats';
  routerState.query = {};
  failed.clear();
  paths.length = 0;
  answers = {
    '/api/v2/stats': { ...homeStats, total_blocks: '57022819', average_block_time: 212, total_transactions: '15867904' },
    '/api/v2/transactions/stats': { transactions_count_24h: '384824', transaction_fees_sum_24h: '13905900000000000000' },
    '/api/v2/paxeer-x/feed/markets': { items: [] },
    '/api/v2/main-page/blocks': [ block ],
    '/api/v2/stats/charts/transactions': { chart_data: [ { date: today, transactions_count: 40632, evm_transactions_count: 0 } ] },
    '/api/v2/stats/charts/market': { chart_data: [] },
    '/api/v2/stats/charts/secondary-coin-market': { chart_data: [] },
    '/api/v2/smart-contracts/counters': { verified_smart_contracts: '147' },
    '/api/v1/counters': { counters: [ ...counters, counters[3] ] },
    '/api/v1/lines': { sections },
    '/api/v1/lines/newTxns': { info: evm, chart: [ { date: today, value: '40632' } ] },
    '/api/v1/lines/networkUtilization': { info: gas, chart: [
      { date: today, value: '0.00015023677134712277' },
      { date: '2000-06-19', value: '0.00017039824054868524' },
    ] },
  };
  fetchMock.resetMocks();
  fetchMock.mockResponse(async(request) => {
    const path = new URL(request.url).pathname;
    paths.push(path);
    const status = failed.has(path) ? 502 : 200;
    return { status, body: JSON.stringify(await answers[path] ?? {}), headers: { 'Content-Type': 'application/json' } };
  });
});

it('adds only distinct service measures and uses a daily explorer count even when zero', async() => {
  const { container } = render(<Stats/>);
  const grid = '[data-stats-number-widgets]';
  const chart = '[data-chart-card="networkUtilization"] [data-chart-value]';
  await waitFor(() => expect(container.querySelector(chart)?.textContent).toBe('0.015 %'), { timeout: 15_000 });
  expect(container.querySelector('[data-network-stats-hero]')?.textContent).toContain('57,022,819');
  expect(container.querySelector('[data-scan-stat="Active validators"]')).toBeNull();
  expect(container.querySelectorAll(grid)).toHaveLength(1);
  const labels = Array.from(container.querySelectorAll(grid + ' [data-scan-stat]'), node => node.getAttribute('data-scan-stat'));
  expect(labels).toContain('Transactions (24h)');
  expect(labels.slice(-5)).toEqual([
    'Completed EVM transactions', 'Accounts that sent transactions', 'Total tokens', 'Total PAX transfers', 'Verified contracts today',
  ]);
  expect(labels).not.toContain('Total blocks');
  expect(container.querySelector('[data-chart-card="newEvmTxns"] [data-chart-value]')?.textContent).toBe('0');
  expect(container.querySelector('[data-chart-card="dailyTransactions"]')).toBeTruthy();
  expect(container.querySelector('[data-chart-card="coinPrice"]')).toBeTruthy();
  expect(paths.filter(path => path.startsWith('/api/v1/lines/'))).toEqual([ '/api/v1/lines/networkUtilization' ]);
  for (const id of [ 'contracts', 'user_ops' ]) {
    expect(container.querySelector(`[data-stats-section="${ id }"], [data-section-id="${ id }"], option[value="${ id }"]`)).toBeNull();
  }
  fireEvent.click(container.querySelector('[data-id="all"]')!);
  await waitFor(() => expect(container.querySelector(chart)?.textContent).toBe('0.015 %'), { timeout: 15_000 });
});

it('uses the EVM fallback only after history answers without the split', async() => {
  let finish: (value: unknown) => void = () => undefined;
  answers['/api/v2/stats/charts/transactions'] = new Promise(resolve => {
    finish = resolve;
  });
  const { container, findByText } = render(<Stats/>);
  await findByText('Total tokens');
  expect(paths).not.toContain('/api/v1/lines/newTxns');
  finish({ chart_data: [ { date: today, transactions_count: 384824 } ] });
  await waitFor(() => expect(container.querySelector('[data-chart-card="newTxns"] [data-chart-title]')?.textContent).toContain('EVM'));
  expect(container.querySelector('[data-chart-card="newEvmTxns"]')).toBeNull();
});

it('keeps explorer tiles and charts available during a service outage with a single notice', async() => {
  failed.add('/api/v1/counters');
  failed.add('/api/v1/lines');
  const { container, findByRole } = render(<Stats/>);
  await findByRole('status');
  expect(container.querySelectorAll('[role="status"]')).toHaveLength(1);
  expect(container.querySelector('[data-scan-stat="Transactions (24h)"] [data-value]')?.textContent).toBe('384,824');
  expect(container.querySelector('[data-chart-card="dailyTransactions"] [data-chart-value]')?.textContent).toBe('40,632');
  expect(container.querySelector('[data-chart-card="marketCap"]')).toBeTruthy();
});

it('links all transactions to explorer history and leaves the verified total unlinked', async() => {
  const { container, findByText } = render(<><TxsStats/><VerifiedContractsCounters/></>);
  await findByText('147');
  await waitFor(() => expect(container.querySelector('a[href="/stats/dailyTransactions"]')).toBeTruthy());
  expect(container.querySelector('a[href="/stats/verifiedContractsGrowth"]')).toBeNull();
  expect(paths).not.toContain('/api/v1/pages/transactions');
});

it('removes the only failing service line from the chooser and keeps the other charts', async() => {
  failed.add('/api/v1/lines/networkUtilization');
  const { container, findByText } = render(<Stats/>);
  await findByText('Some statistics are temporarily unavailable.', {}, { timeout: 15_000 });
  expect(container.querySelector('[data-section-id="gas"], option[value="gas"], [data-stats-section="gas"]')).toBeNull();
  expect(container.querySelector('[data-chart-card="dailyTransactions"]')).toBeTruthy();
  expect(container.querySelector('[data-scan-stat="Total tokens"]')).toBeTruthy();
});

it('excludes old points even when a service ignores the requested interval', async() => {
  answers['/api/v1/lines/networkUtilization'] = {
    info: gas, chart: [ { date: '2000-06-19', value: '0.00015023677134712277' } ],
  };
  const { container } = render(<Stats/>);
  const card = '[data-chart-card="networkUtilization"]';
  await waitFor(() => expect(container.querySelector(card + ' [data-chart-surface]')?.textContent).toBe('No data'), { timeout: 15_000 });
  expect(container.querySelector(card + ' [data-chart-value]')).toBeNull();
  fireEvent.click(container.querySelector('[data-id="all"]')!);
  await waitFor(() => expect(container.querySelector(card + ' [data-chart-value]')?.textContent).toBe('0.015 %'), { timeout: 15_000 });
});

it('dates cumulative explorer and service counters without dating height, daily or current values', async() => {
  answers['/api/v2/stats'] = {
    ...homeStats, total_evm_transactions: '9', total_price_submissions: '4', total_transactions: '13',
    total_gas_used: '400', gas_used_today: '100',
  };
  answers['/api/v2/transactions/stats'] = { total_price_updates_count: '4', price_updates_count_24h: '1' };
  const { container } = render(<Stats/>);
  await waitFor(() => {
    const dates = Array.from(container.querySelectorAll('[data-scan-stat] time'));
    expect(dates.map(date => date.closest('[data-scan-stat]')?.getAttribute('data-scan-stat'))).toEqual([
      'Total transactions', 'EVM transactions', 'Price submissions', 'Wallet addresses', 'Total gas used', 'Total price updates',
      'Completed EVM transactions', 'Accounts that sent transactions', 'Total tokens', 'Total PAX transfers',
    ]);
    expect(dates.every(date => date.textContent === 'since 27 Sep 2026')).toBe(true);
  }, { timeout: 15_000 });
});
