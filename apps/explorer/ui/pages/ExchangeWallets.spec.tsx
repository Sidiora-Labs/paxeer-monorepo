// @vitest-environment jsdom

import React from 'react';

import { ADDRESS_REGISTRY } from 'lib/address/registry';
import { TableBody, TableRoot } from 'toolkit/chakra/table';
import { render } from 'ui/shared/layout/testWrapper';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from 'vitest/lib';

const queryState: Record<string, { data?: unknown; isPending: boolean; isError: boolean; isSuccess: boolean }> = {};

vi.mock('lib/api/useApiQuery', () => ({
  'default': vi.fn((resource: string) => queryState[resource]),
}));
vi.mock('next/router', async() => (await import('ui/shared/layout/testWrapper')).nextRouterModule());

import ExchangeWallets, { ExchangeWalletRow, getLatestActivity } from './ExchangeWallets';

const entry = ADDRESS_REGISTRY[0];

function loadedReads(overrides: Partial<typeof queryState> = {}) {
  Object.assign(queryState, {
    'general:address': { data: { coin_balance: '0' }, isPending: false, isError: false, isSuccess: true },
    'general:address_tabs_counters': { data: { token_balances_count: 51 }, isPending: false, isError: false, isSuccess: true },
    'general:address_txs': {
      data: { items: [ { hash: '0xolder', timestamp: '2026-12-24T10:00:00Z' } ] },
      isPending: false, isError: false, isSuccess: true,
    },
    'general:address_token_transfers': {
      data: { items: [ { transaction_hash: '0xnewer', timestamp: '2026-12-24T12:38:46Z' } ] },
      isPending: false, isError: false, isSuccess: true,
    },
    ...overrides,
  });
}

function renderRow() {
  return render(<TableRoot><TableBody><ExchangeWalletRow entry={ entry }/></TableBody></TableRoot>);
}

describe('exchange wallet rows', () => {
  beforeEach(() => {
    Object.keys(queryState).forEach(key => delete queryState[key]);
    loadedReads();
  });

  it('renders loaded values, the 50+ token limit and the newer activity', () => {
    renderRow();

    expect(screen.getByText('50+')).toBeTruthy();
    expect(screen.getByText('0')).toBeTruthy();
    expect(screen.getAllByRole('link').some(link => link.getAttribute('href')?.includes('0xnewer'))).toBe(true);
    expect(screen.getAllByText('Exchange wallet').length).toBeGreaterThan(0);
  });

  it('keeps the other cells when a balance read fails and never shows a zero fallback', () => {
    loadedReads({ 'general:address': { isPending: false, isError: true, isSuccess: false } });
    renderRow();

    expect(screen.getByText('—')).toBeTruthy();
    expect(screen.queryByText('0')).toBeNull();
    expect(screen.getByText('50+')).toBeTruthy();
  });

  it('shows no activity when either activity read fails', () => {
    loadedReads({ 'general:address_txs': { isPending: false, isError: true, isSuccess: false } });
    renderRow();

    expect(screen.getByText('—')).toBeTruthy();
    expect(screen.queryByRole('link', { name: /ago/ })).toBeNull();
  });

  it('selects the newer transaction or transfer', () => {
    expect(getLatestActivity(
      [ { hash: '0xold', timestamp: '2026-12-24T10:00:00Z' } ],
      [ { transaction_hash: '0xnew', timestamp: '2026-12-24T12:38:46Z' } ],
    )).toEqual({ hash: '0xnew', timestamp: '2026-12-24T12:38:46Z' });
  });

  it('renders the page from the registry', async() => {
    render(<ExchangeWallets/>);
    await waitFor(() => expect(screen.getAllByText('Azbit').length).toBeGreaterThan(0));
    expect(screen.getByText(/Wallets that exchanges use/)).toBeTruthy();
    expect(screen.queryByText(/Sidiora Labs/)).toBeNull();
    expect(screen.getAllByText('0xcD58a5…5016FF').length).toBeGreaterThan(0);
    expect(screen.getAllByText('0x61d2aC…18869B').length).toBeGreaterThan(0);
  });
});
