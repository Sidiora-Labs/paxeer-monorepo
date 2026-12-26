// @vitest-environment jsdom

import React from 'react';

import { AppContextProvider } from 'lib/contexts/app';
import { render } from 'ui/shared/layout/testWrapper';
import { expect, it, vi } from 'vitest';
import { fireEvent } from 'vitest/lib';

import DetailedInfoSponsoredItem from './DetailedInfoSponsoredItem';

vi.hoisted(() => {
  window.__envs = { ...window.__envs, NEXT_PUBLIC_AD_BANNER_PROVIDER: 'slise' };
});

function renderItem(adBannerProvider: 'slise' | 'none' | null) {
  const pageProps = { cookies: '', referrer: '', query: {}, adBannerProvider, apiData: null, uuid: '' };
  return render(<AppContextProvider pageProps={ pageProps }><DetailedInfoSponsoredItem/></AppContextProvider>).container;
}

it.each([ null, 'none' ] as const)('omits the entire row for provider %s', provider => {
  const container = renderItem(provider);
  expect(container.querySelector('[data-detailed-info-label], [data-detailed-info-value], iframe')).toBeNull();
});

it('waits for a creative inside the sandbox and drops the row on empty', () => {
  const container = renderItem('slise');
  const frame = container.querySelector('iframe')!;
  expect(frame).toBeTruthy();
  fireEvent.load(frame);
  expect(container.textContent).not.toContain('Sponsored');
  const source = frame.contentWindow;
  fireEvent(window, new MessageEvent('message', { source, data: { status: 'loaded', height: 90 } }));
  expect(container.textContent).toContain('Sponsored');
  expect(container.querySelector('iframe')).toBe(frame);
  fireEvent(window, new MessageEvent('message', { source, data: { status: 'empty' } }));
  expect(container.textContent).not.toContain('Sponsored');
  expect(container.querySelector('iframe')).toBeNull();
});
