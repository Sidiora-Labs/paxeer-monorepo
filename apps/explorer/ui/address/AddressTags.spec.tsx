// @vitest-environment jsdom

import React from 'react';

import { ADDRESS_REGISTRY } from 'lib/address/registry';
import { contract, hash } from 'mocks/address/address';
import Address from 'ui/pages/Address';
import { addressDetailFixtures } from 'ui/pages/LivePageConsumers.fixtures';
import { render, routerState } from 'ui/shared/layout/testWrapper';
import { expect, it, vi } from 'vitest';
import { waitFor } from 'vitest/lib';

vi.hoisted(() => {
  window.__envs = {
    ...window.__envs,
    NEXT_PUBLIC_METADATA_SERVICE_API_HOST: window.location.origin,
    NEXT_PUBLIC_METADATA_ADDRESS_TAGS_UPDATE_ENABLED: 'false',
  };
});

vi.mock('next/router', async() => (await import('ui/shared/layout/testWrapper')).nextRouterModule());

it('reserves the registry mark width before the image loads', async() => {
  const entry = ADDRESS_REGISTRY.find(({ kind }) => kind === 'launchpad');
  if (!entry) throw new Error('Missing contract fixture');
  routerState.pathname = '/address/[hash]';
  routerState.query = { hash: entry.address, tab: 'analytics' };
  fetchMock.mockResponse(async(request) => {
    const path = new URL(request.url).pathname.replace(entry.address, hash);
    const data = path.endsWith('/metadata') ? { addresses: {} } : addressDetailFixtures.get(path);
    return { body: JSON.stringify(data), headers: { 'Content-Type': 'application/json' } };
  });

  const { container } = render(<Address/>);
  await waitFor(() => {
    const mark = container.querySelector('[data-title-row] img')?.previousElementSibling;
    expect(mark && getComputedStyle(mark).width).toBe('40px');
  });
});

it('keeps the known proxy tag in the address header while metadata is pending', async() => {
  routerState.pathname = '/address/[hash]';
  routerState.query = { hash, tab: 'analytics' };
  const metadata = Promise.withResolvers<void>();
  let requested = false;
  fetchMock.mockResponse(async(request) => {
    const path = new URL(request.url).pathname;
    let data = addressDetailFixtures.get(path);
    if (path.endsWith('/metadata')) {
      requested = true;
      await metadata.promise;
      data = { addresses: {} };
    } else if (path === `/api/v2/addresses/${ hash }`) {
      data = { ...contract, private_tags: [], public_tags: [], watchlist_names: [] };
    }
    return { body: JSON.stringify(data), headers: { 'Content-Type': 'application/json' } };
  });

  const { container, queryByText } = render(<Address/>);
  const header = () => container.querySelector('[data-title-row]')?.nextElementSibling;
  try {
    await waitFor(() => {
      expect(requested).toBe(true);
      expect(header()?.textContent).toContain(contract.name);
    });
    expect(header()?.contains(queryByText('Proxy'))).toBe(true);
  } finally {
    metadata.resolve();
  }
});
