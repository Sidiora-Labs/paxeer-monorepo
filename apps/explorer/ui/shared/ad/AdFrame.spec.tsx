// @vitest-environment jsdom

import React from 'react';
import { renderToString } from 'react-dom/server';

import type { AdBannerProviders } from 'types/client/adProviders';

import PageNextJs from 'nextjs/PageNextJs';

import { AppContextProvider } from 'lib/contexts/app';
import Address from 'ui/pages/Address';
import AdvancedFilter from 'ui/pages/AdvancedFilter';
import Blocks from 'ui/pages/Blocks';
import Home from 'ui/pages/Home';
import NameDomain from 'ui/pages/NameDomain';
import NameServices from 'ui/pages/NameServices';
import SearchResults from 'ui/pages/SearchResults';
import Token from 'ui/pages/Token';
import Transaction from 'ui/pages/Transaction';
import Transactions from 'ui/pages/Transactions';
import { render, routerState, Wrapper } from 'ui/shared/layout/testWrapper';
import { expect, it, vi } from 'vitest';
import { fireEvent } from 'vitest/lib';

import AdBanner from './AdBanner';
import TextAd from './TextAd';

vi.hoisted(() => {
  window.__envs = {
    ...window.__envs,
    NEXT_PUBLIC_AD_BANNER_PROVIDER: 'coinzilla',
    NEXT_PUBLIC_AD_BANNER_ADDITIONAL_PROVIDER: 'adbutler',
    NEXT_PUBLIC_AD_ADBUTLER_CONFIG_DESKTOP: '{"id":"123","width":728,"height":90}',
    NEXT_PUBLIC_AD_ADBUTLER_CONFIG_MOBILE: '{"id":"456","width":320,"height":100}',
    NEXT_PUBLIC_AD_TEXT_PROVIDER: 'coinzilla',
    NEXT_PUBLIC_IS_ACCOUNT_SUPPORTED: 'false',
    NEXT_PUBLIC_NAME_SERVICE_API_HOST: window.location.origin,
    NEXT_PUBLIC_NAME_SERVICE_PROTOCOLS: '["pax"]',
  };
});

vi.mock('next/router', async() => (await import('ui/shared/layout/testWrapper')).nextRouterModule());
vi.mock('ui/snippets/header/HeaderDesktop', () => ({ 'default': () => null }));
vi.mock('ui/snippets/header/HeaderMobile', () => ({ 'default': () => null }));
vi.mock('lib/hooks/useGetCsrfToken', () => ({ 'default': () => undefined }));
vi.mock('lib/hooks/useNotifyOnNavigation', () => ({ 'default': () => undefined }));
vi.mock('lib/web3/useAccount', () => ({ 'default': () => ({}) }));
vi.mock('ui/snippets/auth/useProfileQuery', () => ({ 'default': () => ({}) }));

const hash = '0x' + '1'.repeat(40);
const routes = [
  [ '/', Home, {} ],
  [ '/blocks', Blocks, {} ],
  [ '/address/[hash]', Address, { hash } ],
  [ '/blocks', Blocks, {} ],
  [ '/txs', Transactions, {} ],
  [ '/tx/[hash]', Transaction, { hash: hash + '1'.repeat(24) } ],
  [ '/token/[hash]', Token, { hash } ],
  [ '/name-services/domains/[name]', NameDomain, { name: 'sample.pax' } ],
  [ '/name-services', NameServices, {} ],
  [ '/search-results', SearchResults, { q: 'sample' } ],
  [ '/advanced-filter', AdvancedFilter, {} ],
] as const;

function slots(adBannerProvider: AdBannerProviders, children?: React.ReactNode) {
  const pageProps = { cookies: '', referrer: '', query: {}, adBannerProvider, apiData: null, uuid: '' };
  return (
    <AppContextProvider pageProps={ pageProps }>
      { children }
      <AdBanner format="desktop"/>
      <TextAd/>
    </AppContextProvider>
  );
}

const host = /coinzilla(?:tag)?\.(?:com|io)|czilladx\.com|adx\.ws|adbutler\.com|slise\.xyz|specify\.sh/i;

function check(root: ParentNode, provider: string) {
  expect(fetchMock.mock.calls.filter(([ url ]) => host.test(String(url)))).toEqual([]);
  const sources = Array.from(root.querySelectorAll('script, link, [src]')).map(node => node.outerHTML);
  expect(sources.filter(source => host.test(source))).toEqual([]);
  const frames = Array.from(root.querySelectorAll<HTMLIFrameElement>('iframe'));
  const paths = frames.map(frame => frame.getAttribute('src'));
  expect(paths).toContain('/explorer/ad-frame/' + provider + '-desktop');
  expect(paths).toContain('/explorer/ad-frame/text');
  for (const frame of frames) {
    expect([ '/explorer/ad-frame/' + provider + '-desktop', '/explorer/ad-frame/text' ]).toContain(frame.getAttribute('src'));
    expect(frame.getAttribute('sandbox')).toBe('allow-scripts allow-popups allow-popups-to-escape-sandbox');
    expect(frame.getAttribute('referrerpolicy')).toBe('no-referrer');
    expect(frame.getAttribute('loading')).toBe('lazy');
    expect(frame.getAttribute('allow')).toBe('');
    expect(frame.hasAttribute('name')).toBe(false);
    expect(frame.title).toBeTruthy();
  }
}

it.each([ 'coinzilla', 'slise', 'adbutler' ] as const)('keeps %s isolated across renders, search and navigation', (provider) => {
  fetchMock.resetMocks();
  fetchMock.mockResponse(() => new Promise<never>(() => {}));
  const view = render(<div/>);
  for (const [ pathname, Page, query ] of routes) {
    routerState.pathname = pathname;
    routerState.query = query;
    window.history.pushState(null, '', '/explorer' + pathname.replace('[hash]', hash).replace('[name]', 'sample.pax'));
    const tree = slots(provider, <PageNextJs pathname={ pathname }><Page/></PageNextJs>);
    const html = renderToString(<Wrapper>{ tree }</Wrapper>);
    const server = new DOMParser().parseFromString(html, 'text/html');
    view.rerender(tree);
    if (pathname === '/') {
      const input = view.container.querySelector('input')!;
      fireEvent.change(input, { target: { value: 'private search' } });
      expect(input.value).toBe('private search');
    }
    check(document, provider);
    check(server, provider);
  }
});

it('ignores stale detection cookies, foreign windows, extra fields and invalid heights', () => {
  document.cookie = 'adblock_detected=true; path=/';
  const { container } = render(slots('coinzilla'));
  const [ banner, text ] = Array.from(container.querySelectorAll('iframe'));
  expect(text).toBeTruthy();
  const send = (source: Window | null, data: unknown) => fireEvent(window, new MessageEvent('message', { source, data }));
  send(text.contentWindow, { status: 'loaded', height: 32 });
  expect(text.height).toBe('32');
  send(banner.contentWindow, { status: 'loaded', height: 24 });
  send(text.contentWindow, { status: 'loaded', height: 100000 });
  send(text.contentWindow, { status: 'loaded', height: 12, other: true });
  send(text.contentWindow, { status: 'loaded', height: '42' });
  send(window, { status: 'empty' });
  expect(text.height).toBe('32');
  expect(container.contains(text)).toBe(true);
  send(text.contentWindow, { status: 'empty' });
  expect(container.contains(text)).toBe(false);
  document.cookie = 'adblock_detected=; max-age=0; path=/';
});
