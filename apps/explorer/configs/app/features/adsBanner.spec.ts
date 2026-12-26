// @vitest-environment jsdom

import { expect, it, vi } from 'vitest';

it.each([ '', 'unknown', 'none', 'adbutler', 'slise', 'coinzilla' ])('checks banner configuration for "%s"', async(provider) => {
  vi.resetModules();
  window.__envs = { ...window.__envs, NEXT_PUBLIC_AD_BANNER_PROVIDER: provider };
  const { 'default': feature } = await import('./adsBanner');
  expect(feature.isEnabled).toBe([ 'slise', 'coinzilla' ].includes(provider));
});
