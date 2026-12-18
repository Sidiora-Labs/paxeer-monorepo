// @vitest-environment jsdom

import React from 'react';

import { render } from 'ui/shared/layout/testWrapper';
import { expect, it, vi } from 'vitest';

vi.hoisted(() => {
  window.__envs = {
    ...window.__envs,
    NEXT_PUBLIC_NETWORK_ID: '125',
    NEXT_PUBLIC_GAS_REFUEL_PROVIDER_CONFIG: JSON.stringify({
      name: 'Need gas?',
      url_template: 'https://example.org/?utm_source=old',
    }),
  };
});

vi.mock('lib/hooks/useIsMobile', () => ({ default: () => false }));

import GetGasButton from './GetGasButton';

it('sets one Paxscan source on the gas link', () => {
  const { container } = render(<GetGasButton/>);
  const url = new URL(container.querySelector('a')!.href);
  expect(url.searchParams.getAll('utm_source')).toEqual([ 'paxscan' ]);
});
