// @vitest-environment jsdom

import React from 'react';

import { ADDRESS_TOKEN_BALANCE_ERC_20 as balance } from 'stubs/address';
import { render } from 'ui/shared/layout/testWrapper';
import { expect, test, vi } from 'vitest';

import TokenSelectItem from './TokenSelectItem';

vi.mock('next/router', async() => (await import('ui/shared/layout/testWrapper')).nextRouterModule());

test('the token menu preserves fractional units beyond twenty places', () => {
  const token = { ...balance.token, decimals: '24', symbol: 'TEST' };
  const { container } = render(<TokenSelectItem data={{ ...balance, token, value: '1' }}/>);
  expect(container.textContent).toContain('0.000000000000000000000001 TEST');
});
