// @vitest-environment jsdom

import React from 'react';

import * as blockMock from 'mocks/blocks/block';
import * as internalTxsMock from 'mocks/txs/internalTxs';
import { base as transaction } from 'mocks/txs/tx';
import { render, routerState } from 'ui/shared/layout/testWrapper';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from 'vitest/lib';

const routerSpy = vi.hoisted(() => ({ push: vi.fn(() => Promise.resolve(true)) }));

vi.mock('next/router', async() => {
  const base = (await import('ui/shared/layout/testWrapper')).nextRouterModule();

  return {
    ...base,
    useRouter: () => ({ ...base.useRouter(), push: routerSpy.push }),
  };
});

import Block from './Block';

const responseInit = {
  headers: {
    'Content-Type': 'application/json',
  },
};

const height = String(blockMock.base.height);

const renderPage = async() => {
  const result = render(<Block/>);

  await waitFor(() => expect(result.container.textContent).toContain('#30,146,364'));

  return result;
};

describe('BlockPageContent', () => {
  beforeEach(() => {
    routerState.pathname = '/block/[height_or_hash]';
    routerState.query = { height_or_hash: height };
    routerSpy.push.mockClear();
    fetchMock.resetMocks();
    fetchMock.mockResponse((request) => {
      if (request.url.includes('/internal-transactions')) {
        return Promise.resolve({ body: JSON.stringify(internalTxsMock.baseResponse), ...responseInit });
      }
      if (request.url.includes('/transactions')) {
        return Promise.resolve({ body: JSON.stringify({ items: [ transaction ], next_page_params: null }), ...responseInit });
      }
      return Promise.resolve({ body: JSON.stringify(blockMock.base), ...responseInit });
    });
  });

  it('heads the page with the block title and its number', async() => {
    const { container } = await renderPage();

    expect(screen.getByRole('heading', { level: 1 }).textContent).toContain('Block');
    expect(container.querySelector('h1')?.nextElementSibling?.textContent).toContain('#30,146,364');
    expect(screen.getByRole('button', { name: 'Previous' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Next' })).toBeTruthy();
  }, 60_000);

  it('links the validator in the first details group', async() => {
    const { container } = await renderPage();
    const group = container.querySelector('[data-block-details-card] dl');

    expect(group?.querySelector('a[href*="/address/"]')?.getAttribute('href')).toContain(blockMock.base.miner.hash);
    expect(group?.textContent).toContain('Validated by');
  }, 60_000);

  it('lists the sections the block carries as pills', async() => {
    const { container } = await renderPage();

    const tabs = container.querySelector('[data-scan-section-tabs]') as HTMLElement;
    const titles = Array.from(tabs.querySelectorAll(':scope > div > [role="tablist"] > [data-tab]')).map((tab) => tab.textContent);

    expect(titles).toEqual([ 'Details', 'Transactions', 'Internal txns' ]);
    expect(container.querySelector('[data-tab="internal_txs"]')?.textContent).toBe('Internal txns');
  }, 60_000);

  it('puts the api entry beside the pills', async() => {
    const { container } = await renderPage();

    const rightSlot = container.querySelector('[data-scan-section-tabs] [data-right-slot]') as HTMLElement;

    expect(rightSlot.querySelector('[data-api-entry]')?.textContent).toBe('API');
  }, 60_000);

  it('opens on Details and links to the transaction tab', async() => {
    const { container } = await renderPage();

    expect(container.querySelector('[data-block-details-card] a[href$="?tab=txs"]')?.textContent).toBe('5 txns');
  }, 60_000);

  it('does not report the visible page as the total while the block count is pending', async() => {
    routerState.query = { height_or_hash: height, tab: 'txs' };
    fetchMock.mockResponse((request) => {
      const body = request.url.includes('/transactions') ? { items: [ transaction ], next_page_params: null } :
        { ...blockMock.base, transactions_count: null, price_update_count: null };
      return Promise.resolve({ body: JSON.stringify(body), ...responseInit });
    });
    const { container } = await renderPage();
    await waitFor(() => expect(container.querySelector('[data-scan-preview]')).not.toBeNull());
    expect(container.querySelector('[data-scan-table-card] [data-title]')?.textContent).toBe('—');
  });

  it('uses the transaction card with separate parties and preview', async() => {
    routerState.query = { height_or_hash: height, tab: 'txs' };
    const { container } = await renderPage();

    await waitFor(() => expect(container.querySelector('[data-scan-table-card] [data-scan-preview]')).not.toBeNull());
    expect(Array.from(container.querySelectorAll('th'), node => node.textContent)).toEqual(expect.arrayContaining([ 'From', 'To', 'Block' ]));
  }, 60_000);

  it('routes to the section a pill names, keeping the block out of the query string', async() => {
    const { container } = await renderPage();

    (container.querySelector('[data-tab="txs"]') as HTMLElement).click();

    await waitFor(() => {
      expect(routerSpy.push).toHaveBeenCalledWith(
        { pathname: '/block/[height_or_hash]', query: { height_or_hash: height, tab: 'txs' } },
        undefined,
        { shallow: true },
      );
    });
  }, 60_000);

  it('shows the internal transactions card when the route names that section', async() => {
    routerState.query = { height_or_hash: height, tab: 'internal_txs' };

    const { container } = render(<Block/>);

    await waitFor(() => {
      expect(container.querySelector('[data-scan-table-card] [data-title]')?.textContent)
        .toBe(`A total of ${ blockMock.base.internal_transactions_count } internal transactions found`);
    });
    expect(container.querySelector('[data-block-details-card]')).toBeNull();
  }, 60_000);
});
