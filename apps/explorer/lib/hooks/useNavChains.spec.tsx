// @vitest-environment jsdom

import React from 'react';

import type paxeerX from 'configs/app/features/paxeerX';
import { render, routerState } from 'ui/shared/layout/testWrapper';
import NavigationDesktop from 'ui/snippets/navigation/horizontal/NavigationDesktop';
import NavigationMobile from 'ui/snippets/navigation/mobile/NavigationMobile';
import { expect, it, vi } from 'vitest';
import { fireEvent } from 'vitest/lib';

vi.mock('next/router', async() => (await import('ui/shared/layout/testWrapper')).nextRouterModule());

const flags = vi.hoisted(() => {
  window.__envs = { ...window.__envs, NEXT_PUBLIC_PAXEER_X_ENABLED: 'true', NEXT_PUBLIC_IS_ACCOUNT_SUPPORTED: 'false' };
  return { enabled: true };
});

vi.mock('configs/app/features/paxeerX', async(importOriginal) => {
  const original = await importOriginal<{ 'default': typeof paxeerX }>();
  return { 'default': { ...original.default, get isEnabled() {
    return flags.enabled;
  } } };
});

it.each([ 'desktop', 'mobile' ])('shows the configured Chains link in the %s menu', (menu) => {
  fetchMock.resetMocks();
  fetchMock.mockResponse('{}', { headers: { 'Content-Type': 'application/json' } });
  for (const [ enabled, inference, path ] of [
    [ false, false, '/' ],
    [ true, false, '/chains' ],
    [ true, true, '/chains/[id]' ],
    [ true, false, '/blocks' ],
  ] as const) {
    flags.enabled = enabled;
    window.__envs.NEXT_PUBLIC_INFERENCE_ENABLED = String(inference);
    routerState.pathname = path;
    routerState.query = {};
    const desktop = menu === 'desktop';
    const view = render(desktop ? <NavigationDesktop/> : <NavigationMobile/>);
    const group = view.queryByText('Paxeer X');
    expect(Boolean(group)).toBe(enabled);
    if (group) {
      fireEvent.click(group);
      const active = path.startsWith('/chains');
      if (desktop) expect(group.hasAttribute('data-selected')).toBe(active);
      const link = view.getByText('Chains').closest('a');
      expect(link?.getAttribute('href')).toBe('/chains');
      expect(link?.getAttribute('aria-current')).toBe(active ? 'page' : null);
      expect(Boolean(view.queryByText('Inference'))).toBe(inference);
    }
    view.unmount();
  }
});
