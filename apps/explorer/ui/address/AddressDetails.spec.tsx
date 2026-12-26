// @vitest-environment jsdom

import React from 'react';

import * as addressMock from 'mocks/address/address';
import * as countersMock from 'mocks/address/counters';
import * as paxeerXMock from 'mocks/paxeerX/unifiedAccount';
import * as tx from 'mocks/txs/tx';
import { render, routerState } from 'ui/shared/layout/testWrapper';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { waitFor } from 'vitest/lib';

vi.hoisted(() => {
  window.__envs = {
    ...window.__envs,
    NEXT_PUBLIC_PAXEER_X_ENABLED: 'true',
    NEXT_PUBLIC_NETWORK_ID: '125',
    NEXT_PUBLIC_ADDRESS_3RD_PARTY_WIDGETS: JSON.stringify(Array.from({ length: 10 }, (_, i) => 'widget-' + i)),
    NEXT_PUBLIC_ADDRESS_3RD_PARTY_WIDGETS_CONFIG_URL: 'https://localhost/widgets.json',
  };
});

vi.mock('next/router', async() => (await import('ui/shared/layout/testWrapper')).nextRouterModule());

// The address lists render fifty placeholder rows of real table items, which jsdom lays out well past the
// default per-test budget.
vi.setConfig({ testTimeout: 60_000 });

import AddressAnalytics from './AddressAnalytics';
import AddressDetails from './AddressDetails';
import useAddressCountersQuery from './utils/useAddressCountersQuery';
import useAddressQuery from './utils/useAddressQuery';

const HASH = addressMock.hash;

const json = (payload: unknown) => ({
  body: JSON.stringify(payload),
  headers: { 'Content-Type': 'application/json' },
});

const answer = (address: unknown, withUnifiedAccount: boolean, balances?: Promise<void>) => {
  fetchMock.mockResponse((request) => {
    const { pathname } = new URL(request.url);

    if (balances && pathname.endsWith('/tokens')) {
      return balances.then(() => json({ items: [], next_page_params: null }));
    }

    if (pathname === `/api/v2/addresses/${ HASH }`) {
      return Promise.resolve(json(address));
    }

    if (pathname === `/api/v2/addresses/${ HASH }/counters`) {
      return Promise.resolve(json(countersMock.forAddress));
    }

    if (pathname === `/api/v2/addresses/${ HASH }/unified`) {
      return withUnifiedAccount ?
        Promise.resolve(json(paxeerXMock.nativeUnifiedAccount)) :
        Promise.resolve({ ...json({ message: 'Not found' }), status: 404 });
    }

    if (pathname.endsWith('/transactions')) {
      const params = new URL(request.url).searchParams;
      const transaction = params.get('order') === 'asc' ? tx.base2 : tx.base;
      const items = params.get('filter') === 'from' ? [ { ...transaction, from: addressMock.withoutName } ] : [];
      return Promise.resolve(json({ items, next_page_params: null }));
    }
    return Promise.resolve(json({ items: [], next_page_params: null }));
  });
};

// The page owns both queries and hands them down, so the spec drives the real hooks the page uses.
const Harness = () => {
  const addressQuery = useAddressQuery({ hash: HASH });
  const countersQuery = useAddressCountersQuery({ hash: HASH, isLoading: addressQuery.isPlaceholderData });

  return (
    <>
      <AddressDetails addressQuery={ addressQuery } countersQuery={ countersQuery } isLoading={ addressQuery.isPlaceholderData }/>
      <AddressAnalytics addressQuery={ addressQuery } countersQuery={ countersQuery }/>
    </>
  );
};

const cardTitles = (container: HTMLElement) =>
  Array.from(container.querySelectorAll('[data-address-details] h2')).map((item) => item.textContent);

describe('AddressDetails', () => {
  beforeEach(() => {
    routerState.pathname = '/address/[hash]';
    routerState.query = { hash: HASH };
    fetchMock.resetMocks();
  });

  it('keeps ten configured widgets out of the inactive account cards', async() => {
    const account = {
      ...addressMock.eoa, name: null, creator_address_hash: null, creation_transaction_hash: null, ens_domain_name: null, token: null, has_tokens: false,
    };
    fetchMock.mockResponse(async(request) => {
      const path = new URL(request.url).pathname;
      if (path.endsWith('/unified')) {
        return json(paxeerXMock.nativeUnifiedAccount);
      }
      if (path.endsWith('/transactions')) {
        return json({ items: [], next_page_params: null });
      }
      return json(account);
    });
    const { container } = render(<Harness/>);
    await waitFor(() => expect(cardTitles(container)).toContain('Paxeer X account'));
    expect(container.querySelector('[data-address-details]')?.textContent).not.toContain('Widgets');
    expect(container.querySelector('[data-address-details]')?.textContent).not.toContain('Source code');
    expect(container.querySelector('[data-address-card="More Info"]')?.textContent).toContain('Transactions sentLatest—First—');
  });

  it('places account facts alongside Overview and More Info', async() => {
    answer(addressMock.validator, false);

    const { container } = render(<Harness/>);

    await waitFor(() => {
      expect(cardTitles(container)).toEqual([ 'Overview', 'More Info', 'Other info' ]);
    });

    expect(container.querySelectorAll('[data-address-details]')).toHaveLength(1);
    expect(container.querySelector('[data-address-balances]')).not.toBeNull();
  });

  it('heads the third card with the contract information when the address has no unified account', async() => {
    answer(addressMock.contract, false);

    const { container } = render(<Harness/>);

    await waitFor(() => {
      expect(cardTitles(container)).toEqual([ 'Overview', 'More Info', 'Contract info' ]);
    });

    expect(container.querySelector('[data-unified-account-link]')).toBeNull();
  });

  it('uses a stable abbreviation for unnamed implementations beside the copy button', async() => {
    const implementation = addressMock.contract.hash;
    answer({ ...addressMock.contract, implementations: [ { address_hash: implementation, name: null } ] }, false);

    const { container } = render(<Harness/>);
    await waitFor(() => {
      expect(container.querySelector('[data-address-details]')?.textContent)
        .toContain(`${ implementation.slice(0, 12) }...${ implementation.slice(-4) }`);
    });
  });

  it('shows source verification alongside unified contract identities', async() => {
    answer({ ...addressMock.contract, is_verified: true }, true);

    const { container } = render(<Harness/>);

    await waitFor(() => expect(cardTitles(container)).toContain('Paxeer X account'));
    const card = container.querySelector('[data-address-card="Paxeer X account"]');
    expect(card?.textContent).toContain('Source codeVerified');
    expect(card?.textContent).not.toContain('Account type');
  });

  it('counts transactions and transfers in Analytics and keeps the funding source in More Info', async() => {
    answer(addressMock.eoa, false);

    const { container } = render(<Harness/>);

    await waitFor(() => {
      expect(container.querySelector('[data-address-card="More Info"]')?.textContent).toContain('Funded by');
    });

    const moreInfo = container.querySelector('[data-address-card="More Info"]') as HTMLElement;

    await waitFor(() => {
      expect(container.querySelector('[data-stat-tile="Transactions"]')?.textContent)
        .toContain(Number(countersMock.forAddress.transactions_count).toLocaleString());
      expect(container.querySelector('[data-stat-tile="Transfers"]')?.textContent)
        .toContain(Number(countersMock.forAddress.token_transfers_count).toLocaleString());
    });

    await waitFor(() => {
      expect(moreInfo.querySelector(`a[href="/tx/${ tx.base.hash }"]`)).toBeTruthy();
      expect(moreInfo.querySelector(`a[href="/tx/${ tx.base2.hash }"]`)).toBeTruthy();
    });
    expect(moreInfo.textContent).toContain('Transactions sent');
    expect(moreInfo.textContent).toContain('Latest');
    expect(moreInfo.textContent).toContain('First');
  });

  it('names the creator instead of the funding source for a contract', async() => {
    answer(addressMock.contract, false);

    const { container } = render(<Harness/>);

    await waitFor(() => {
      const moreInfo = container.querySelector('[data-address-card="More Info"]') as HTMLElement;
      expect(moreInfo.textContent).toContain('Creator');
    });
  });

  it('shows a launchpad creation line when the data service has no origin', async() => {
    const originless = { ...addressMock.contract, creator_address_hash: null, creation_transaction_hash: null };
    const originTx = `0x${ '4'.repeat(64) }`;
    const originCreator = `0x${ '5'.repeat(40) }`;
    fetchMock.mockResponse(async(request) => {
      const { pathname } = new URL(request.url);
      if (pathname === `/api/v2/addresses/${ HASH }`) return json(originless);
      if (pathname.endsWith('/unified')) return Promise.resolve({ ...json({ message: 'Not found' }), status: 404 });
      if (pathname.endsWith('/contract-origin')) return json({ kind: 'created', transactionHash: originTx, creator: originCreator });
      if (pathname.endsWith('/transactions')) return json({ items: [], next_page_params: null });
      return json({ items: [], next_page_params: null });
    });
    const { container } = render(<Harness/>);
    await waitFor(() => expect(container.querySelector('[data-address-card="More Info"]')?.textContent).toContain('Created in transaction'));
    expect(container.querySelector('[data-address-card="More Info"]')?.textContent).toContain('by');
  });

  it('does not request contract origin when the data service already knows the creator', async() => {
    answer(addressMock.contract, false);
    const { container } = render(<Harness/>);
    await waitFor(() => expect(container.querySelector('[data-address-card="More Info"]')?.textContent).toContain('Creator'));
    expect(fetchMock.mock.calls.some(([ request ]) => String((request as Request).url || request).includes('/contract-origin'))).toBe(false);
  });

  it('replaces the third card with the unified account when the address has one', async() => {
    answer(addressMock.validator, true);

    const { container } = render(<Harness/>);

    await waitFor(() => {
      expect(cardTitles(container)).toEqual([ 'Overview', 'More Info', 'Paxeer X account' ]);
    });

    const unifiedCard = container.querySelector('[data-address-card="Paxeer X account"]') as HTMLElement;

    expect(Array.from(unifiedCard.querySelectorAll('[data-identity]')).map((item) => item.getAttribute('data-identity')))
      .toEqual([ 'evm', 'pax', 'did' ]);
    for (const [ kind, value ] of Object.entries(paxeerXMock.nativeUnifiedAccount.identities)) {
      expect(unifiedCard.querySelector(`[data-identity="${ kind }"]`)?.textContent).toContain(value);
    }
    expect(unifiedCard.querySelector('[data-unified-account-link]')?.getAttribute('href'))
      .toBe(`/paxeer-x/account/${ HASH }`);
  });

  it('address_links_unified_account_page', async() => {
    answer(addressMock.validator, true);

    const { container } = render(<Harness/>);

    await waitFor(() => {
      const link = container.querySelector('a[data-unified-account-link]');

      expect(link?.getAttribute('href')).toBe(`/paxeer-x/account/${ HASH }`);
      expect(link?.textContent).toBe('View unified account');
    });

    expect(container.querySelector('[data-kernel-account-link]')).toBeNull();
  });

  it('offers the token-holdings selector only for an address that holds tokens', async() => {
    answer(addressMock.eoa, false);

    const { container } = render(<Harness/>);

    await waitFor(() => {
      const overview = container.querySelector('[data-address-balances]') as HTMLElement;
      expect(overview.textContent).toContain('Token holdings');
    });
  });

  it('reserves the mobile selector space while token balances load', async() => {
    const balances = Promise.withResolvers<void>();
    answer(addressMock.eoa, false, balances.promise);

    const { container } = render(<Harness/>);
    try {
      await waitFor(() => {
        const placeholder = container.querySelector('[data-address-balances] [data-loading="true"]');
        const slot = placeholder?.parentElement?.parentElement;
        expect(slot && getComputedStyle(slot).minHeight).toBe('48px');
      });
    } finally {
      balances.resolve();
    }
  });
});
