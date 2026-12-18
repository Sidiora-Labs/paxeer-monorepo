// @vitest-environment jsdom

import React from 'react';

import { TOKEN_INFO_ERC_20 } from 'stubs/token';
import { STATE_CHANGE_TOKEN } from 'stubs/txStateChanges';
import { render } from 'ui/shared/layout/testWrapper';
import { expect, test, vi } from 'vitest';

import { getStateElements } from './utils';

vi.mock('next/router', async() => (await import('ui/shared/layout/testWrapper')).nextRouterModule());

test('state changes keep a single raw unit visible at 24 decimals', () => {
  const { change } = getStateElements({
    ...STATE_CHANGE_TOKEN, type: 'token', token: { ...TOKEN_INFO_ERC_20, decimals: '24' }, change: '1',
  });
  const { container } = render(<div>{ change }</div>);
  expect(container.textContent).toContain('0.000000000000000000000001');
});
