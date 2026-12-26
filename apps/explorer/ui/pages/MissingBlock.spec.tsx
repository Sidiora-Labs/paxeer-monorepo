// @vitest-environment jsdom

import React from 'react';

import AppErrorBoundary from 'ui/shared/AppError/AppErrorBoundary';
import { render, routerState } from 'ui/shared/layout/testWrapper';
import { beforeEach, expect, it, vi } from 'vitest';
import { waitFor } from 'vitest/lib';

import Block from './Block';
import BlockCountdown from './BlockCountdown';

const { replace, getBlock } = vi.hoisted(() => ({ replace: vi.fn(), getBlock: vi.fn() }));

vi.mock('next/router', async() => {
  const base = (await import('ui/shared/layout/testWrapper')).nextRouterModule();
  return { useRouter: () => ({ ...base.useRouter(), replace }) };
});
vi.mock('ui/block/useBlockRpcClient', () => ({ 'default': () => ({ rpcClient: { getBlock } }) }));

const headers = { 'Content-Type': 'application/json' };
beforeEach(() => {
  replace.mockReset();
  getBlock.mockReset();
  fetchMock.resetMocks();
});

function renderMissing(height: string, latest?: string) {
  routerState.pathname = '/block/[height_or_hash]';
  routerState.query = { height_or_hash: height };
  getBlock.mockImplementation(async({ blockTag }) => blockTag === 'latest' && latest ? { number: BigInt(latest) } : null);
  fetchMock.mockResponse(JSON.stringify({ message: 'Not found' }), { status: 404, headers });
  return render(<AppErrorBoundary><Block/></AppErrorBoundary>);
}

it.each([ [ '1000', '1,000' ], [ '0', '0' ], [ '00012', '12' ] ])('shows the missing block card for %s', async(height, formatted) => {
  const { container } = renderMissing(height, '1000');
  await waitFor(() => expect(container.textContent).toContain(`Block ${ formatted } is not in this explorer. It holds the more recent blocks only.`));
  expect(container.querySelector('[role="alert"] a')?.getAttribute('href')).toBe('/blocks');
  expect(container.textContent).not.toContain('Page not found');
  expect(replace).not.toHaveBeenCalled();
});

it('keeps the block card neutral without a latest block', async() => {
  const { container } = renderMissing('1000');
  await waitFor(() => expect(container.textContent).toContain('Block 1,000 was not found.'));
  expect(replace).not.toHaveBeenCalled();
});

it.each([ '9007199254740993', '9'.repeat(80) ])('routes the exact future height %s to the countdown', async height => {
  renderMissing(height, '9007199254740992');
  await waitFor(() => expect(replace).toHaveBeenCalledWith({ pathname: '/block/countdown/[height]', query: { height } }));
});

it('keeps the ordinary error for a missing hash', async() => {
  const { container } = renderMissing(`0x${ 'ab'.repeat(32) }`, '1000');
  await waitFor(() => expect(container.textContent).toContain('Page not found'));
  expect(container.querySelector('[role="alert"] a')?.getAttribute('href')).toBe('/');
  expect(replace).not.toHaveBeenCalled();
});

it('replaces a past countdown without showing a timer or reloading', async() => {
  routerState.pathname = '/block/countdown/[height]';
  routerState.query = { height: '1000' };
  fetchMock.mockResponse(JSON.stringify({ message: 'Error! Block number already pass', result: null, status: '0' }), { headers });
  const { container } = render(<BlockCountdown hideCapybaraRunner/>);
  expect(container.querySelector('[role="timer"]')).toBeNull();
  await waitFor(() => expect(replace).toHaveBeenCalledWith({ pathname: '/block/[height_or_hash]', query: { height_or_hash: '1000' } }));
  expect(container.textContent).not.toContain('Estimated target date');
  expect(container.querySelector('[role="timer"]')).toBeNull();
});

it('keeps a future countdown with an estimate', async() => {
  routerState.pathname = '/block/countdown/[height]';
  routerState.query = { height: '1200' };
  const result = { CountdownBlock: '1200', CurrentBlock: '1000', RemainingBlock: '200', EstimateTimeInSec: '60' };
  fetchMock.mockResponse(JSON.stringify({ result, status: '1' }), { headers });
  const { container } = render(<BlockCountdown hideCapybaraRunner/>);
  await waitFor(() => expect(container.querySelector('[role="timer"]')).toBeTruthy());
  expect(replace).not.toHaveBeenCalled();
});
