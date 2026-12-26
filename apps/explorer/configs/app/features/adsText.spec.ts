// @vitest-environment jsdom

import { expect, it, vi } from 'vitest';

it.each([ undefined, '', 'unknown', 'none', 'coinzilla' ])('checks text configuration for "%s"', async(provider) => {
  vi.resetModules();
  const { NEXT_PUBLIC_AD_TEXT_PROVIDER: previous, ...envs } = window.__envs;
  window.__envs = provider === undefined ? envs : { ...envs, NEXT_PUBLIC_AD_TEXT_PROVIDER: provider };
  const { 'default': feature } = await import('./adsText');
  expect(feature.isEnabled).toBe(provider === 'coinzilla');
});

it('ignores the former wallet targeting switch', async() => {
  vi.resetModules();
  window.__envs = { ...window.__envs, NEXT_PUBLIC_AD_BANNER_PROVIDER: 'slise', NEXT_PUBLIC_AD_BANNER_ENABLE_SPECIFY: 'true' };
  const { 'default': feature } = await import('./adsBanner');
  expect(feature).not.toHaveProperty('isSpecifyEnabled');
});
