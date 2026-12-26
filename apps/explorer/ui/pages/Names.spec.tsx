// @vitest-environment jsdom

import React from 'react';

import { render, routerState } from 'ui/shared/layout/testWrapper';
import { beforeEach, expect, it, vi } from 'vitest';
import { waitFor } from 'vitest/lib';

import NameDomain from './NameDomain';
import NameServices from './NameServices';
import SearchResults from './SearchResults';

vi.hoisted(() => {
  window.__envs = {
    ...window.__envs,
    NEXT_PUBLIC_NAME_SERVICE_API_HOST: window.location.origin,
    NEXT_PUBLIC_NAME_SERVICE_PROTOCOLS: '["pax"]',
  };
});

vi.setConfig({ testTimeout: 60_000 });

vi.mock('next/router', async() => (await import('ui/shared/layout/testWrapper')).nextRouterModule());
vi.mock('ui/snippets/header/HeaderDesktop', () => ({ 'default': () => null }));
vi.mock('ui/snippets/header/HeaderMobile', () => ({ 'default': () => null }));

const address = { hash: '0x0000000000000000000000000000000000000001' };
const domain = {
  id: '1',
  name: 'sample.pax',
  owner: address,
  resolved_address: address,
  protocol: { id: 'pax', short_name: 'PNS', title: 'Paxeer Name System', tld_list: [ 'pax' ] },
  registration_date: '2024-01-01T00:00:00Z',
  expiry_date: '2025-01-01T00:00:00Z',
  tokens: [],
};

beforeEach(() => {
  fetchMock.resetMocks();
  fetchMock.mockResponse(async(request) => {
    const url = new URL(request.url);
    const name = url.searchParams.get('name');
    const lookup = url.pathname.endsWith('/domains:lookup');
    const missing = lookup && name && name !== domain.name;
    const data = url.pathname.endsWith('/' + domain.name) ? domain : { items: lookup ? [ domain ] : [], next_page_params: null };
    return {
      status: missing ? 404 : 200,
      body: JSON.stringify(missing ? { error: { code: 'domain_not_found' } } : data),
      headers: { 'Content-Type': 'application/json' },
    };
  });
});

it.each([ 'sample.pax', 'samp' ])('finds %s separately from general search and links the name', async(q) => {
  routerState.pathname = '/search-results';
  routerState.query = { q };
  const { container } = render(<SearchResults/>);
  await waitFor(() => expect(container.querySelector('a[href*="/name-services/domains/sample.pax"]')).toBeTruthy(), { timeout: 12_000 });
});

it('keeps the search control when a name is missing', async() => {
  routerState.pathname = '/name-services';
  routerState.query = { name: 'missing.pax' };
  const { container } = render(<NameServices/>);
  await waitFor(() => expect(container.textContent).toContain('No results'), { timeout: 12_000 });
  expect(container.querySelector('input[placeholder="Search by name or address"]')).toBeTruthy();
});

it('uses indexed activity even if the browser is ahead of the chain', async() => {
  routerState.pathname = '/name-services/domains/[name]';
  routerState.query = { name: domain.name };
  const { container } = render(<NameDomain/>);
  await waitFor(() => expect(container.textContent).toContain('Active'), { timeout: 12_000 });
  expect(container.textContent).not.toContain('Expired');
  expect(container.textContent).toContain('Resolved address');
});

it.each([ 'expired', 'transferred' ])('withholds old records when a name has %s', async(state) => {
  routerState.pathname = '/name-services/domains/[name]';
  routerState.query = { name: domain.name };
  const items = state === 'expired' ? [] : [ { ...domain, owner: { hash: '0x0000000000000000000000000000000000000002' } } ];
  fetchMock.mockResponse(async(request) => ({
    body: JSON.stringify(new URL(request.url).pathname.endsWith('/' + domain.name) ? domain : { items }),
    headers: { 'Content-Type': 'application/json' },
  }));
  const { container } = render(<NameDomain/>);
  await waitFor(() => expect(container.textContent).toContain(state === 'expired' ? 'Expired' : 'Registration changed'), { timeout: 12_000 });
  expect(container.querySelector('a[href*="/address/"]')).toBeNull();
});
