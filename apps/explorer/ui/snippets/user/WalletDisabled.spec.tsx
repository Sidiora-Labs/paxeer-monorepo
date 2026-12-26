// @vitest-environment jsdom

import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { expect, it, vi } from 'vitest';

vi.mock('next/router', async() => (await import('ui/shared/layout/testWrapper')).nextRouterModule());

const defaults = { ...window.__envs, NEXT_PUBLIC_IS_ACCOUNT_SUPPORTED: 'false' };

it.each([ undefined, '', 'unknown', 'false' ])('keeps both wallet controls empty for %s', async(value) => {
  vi.resetModules();
  window.__envs = value === undefined ? defaults : { ...defaults, NEXT_PUBLIC_INJECTED_WALLET: value };
  const { 'default': UserProfileDesktop } = await import('./UserProfileDesktop');
  const { 'default': ConnectWalletAlert } = await import('ui/address/contract/methods/alerts/ConnectWalletAlert');
  expect(renderToStaticMarkup(<><UserProfileDesktop/><ConnectWalletAlert/></>)).toBe('');
});
