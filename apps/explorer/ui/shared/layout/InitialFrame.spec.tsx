// @vitest-environment jsdom
import React from 'react';
import { renderToString } from 'react-dom/server';

import { Provider } from 'toolkit/chakra/provider';
import { expect, it } from 'vitest';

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
  [ '/stats', 'Charts & stats' ],
  [ '/search-results', 'Search results' ],
])('renders the %s document without mounting providers for data or wallets', (pathname, title) => {
  const html = renderToString(<Provider><InitialFrame pathname={ pathname }/></Provider>);
  const page = new DOMParser().parseFromString(html, 'text/html');
  expect(page.querySelector('header nav')).toBeTruthy();
  expect(page.querySelector('main[aria-busy] h1')?.textContent).toContain(title);
  expect(page.querySelector('form[action="/explorer/search-results"] input[name=q]')).toBeTruthy();
});
