// @vitest-environment jsdom

import React from 'react';

import * as addressMock from 'mocks/address/address';
import { base as addressTabCounters } from 'mocks/address/tabCounters';
import { render, routerState } from 'ui/shared/layout/testWrapper';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { waitFor } from 'vitest/lib';

vi.hoisted(() => {
  window.__envs = {
    ...window.__envs,
    NEXT_PUBLIC_NAVIGATION_LAYOUT: 'horizontal',
    NEXT_PUBLIC_PAXEER_X_ENABLED: 'true',
  };
});

vi.mock('next/router', async() => (await import('ui/shared/layout/testWrapper')).nextRouterModule());

// The address lists render placeholder rows of real table items, which jsdom lays out well past the
// default per-test budget.
vi.setConfig({ testTimeout: 60_000 });

import AddressPageContent from './Address';
import { addressDetailFixtures } from './LivePageConsumers.fixtures';

const HASH = addressMock.hash;

const tabTitles = (container: HTMLElement) =>
  Array.from(container.querySelectorAll('[role="tab"]')).map((item) => item.textContent ?? '');

async function renderLoadedAddress() {
  const result = render(<AddressPageContent/>);
  await waitFor(() => {
    expect(result.container.querySelector(`a[href="/tx/${ addressMock.contract.creation_transaction_hash }"]`)).not.toBeNull();
    expect(result.container.querySelector('[data-address-card="More Info"]')).not.toBeNull();
  });
  return result;
}

const unexpectedRequests: Array<string> = [];

describe('AddressPageContent', () => {
  beforeEach(() => {
    routerState.pathname = '/address/[hash]';
    routerState.query = { hash: HASH };
    fetchMock.resetMocks();
    unexpectedRequests.length = 0;
    fetchMock.mockResponse((request) => {
      const path = new URL(request.url).pathname;
      if (!addressDetailFixtures.has(path)) {
        unexpectedRequests.push(path);
        return Promise.reject(new Error(`Unexpected address request: ${ path }`));
      }
      return Promise.resolve({ body: JSON.stringify(addressDetailFixtures.get(path)), headers: { 'Content-Type': 'application/json' } });
    });
  });

  afterEach(() => {
    expect(unexpectedRequests).toEqual([]);
  });

  it('includes the creation transaction in analytics when the aggregate is zero', async() => {
    routerState.query = { hash: HASH, tab: 'analytics' };
    const counters = `/api/v2/addresses/${ HASH }/counters`;
    const tabs = `/api/v2/addresses/${ HASH }/tabs-counters`;
    const previous = addressDetailFixtures.get(counters);
    addressDetailFixtures.set(counters, { transactions_count: '0', token_transfers_count: '0', gas_usage_count: '0' });
    addressDetailFixtures.set(tabs, { ...addressTabCounters, transactions_count: 1 });
    try {
      const { container } = await renderLoadedAddress();
      await waitFor(() => expect(container.querySelector('a[href*="tab=txs"]')?.textContent).toBe('1'));
    } finally {
      addressDetailFixtures.set(counters, previous);
      addressDetailFixtures.set(tabs, addressTabCounters);
    }
  });

  it('heads the page with the kind and complete address', async() => {
    const { container } = await renderLoadedAddress();

    const heading = container.querySelector('h1')?.textContent ?? '';

    expect(heading).toBe('Contract');
    expect(container.querySelector('[data-title-row]')?.textContent).toContain(HASH);
    expect(heading.endsWith('details')).toBe(false);
    expect(container.querySelector('[aria-label="Address domains"], a[href*="/name-services/domains/"]')).toBeNull();
    expect(fetchMock.mock.calls.some(([ url ]) => /\/api\/v1\/(?:125\/)?(?:domains|addresses)/.test(String(url)))).toBe(false);
  });

  it('puts the icon action row beneath the title', async() => {
    const { container } = await renderLoadedAddress();

    expect(container.querySelector('[data-address-actions]')).toBeTruthy();
  });

  it('renders all three summary cards above the tab strip', async() => {
    const { container } = await renderLoadedAddress();

    const details = container.querySelector('[data-address-details]') as Element;
    const tabList = container.querySelector('[role="tablist"]') as Element;

    expect(details).toBeTruthy();
    expect(tabList).toBeTruthy();
    expect(details.querySelectorAll('h2')).toHaveLength(3);
    expect(details.querySelector('[data-address-balances]')).not.toBeNull();
    expect(details.compareDocumentPosition(tabList) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('opens on Transactions with each existing section available directly', async() => {
    const { container } = await renderLoadedAddress();

    await waitFor(() => {
      const titles = tabTitles(container);
      expect(titles).toEqual(expect.arrayContaining([
        'Transactions(50+)',
        `Internal transactions(${ addressTabCounters.internal_transactions_count })`,
        `Token transfers(${ addressTabCounters.token_transfers_count })`,
        `Tokens(${ addressTabCounters.token_balances_count })`,
        'Contract', 'Analytics', 'Coin balance history', 'Logs(50+)',
      ]));
      expect(container.querySelector('[data-tab="txs"]')?.getAttribute('aria-selected')).toBe('true');
      expect(container.querySelector('a[href^="/advanced-filter"]')).toBeTruthy();
    });
  });

  it('keeps portfolio links pointing to Tokens with balance history available directly', async() => {
    const { container, rerender } = await renderLoadedAddress();
    routerState.query = { hash: HASH, tab: 'portfolio' };
    rerender(<AddressPageContent/>);

    await waitFor(() => expect(tabTitles(container).some((title) => title.startsWith('Coin balance history'))).toBe(true));
    expect(container.querySelector('[data-tab="tokens"]')?.getAttribute('aria-selected')).toBe('true');
  });

  it('places the identifier and its controls in the title row', async() => {
    const { container } = await renderLoadedAddress();

    const row = container.querySelector('[data-title-row]') as HTMLElement;
    expect(row.querySelector('[data-entity-kind="address"]')).toBeTruthy();
    expect(row.querySelector('[aria-label="copy"]')).not.toBeNull();
    expect(row.querySelector('[aria-label="Show QR code"]')).not.toBeNull();
    expect(row.querySelector('h1')).toBeTruthy();

  });
});
