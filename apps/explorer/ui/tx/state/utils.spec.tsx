// @vitest-environment jsdom

import React from 'react';

import { TOKEN_INFO_ERC_20 } from 'stubs/token';
import { STATE_CHANGE_COIN, STATE_CHANGE_TOKEN } from 'stubs/txStateChanges';
import { render } from 'ui/shared/layout/testWrapper';
import { expect, test, vi } from 'vitest';

import { getStateElements } from './utils';

vi.mock('next/router', async() => (await import('ui/shared/layout/testWrapper')).nextRouterModule());

test('a coin credit survives missing historical balances', () => {
  const { before, after, change } = getStateElements({
    ...STATE_CHANGE_COIN, type: 'coin', token: null, balance_before: null, balance_after: null, change: '20000000000000000000',
  });
  const { container } = render(<div>{ before }{ after }{ change }</div>);
  expect(container.textContent).toMatch(/——\+\s20$/);
});

test('a debit keeps its sign and a known zero balance', () => {
  const { after, change } = getStateElements({
    ...STATE_CHANGE_COIN, type: 'coin', token: null, balance_before: null, balance_after: '0', change: '-1',
  });
  const { container } = render(<div>{ after }{ change }</div>);
  expect(container.textContent).toMatch(/0 .*-\s0\.000000000000000001$/);
});

test('state changes keep a single raw unit visible at 24 decimals', () => {
  const { change } = getStateElements({
    ...STATE_CHANGE_TOKEN, type: 'token', token: { ...TOKEN_INFO_ERC_20, decimals: '24' }, change: '1',
  });
  const { container } = render(<div>{ change }</div>);
  expect(container.textContent).toContain('0.000000000000000000000001');
});
