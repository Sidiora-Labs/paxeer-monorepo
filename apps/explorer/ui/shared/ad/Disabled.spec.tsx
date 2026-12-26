// @vitest-environment jsdom

import React from 'react';

import { AppContextProvider } from 'lib/contexts/app';
import { render } from 'ui/shared/layout/testWrapper';
import { expect, it, vi } from 'vitest';

import AdBanner from './AdBanner';
import TextAd from './TextAd';

vi.hoisted(() => {
  window.__envs = { ...window.__envs, NEXT_PUBLIC_AD_TEXT_PROVIDER: 'none', NEXT_PUBLIC_AD_BANNER_PROVIDER: 'none' };
});

it('renders nothing for disabled slots even with stale page props', () => {
  const pageProps = { cookies: '', referrer: '', query: {}, adBannerProvider: 'slise' as const, apiData: null, uuid: '' };
  const { container } = render(<AppContextProvider pageProps={ pageProps }><AdBanner/><TextAd/></AppContextProvider>);
  expect(container.querySelector('iframe')).toBeNull();
});
