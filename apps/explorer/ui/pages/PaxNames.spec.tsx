// @vitest-environment jsdom

import React from 'react';

import generate from 'lib/metadata/generate';
import { nameResult } from 'lib/search/paxNames';
import { hash } from 'mocks/address/address';
import { protocolA } from 'mocks/ens/domain';
import { TableBody, TableRoot } from 'toolkit/chakra/table';
import SearchResultListItem from 'ui/searchResults/SearchResultListItem';
import SearchResultTableItem from 'ui/searchResults/SearchResultTableItem';
import EnsEntity from 'ui/shared/entities/ens/EnsEntity';
import { render, routerState } from 'ui/shared/layout/testWrapper';
import SearchBarSuggestDomain from 'ui/snippets/searchBar/SearchBarSuggest/SearchBarSuggestDomain';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { waitFor } from 'vitest/lib';

import Address from './Address';
import { addressDetailFixtures } from './LivePageConsumers.fixtures';
import NameDomain from './NameDomain';
import NameServices from './NameServices';

const replace = vi.hoisted(() => {
  window.__envs = {
    ...window.__envs,
    NEXT_PUBLIC_NAME_SERVICE_API_HOST: window.location.origin,
    NEXT_PUBLIC_NAME_SERVICE_PROTOCOLS: '["pax"]',
  };
  return vi.fn();
});

vi.mock('next/router', async() => {
  const { useRouter } = (await import('ui/shared/layout/testWrapper')).nextRouterModule();
  return { useRouter: () => ({ ...useRouter(), replace }) };
});

const domain = {
  id: '1',
  name: 'sample.pax',
  owner: { hash },
  resolved_address: { hash },
  protocol: { ...protocolA, id: 'pax', tld_list: [ 'pax' ] },
  registration_date: '2024-01-01T00:00:00Z',
  expiry_date: '2026-01-01T00:00:00Z',
  tokens: [],
};
const alias = { ...domain, name: 'other.pax', id: '2', active: false };

function respond(active?: boolean) {
  const primary = { ...domain, active };
  fetchMock.mockResponse(async(request) => {
    const url = new URL(request.url);
    const path = decodeURIComponent(url.pathname);
    const record = url.searchParams.get('name') === alias.name ? alias : primary;
    const data = (() => {
      if (path.endsWith('/domains/' + primary.name)) {
        return primary;
      }
      if (path.includes('/api/v1/') && path.endsWith('/addresses/' + hash)) {
        return { domain: primary, resolved_domains_count: 2 };
      }
      if (path.endsWith(':lookup')) {
        const items = url.searchParams.get('only_active') === 'true' && !record.active ? [] : [ record ];
        return { items, next_page_params: null };
      }
      return addressDetailFixtures.get(path) ?? { items: [] };
    })();
    return { body: JSON.stringify(data), headers: { 'Content-Type': 'application/json' } };
  });
}

beforeEach(() => {
  routerState.pathname = '/address/[hash]';
  routerState.query = { hash };
  fetchMock.resetMocks();
  replace.mockClear();
});

afterEach(() => {
  vi.useRealTimers();
});

it.each([ false, true ])('uses indexed activity %s in the address header and details despite a year of clock skew', async(active) => {
  vi.setSystemTime(new Date(active ? '2027-01-01' : '2025-01-01'));
  respond(active);
  const { container } = render(<Address/>);
  await waitFor(() => expect(container.textContent).toContain(domain.name), { timeout: 12_000 });
  const header = container.querySelector('a[href*="/name-services/domains/"]')?.closest('[data-entity]');
  const details = container.querySelector('[data-address-card="More Info"]');
  for (const section of [ header, details ]) {
    expect(section?.textContent).toContain(domain.name);
    expect(section?.textContent?.includes('Expired')).toBe(!active);
    expect(section?.querySelector('bdi[dir="ltr"]')?.textContent).toBe(domain.name);
  }
});

it('uses the indexed active lookup for an older response even when the clock is behind', async() => {
  vi.setSystemTime(new Date('2025-01-01'));
  respond();
  const { container } = render(<Address/>);
  await waitFor(() => expect(container.textContent).toContain(domain.name), { timeout: 12_000 });
  await waitFor(() => expect(container.textContent).toContain('Expired'));
});

it('resolves an expired alias to the address and identifies it separately from the current primary', async() => {
  routerState.query = { hash: alias.name };
  respond(true);
  const { container, rerender } = render(<Address/>);
  await waitFor(() => expect(replace).toHaveBeenCalledWith(expect.objectContaining({
    pathname: '/address/[hash]', query: expect.objectContaining({ hash }),
  })));
  routerState.query = replace.mock.calls[0][0].query;
  rerender(<Address/>);
  await waitFor(() => expect(container.textContent).toContain(domain.name), { timeout: 12_000 });
  const notice = Array.from(container.querySelectorAll('[role="status"]')).find(el => el.textContent?.includes(alias.name));
  expect(notice?.textContent).toContain('Expired');
  expect(container.querySelector('[data-address-card="More Info"]')?.textContent).not.toContain('Expired');
});

it('marks grace on the name page without a second request even with a slow clock', async() => {
  vi.setSystemTime(new Date('2025-01-01'));
  routerState.pathname = '/name-services/domains/[name]';
  routerState.query = { name: domain.name };
  respond(false);
  const { container } = render(<NameDomain/>);
  await waitFor(() => expect(container.textContent).toContain('Expired'));
  expect(container.textContent).not.toContain('Active');
  expect(fetchMock.mock.calls.some(([ url ]) => decodeURIComponent(String(url)).includes('domains:lookup'))).toBe(false);
});

it('labels grace when the names list includes inactive records', async() => {
  routerState.pathname = '/name-services';
  routerState.query = { only_active: 'false' };
  respond(false);
  const { container } = render(<NameServices/>);
  await waitFor(() => expect(container.textContent).toContain(domain.name), { timeout: 12_000 });
  expect(container.textContent).toContain('Expired');
});

const labels = [ 'pay', 'p\u200bay', 'p\u202eay', 'p\u0430y', 'pa\u0301y', 'p\u00e1y', '\u05d0', 'xn--py-7kc', 'p\u3002ay', 'p%61y' ];

it('isolates unique ASCII labels beside the address and keeps the real links', () => {
  const { container } = render(<>{ labels.map(label => (
    <div key={ label }><EnsEntity domain={ label + '.sample.pax' }/>{ hash }</div>
  )) }</>);
  const names = Array.from(container.querySelectorAll('a bdi[dir="ltr"]'), el => el.textContent ?? '');
  expect(new Set(names).size).toBe(labels.length);
  expect(names[0]).toBe('pay.sample.pax');
  expect(names[3]).toContain('xn--');
  expect(names[7]).toBe('xn--py-7kc.sample.pax');
  names.forEach((name, i) => {
    expect(name).toMatch(/^[\x20-\x7e]+\.sample\.pax$/);
    const link = container.querySelectorAll('a')[i];
    expect(decodeURIComponent(link.pathname)).toContain(labels[i] + '.sample.pax');
    expect(link.closest('[data-entity]')?.nextSibling?.textContent).toBe(hash);
  });
});

it('isolates the domain in page metadata', () => {
  const name = 'p\u202eay.sample.pax';
  const { title } = generate({ pathname: '/name-services/domains/[name]', query: { name } });
  expect(title).not.toContain(name);
  expect(title).toMatch(/\u2066[\x20-\x7e]+\.sample\.pax\u2069/);
});

it('highlights text nodes in suggestions and both result layouts without interpreting name markup', () => {
  const name = '<b>&"test</b>.sample.pax';
  const data = nameResult({ ...domain, name });
  const props = { data, searchTerm: 'sample' };
  const { container } = render(
    <>
      <SearchBarSuggestDomain { ...props }/>
      <SearchResultListItem { ...props }/>
      <TableRoot><TableBody><SearchResultTableItem { ...props }/></TableBody></TableRoot>
    </>,
  );
  const names = container.querySelectorAll('bdi[dir="ltr"] mark');
  expect(names).toHaveLength(3);
  names.forEach(mark => {
    expect(mark.textContent).toBe('sample');
    expect(mark.parentElement?.textContent).toMatch(/^[\x20-\x7e]+\.sample\.pax$/);
    expect(mark.parentElement?.textContent).not.toContain('<');
  });
  expect(container.querySelector('b')).toBeNull();
});
