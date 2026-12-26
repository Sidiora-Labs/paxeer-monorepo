// @vitest-environment jsdom

import React from 'react';

import config from 'configs/app';
import { render } from 'ui/shared/layout/testWrapper';
import { expect, it, vi } from 'vitest';

vi.mock('next/router', async() => (await import('ui/shared/layout/testWrapper')).nextRouterModule());

import VerifiedContractsCounters from './VerifiedContractsCounters';

it('shows explorer counters alongside the statistics growth link', async() => {
  expect(config.apis.stats).toBeTruthy();
  const paths: Array<string> = [];
  fetchMock.resetMocks();
  fetchMock.mockResponse((request) => {
    const path = new URL(request.url).pathname;
    paths.push(path);
    const data = path === '/api/v2/smart-contracts/counters' ? {
      smart_contracts: '512',
      verified_smart_contracts: '123',
      new_smart_contracts_24h: '9',
      new_verified_smart_contracts_24h: '0',
    } : {};
    return { body: JSON.stringify(data), headers: { 'Content-Type': 'application/json' } };
  });

  const { findByText, getByText, getByRole } = render(<VerifiedContractsCounters/>);

  expect(getByText('Total contracts').nextElementSibling?.textContent).toBe('');
  await findByText('512');
  expect(getByText('Total contracts').nextElementSibling?.textContent).toBe('512');
  const link = getByRole('link', { name: 'Verified contracts' });
  expect(link.getAttribute('href')).toContain('/stats/verifiedContractsGrowth');
  expect(link.parentElement?.nextElementSibling?.textContent).toBe('123');
  expect(getByText('New contracts (24h)').nextElementSibling?.textContent).toBe('9');
  expect(getByText('New verified contracts (24h)').nextElementSibling?.textContent).toBe('0');
  expect(paths).not.toContain('/api/v1/pages/contracts');
});
