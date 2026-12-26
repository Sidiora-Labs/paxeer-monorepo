// @vitest-environment jsdom

import React from 'react';

import { render } from 'ui/shared/layout/testWrapper';
import { expect, it, vi } from 'vitest';

import LinkNewTab from './LinkNewTab';

vi.mock('next/router', async() => (await import('ui/shared/layout/testWrapper')).nextRouterModule());

it('sizes the new-tab icon independently of the link touch target', () => {
  const { getByRole } = render(<LinkNewTab href="/address/0x1" label="Open contract"/>);
  const link = getByRole('link', { name: 'Open contract' });
  const icon = window.getComputedStyle(link.querySelector('svg')!);

  expect(icon.width).toBe('var(--chakra-sizes-5)');
  expect(icon.height).toBe('var(--chakra-sizes-5)');
});
