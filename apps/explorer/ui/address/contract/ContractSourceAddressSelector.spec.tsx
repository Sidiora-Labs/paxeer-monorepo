// @vitest-environment jsdom

import React from 'react';

import { render } from 'ui/shared/layout/testWrapper';
import { expect, it, vi } from 'vitest';

import ContractSourceAddressSelector from './ContractSourceAddressSelector';

vi.mock('next/router', async() => (await import('ui/shared/layout/testWrapper')).nextRouterModule());

it('wraps the source label and lets the selector shrink before the actions', () => {
  const items = [
    { address_hash: '0x1', name: 'Proxy' },
    { address_hash: '0x2', name: 'Implementation' },
  ];
  const { getByText, getByLabelText, getByRole } = render(
    <ContractSourceAddressSelector label="Source code" items={ items } selectedItem={ items[0] } onItemSelect={ vi.fn() }/>,
  );
  const label = getByText('Source code');
  const selector = getByRole('combobox').closest('[data-part="root"]')!;
  const actions = getByLabelText('copy').parentElement!;

  expect(window.getComputedStyle(label.parentElement!).flexWrap).toBe('wrap');
  expect(window.getComputedStyle(label).flexBasis).toBe('100%');
  expect(window.getComputedStyle(selector).minWidth).toMatch(/^0(px)?$/);
  expect(window.getComputedStyle(actions).flexShrink).toBe('0');
  expect(actions.contains(getByLabelText('Open contract details page in new tab'))).toBe(true);
});
