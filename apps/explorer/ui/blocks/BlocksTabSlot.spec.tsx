// @vitest-environment jsdom

import React from 'react';

import * as statsMock from 'mocks/stats/index';
import { render, routerState } from 'ui/shared/layout/testWrapper';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('next/router', async() => (await import('ui/shared/layout/testWrapper')).nextRouterModule());

import BlocksTabSlot from './BlocksTabSlot';

describe('BlocksTabSlot', () => {
  beforeEach(() => {
    routerState.pathname = '/blocks';
    routerState.query = {};
    fetchMock.resetMocks();
    fetchMock.mockResponse(JSON.stringify(statsMock.base), { headers: { 'Content-Type': 'application/json' } });
  });

  it('carries the network utilisation and the chain figures', () => {
    const { container } = render(<BlocksTabSlot/>);

    expect(container.textContent).toContain('Network utilization (last 50 blocks)');
    expect(container.textContent).toContain('Average block time');
    expect(container.textContent).toContain('Total blocks');
  });

  it('includes the latest canonical block when statistics lag behind', async() => {
    const { findByText } = render(<BlocksTabSlot height={ 53355304 }/>);

    expect(await findByText('53,355,304')).toBeTruthy();
  });

  it('leaves the pagination to the table card', () => {
    const { container } = render(<BlocksTabSlot/>);

    expect(container.querySelector('[data-scan-pagination]')).toBeNull();
    expect(container.querySelector('[data-pagination]')).toBeNull();
  });
});
