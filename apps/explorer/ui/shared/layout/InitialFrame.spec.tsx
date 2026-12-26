// @vitest-environment jsdom
import React from 'react';
import { renderToString } from 'react-dom/server';

import { Provider } from 'toolkit/chakra/provider';
import { expect, it, vi } from 'vitest';

import InitialFrame from './InitialFrame';

it.each([
  [ '/', 'Explorer' ],
  [ '/tx/[hash]', 'Transaction details' ],
  [ '/address/[hash]', 'Address' ],
  [ '/block/[height_or_hash]', 'Block' ],
  [ '/token/[hash]', 'Token' ],
  [ '/blocks', 'Blocks' ],
  [ '/txs', 'Transactions' ],
  [ '/tokens', 'Tokens' ],
  [ '/accounts', 'Top Accounts' ],
  [ '/exchange-wallets', 'Exchange wallets' ],
  [ '/stats', 'Charts & stats' ],
  [ '/api-docs', 'API documentation' ],
  [ '/search-results', 'Search results' ],
])('renders the %s document without mounting providers for data or wallets', (pathname, title) => {
  const html = renderToString(<Provider><InitialFrame pathname={ pathname }/></Provider>);
  const page = new DOMParser().parseFromString(html, 'text/html');
  expect(page.querySelector('header nav')).toBeTruthy();
  expect(page.querySelector('main[aria-busy] h1')?.textContent).toContain(title);
  expect(page.querySelector('form[action="/explorer/search-results"] input[name=q]')).toBeTruthy();
});

it('uses the chart name from the server on first paint', () => {
  const html = renderToString(<Provider><InitialFrame pathname="/stats/[id]" chartTitle="SID price"/></Provider>);
  const page = new DOMParser().parseFromString(html, 'text/html');
  expect(page.querySelector('main h1')?.textContent).toBe('SID price');
});

vi.mock('next/router', async() => (await import('./testWrapper')).nextRouterModule());

it.each([ 'true', 'false', undefined ])('keeps search copy consistent with assistant=%s', async(flag) => {
  const original = window.__envs;
  vi.resetModules();
  window.__envs = { ...original };
  if (flag === undefined) Reflect.deleteProperty(window.__envs, 'NEXT_PUBLIC_ASSISTANT_ENABLED');
  else window.__envs.NEXT_PUBLIC_ASSISTANT_ENABLED = flag;
  try {
    const { render, Wrapper } = await import('./testWrapper');
    const { fireEvent, screen } = await import('@testing-library/react');
    const { renderToStaticMarkup } = await import('react-dom/server');
    const { 'default': Frame } = await import('./InitialFrame');
    const { 'default': Input } = await import('ui/snippets/searchBar/SearchBarInput');
    const { 'default': Mobile } = await import('ui/snippets/searchBar/SearchBarMobile');
    const label = flag === 'true' ? 'Search or ask' : 'Search by Address / Txn Hash / Block / Token';
    const placeholder = flag === 'true' ? 'Search or ask…' : label;
    const fields = <><Frame pathname="/search-results"/><Input compact/><Input/><Mobile isHeroBanner/></>;
    const html = renderToStaticMarkup(<Wrapper>{ fields }</Wrapper>);
    const server = new DOMParser().parseFromString(html, 'text/html');
    const mounted = render(fields);
    for (const root of [ server, mounted.container ]) {
      const inputs = root.querySelectorAll('input[name=q]');
      expect(inputs).toHaveLength(4);
      for (const input of inputs) {
        expect(input.getAttribute('placeholder')).toBe(placeholder);
        expect(input.getAttribute('aria-label')).toBe(label);
      }
      expect(root.querySelector('button[aria-haspopup="dialog"]')?.textContent).toBe(placeholder);
    }
    fireEvent.click(screen.getByRole('button', { name: label }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog.querySelector('input')?.placeholder).toBe(placeholder);
    expect(dialog.querySelector('input')?.getAttribute('aria-label')).toBe(label);
    mounted.unmount();
  } finally {
    window.__envs = original;
  }
}, 60_000);
