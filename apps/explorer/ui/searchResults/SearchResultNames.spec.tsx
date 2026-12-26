// @vitest-environment jsdom

import { noop } from 'es-toolkit';
import React from 'react';

import type { SearchResultAddressOrContract } from 'types/api/search';

import { mergeRegistrySearchResults } from 'lib/address/registry';
import { displayName } from 'lib/search/displayName';
import { nameResult, paxNames } from 'lib/search/paxNames';
import { ensDomainA, protocolA } from 'mocks/ens/domain';
import * as mock from 'mocks/search/index';
import { TableBody, TableRoot } from 'toolkit/chakra/table';
import { render } from 'ui/shared/layout/testWrapper';
import SearchBarSuggestApp from 'ui/snippets/searchBar/SearchBarSuggest/SearchBarSuggestApp';
import SearchBarSuggestItem from 'ui/snippets/searchBar/SearchBarSuggest/SearchBarSuggestItem';
import { expect, it, vi } from 'vitest';

import SearchResultListItem from './SearchResultListItem';
import SearchResultTableItem from './SearchResultTableItem';

vi.mock('next/router', async() => (await import('ui/shared/layout/testWrapper')).nextRouterModule());

const origin = 'https://example.org';
const image = `<img src=${ origin }/x.png>`;
const link = `<a href=${ origin }>x</a>`;
const names = [ image, link, 'a & b < c', '"quoted"' ];

const rows = {
  token: (name: string) => ({ ...mock.token2, name }),
  contract: (name: string) => ({ ...mock.contract1, name }),
  app: (title: string) => ({
    type: 'app' as const,
    app: { id: 'app', title, description: '', shortDescription: '', logo: '/logo.svg', categories: [], url: '/', author: '' },
  }),
  tag: (name: string) => ({ ...mock.metatag1, metadata: { ...mock.metatag1.metadata, name } }),
  label: (name: string) => ({ ...mock.label1, name }),
  domain: (name: string) => ({ ...mock.domain1, ens_info: { ...mock.domain1.ens_info, name } }),
};

type Row = React.ComponentProps<typeof SearchResultListItem>['data'];

function renderRows(data: Row, searchTerm: string) {
  const props = { searchTerm, isMobile: false, onClick: noop };
  const { container } = render(
    <>
      <div data-row="suggestion">
        { data.type === 'app' ? <SearchBarSuggestApp data={ data.app } { ...props }/> : <SearchBarSuggestItem data={ data } { ...props }/> }
      </div>
      <div data-row="list"><SearchResultListItem data={ data } searchTerm={ searchTerm }/></div>
      <TableRoot>
        <TableBody data-row="table"><SearchResultTableItem data={ data } searchTerm={ searchTerm }/></TableBody>
      </TableRoot>
    </>,
  );
  const results = container.querySelectorAll('[data-row]');
  expect(results).toHaveLength(3);
  return results;
}

const literalCases = Object.entries(rows).flatMap(([ kind, makeRow ]) =>
  names.map((name) => ({ kind, name, data: makeRow(name), searchTerm: 'unmatched' })),
);

it.each([
  ...literalCases,
  { kind: 'contract by address', name: image + link, data: rows.contract(image + link), searchTerm: mock.contract1.address_hash },
])('displays $kind name $name literally in suggestions and results', ({ data, name, searchTerm }) => {
  for (const row of renderRows(data, searchTerm)) {
    expect(row.querySelector(`[src^="${ origin }"], [href^="${ origin }"]`)).toBeNull();
    expect(row.textContent).toContain(name);
  }
  const requests = vi.mocked(fetch).mock.calls.map(([ input ]) => input instanceof Request ? input.url : String(input));
  expect(requests.filter((url) => url.startsWith(origin))).toEqual([]);
});

it('preserves the full token name and symbol when marking across punctuation', () => {
  const name = 'x'.repeat(200) + '<em>Coin</em>';
  for (const row of renderRows({ ...rows.token(name), symbol: 'C+' }, '(c+)')) {
    expect(row.textContent).toContain(`${ name } (C+)`);
    expect(row.querySelector('em')).toBeNull();
    expect(row.querySelector('mark')?.textContent).toBe('(C+)');
  }
});

it.each([
  { name: 'a & b', term: 'amp', matches: [] },
  { name: 'a & b AMP amp', term: 'amp', matches: [ 'AMP', 'amp' ] },
  { name: 'A(+a(+', term: 'a(+', matches: [ 'A(+', 'a(+' ] },
  { name: 'a & b < c', term: '', matches: [] },
  { name: '&amp; &lt;', term: '&', matches: [ '&', '&' ] },
])('marks only literal "$term" matches in "$name"', ({ name, term, matches }) => {
  for (const row of renderRows(rows.label(name), term)) {
    expect(row.textContent).toContain(name);
    expect(Array.from(row.querySelectorAll('mark'), (mark) => mark.textContent)).toEqual(matches);
  }
});

const exchange = mergeRegistrySearchResults<SearchResultAddressOrContract>([], 'Paxeer')
  .find(item => item.name === 'Paxeer Xtrades Exchange')!;

it.each([
  { kind: 'merged', data: exchange },
  { kind: 'registry only', data: { ...exchange, name: null } },
])('shows the $kind match in the name column and mobile name line', ({ data }) => {
  const [ , list, table ] = renderRows(data, 'paxeer');
  const name = table.querySelectorAll('td')[1];
  expect(name.textContent).toBe(exchange.name);
  expect(name.querySelector('mark')?.textContent).toBe('Paxeer');
  expect(list.querySelector('mark')?.parentElement?.textContent).toBe(exchange.name);
  expect(table.querySelectorAll('td')[2].textContent).toBe('');
});

it('keeps a matching domain and a distinct name tag', () => {
  const data = { ...mock.metatag1, name: null, ens_info: { name: 'coin.pax', names_count: 1, address_hash: mock.metatag1.address_hash } };
  const [ , list, table ] = renderRows(data, 'coin');
  expect(table.querySelectorAll('td')[1].textContent).toBe('coin.pax');
  expect(table.querySelectorAll('td')[2].textContent).toContain(data.metadata.name);
  expect(list.textContent).toContain('coin.pax');
  expect(list.textContent).toContain(data.metadata.name);
});

function addressHit(name: string, active = true) {
  return { ...mock.address1, name: null, ens_info: { address_hash: mock.address1.address_hash, name, names_count: 1, active } };
}

it.each([ 'p\u200bay', 'p\u0430y', '<img src=x>' ])('isolates and marks the domain-only address match for "%s"', (label) => {
  const name = label + '.sample.pax';
  const expected = displayName(name);
  expect(expected).toMatch(/^\[(?:xn--|U\+)[\x20-\x7e]+\]\.sample\.pax$/);
  for (const row of renderRows(addressHit(name), 'sample')) {
    const domain = row.querySelector('bdi[dir="ltr"]');
    expect(domain?.textContent).toBe(expected);
    expect(domain?.querySelector('mark')?.textContent).toBe('sample');
    expect(row.textContent).not.toContain(label);
    expect(row.querySelector('img[src="x"]')).toBeNull();
  }
});

it('marks the encoded form when the whole domain matches', () => {
  const name = 'p\u0430y.pax';
  for (const row of renderRows(addressHit(name), name)) {
    expect(row.querySelector('bdi mark')?.textContent).toBe(displayName(name));
  }
});

it('marks the encoded label when a match is inside its original spelling', () => {
  const name = '<img src=x>.pax';
  for (const row of renderRows(addressHit(name), 'img')) {
    expect(row.querySelector('bdi mark')?.textContent).toBe(displayName(name).split('.')[0]);
    expect(row.querySelector('img[src="x"]')).toBeNull();
  }
});

it('selects the matching domain over an unrelated contract name', () => {
  const data = { ...mock.contract1, ens_info: addressHit('p\u200bay.sample.pax').ens_info };
  for (const row of renderRows(data, 'sample')) {
    expect(row.querySelector('bdi mark')?.textContent).toBe('sample');
  }
});

it('keeps a contract label literal even if it looks like a domain', () => {
  const name = '<img src=x>.pax';
  for (const row of renderRows(rows.contract(name), 'src')) {
    expect(row.textContent).toContain(name);
    expect(row.querySelector('mark')?.textContent).toBe('src');
    expect(row.querySelector('bdi, img[src="x"]')).toBeNull();
  }
});

it.each([
  { kind: 'address', data: addressHit('sample.pax', false) },
  { kind: 'domain', data: nameResult({ ...ensDomainA, name: 'sample.pax', protocol: { ...protocolA, id: 'pax' }, active: false }) },
])('marks an expired $kind hit from the index', ({ data }) => {
  for (const row of renderRows(data, 'sample')) {
    expect(row.textContent).toContain('Expired');
    expect(row.textContent).not.toContain('Active');
    expect(row.querySelector('bdi mark')?.textContent).toBe('sample');
  }
});

it('preserves the registry badge and highlighted name markup when names are off', () => {
  expect(paxNames).toBeFalsy();
  const [ suggestion, list, table ] = renderRows(exchange, 'paxeer');
  expect(suggestion.querySelector('[data-entity-content]')?.innerHTML).toBe(exchange.name);
  for (const row of [ list, table ]) {
    expect(row.querySelector('mark')?.parentElement?.outerHTML).toBe('<span><mark>Paxeer</mark> Xtrades Exchange</span>');
  }
  for (const row of [ suggestion, list, table ]) {
    expect(row.querySelector('bdi')).toBeNull();
  }
});
