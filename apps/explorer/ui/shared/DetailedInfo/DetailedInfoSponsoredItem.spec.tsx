// @vitest-environment jsdom

import React from 'react';

import { AppContextProvider } from 'lib/contexts/app';
import { render } from 'ui/shared/layout/testWrapper';
import { expect, it, vi } from 'vitest';
import { fireEvent, waitFor } from 'vitest/lib';

import DetailedInfoSponsoredItem from './DetailedInfoSponsoredItem';

vi.hoisted(() => {
  window.__envs = { ...window.__envs, NEXT_PUBLIC_AD_BANNER_PROVIDER: 'slise' };
});

vi.mock('ui/shared/ad/AdBannerContent', () => ({
  'default': () => <div data-slot><ins><div/></ins></div>,
}));

function renderItem(adBannerProvider: 'slise' | 'none' | null) {
  const pageProps = { cookies: '', referrer: '', query: {}, adBannerProvider, apiData: null, uuid: '' };
  return render(<AppContextProvider pageProps={ pageProps }><DetailedInfoSponsoredItem/></AppContextProvider>).container;
}

it.each([ null, 'none' ] as const)('omits the entire row for provider %s', provider => {
  const container = renderItem(provider);
  expect(container.querySelector('[data-detailed-info-label], [data-detailed-info-value], [data-slot]')).toBeNull();
});

it('waits for delivery, then drops the row if the banner disappears', async() => {
  const container = renderItem('slise');
  const slot = container.querySelector('[data-slot]')!;
  const value = container.querySelector('[data-detailed-info-value]')!;
  expect(slot).toBeTruthy();
  expect(container.textContent).not.toContain('Sponsored');
  expect(getComputedStyle(value).display).toBe('none');

  const image = document.createElement('img');
  slot.append(image);
  fireEvent.error(image);
  expect(container.textContent).not.toContain('Sponsored');

  Object.defineProperty(image, 'naturalWidth', { value: 320 });
  Object.defineProperty(image, 'complete', { value: true });
  fireEvent.load(image);
  await waitFor(() => expect(container.textContent).toContain('Sponsored'));
  expect(getComputedStyle(value).display).toBe('flex');
  expect(container.querySelector('[data-slot]')).toBe(slot);
  slot.replaceChildren();
  await waitFor(() => expect(container.textContent).not.toContain('Sponsored'));
  expect(getComputedStyle(value).display).toBe('none');
});

it('ignores tracking pixels and blank frames and waits for the creative frame to load', async() => {
  const container = renderItem('slise');
  const slot = container.querySelector('[data-slot]')!;
  const pixel = document.createElement('img');
  Object.defineProperty(pixel, 'naturalWidth', { value: 1 });
  const frame = document.createElement('iframe');
  frame.src = 'about:blank';
  slot.append(pixel, frame);
  fireEvent.load(pixel);
  fireEvent.load(frame);
  expect(container.textContent).not.toContain('Sponsored');
  frame.src = '/banner';
  expect(container.textContent).not.toContain('Sponsored');
  fireEvent.load(frame);
  await waitFor(() => expect(container.textContent).toContain('Sponsored'));
  frame.style.display = 'none';
  await waitFor(() => expect(container.textContent).not.toContain('Sponsored'));
  frame.style.display = 'block';
  await waitFor(() => expect(container.textContent).toContain('Sponsored'));
  fireEvent.error(frame);
  await waitFor(() => expect(container.textContent).not.toContain('Sponsored'));
});
