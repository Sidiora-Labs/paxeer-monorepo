// @vitest-environment jsdom

import { QueryClient, QueryObserver } from '@tanstack/react-query';
import { createHash } from 'node:crypto';
import { runInNewContext } from 'node:vm';
import React from 'react';

import { initialHomeQuery } from 'lib/api/takeHomeRequest';
import useApiQuery from 'lib/api/useApiQuery';
import * as blocks from 'mocks/blocks/block';
import * as stats from 'mocks/stats/index';
import * as txs from 'mocks/txs/tx';
import { InitialHomeSkeleton } from 'ui/shared/layout/InitialHomeSkeleton';
import { render as renderFrame } from 'ui/shared/layout/testWrapper';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { render, waitFor } from 'vitest/lib';

import generateCspPolicy from './csp/generateCspPolicy';
import { homeRequests, homeStart } from './homeRequests';

const answers = [ [ blocks.base ], [ txs.base, txs.priceUpdateItem ], stats.base ];
const json = { headers: { 'Content-Type': 'application/json' } };

function start(pathname = '/explorer', cookie = '', search = '') {
  const requests = homeRequests('/', false);
  expect(requests).toBeTruthy();
  runInNewContext(homeStart, {
    window, fetch, URLSearchParams, location: { pathname, search },
    document: { cookie, currentScript: { dataset: { requests } } },
  });
}

function Readers() {
  const block = useApiQuery('general:homepage_blocks');
  const tx = useApiQuery('general:homepage_txs');
  const network = useApiQuery('general:stats');
  return <div>{ block.data?.[0]?.hash }{ tx.data?.[0]?.hash }{ network.data?.total_blocks }</div>;
}

beforeEach(() => {
  fetchMock.resetMocks();
  answers.forEach(answer => fetchMock.mockResponseOnce(JSON.stringify(answer), json));
});

afterEach(() => {
  Reflect.deleteProperty(window, '__homeRequests');
});

it('allows exactly the public startup script by hash', () => {
  const hash = createHash('sha256').update(homeStart).digest('base64');
  expect(generateCspPolicy()).toContain(hash);
  expect(generateCspPolicy(true)).not.toContain(hash);
});

it('skips private requests, non-home routes and alternate paths', () => {
  expect(homeRequests('/', true)).toBeUndefined();
  expect(homeRequests('/blocks', false)).toBeUndefined();
  start('/elsewhere');
  start('/explorer', 'app_profile=private');
  start('/explorer', '', '?app-profile=private');
  expect(fetchMock).not.toHaveBeenCalled();
});

it.each([ true, false ])('shares every public GET with both readers, settled=%s', async(settled) => {
  start();
  expect(fetchMock).toHaveBeenCalledTimes(3);
  const requests = Array.from(window.__homeRequests!.values());
  expect(requests[2].headers).toEqual({ 'updated-gas-oracle': 'true' });
  if (settled) await Promise.all(requests.map(entry => entry.promise));
  const { container } = render(<><Readers/><Readers/></>);
  const expected = blocks.base.hash + txs.base.hash + stats.base.total_blocks;
  await waitFor(() => expect(container.textContent).toBe(expected.repeat(2)));
  expect(fetchMock).toHaveBeenCalledTimes(3);
  expect(window.__homeRequests?.size).toBe(0);
});

it('uses a settled snapshot even if the first mount outlasts its stale time', async() => {
  start();
  await Promise.all(Array.from(window.__homeRequests!.values(), entry => entry.promise));
  const client = new QueryClient();
  const resource = 'general:homepage_blocks';
  const passive = new QueryObserver(client, {
    queryKey: [ resource ],
    enabled: false,
    ...initialHomeQuery(resource, client, false),
  });
  expect(passive.getCurrentResult().data).toEqual([ blocks.base ]);
  const observer = new QueryObserver(client, {
    queryKey: [ resource ],
    ...initialHomeQuery(resource, client),
    staleTime: 0,
    queryFn: async() => {
      throw new Error('duplicate request');
    },
  });
  const unsubscribe = observer.subscribe(() => {});
  expect(observer.getCurrentResult().data).toEqual([ blocks.base ]);
  expect(observer.getCurrentResult().fetchStatus).toBe('idle');
  expect(initialHomeQuery(resource)).toBeUndefined();
  unsubscribe();
  passive.destroy();
  client.clear();
});

it('joins a response that settled after the passive reader created an empty cache entry', async() => {
  function List({ enabled }: { enabled: boolean }) {
    const blocks = useApiQuery('general:homepage_blocks', { queryOptions: { enabled } });
    return <div>{ blocks.data?.[0]?.hash }</div>;
  }

  start();
  const mounted = render(<List enabled={ false }/>);
  await Promise.all(Array.from(window.__homeRequests!.values(), entry => entry.promise));
  mounted.rerender(<List enabled/>);
  await waitFor(() => expect(mounted.container.textContent).toBe(blocks.base.hash));
  expect(fetchMock).toHaveBeenCalledTimes(3);
});

it('links the first public rows while preserving the same answers for the live queries', async() => {
  start();
  const mounted = renderFrame(<InitialHomeSkeleton/>);
  const link = (row: string) => mounted.container.querySelector(row + ' a')?.getAttribute('href');
  await waitFor(() => {
    expect(link(`[data-latest-block="${ blocks.base.height }"]`)).toBe(`/explorer/block/${ blocks.base.height }`);
    expect(link(`[data-latest-tx="${ txs.base.hash }"]`)).toBe(`/explorer/tx/${ txs.base.hash }`);
    expect(link(`[data-latest-tx="${ txs.priceUpdateItem.hash }"]`)).toBe(`/explorer/feed/update/${ txs.priceUpdateItem.hash }`);
  });
  expect(window.__homeRequests?.size).toBe(3);
  mounted.rerender(<section><Readers/></section>);
  const expected = blocks.base.hash + txs.base.hash + stats.base.total_blocks;
  await waitFor(() => expect(mounted.container.querySelector('section')?.textContent).toBe(expected));
  expect(fetchMock).toHaveBeenCalledTimes(3);
});

it.each([ 'failure', 'wrong shape', 'malformed' ])('falls back just for the failed resource on %s', async(reason) => {
  fetchMock.resetMocks();
  if (reason === 'failure') fetchMock.mockRejectOnce(new Error('offline'));
  else fetchMock.mockResponseOnce(reason === 'malformed' ? '{' : JSON.stringify([ txs.base ]), json);
  for (const answer of [ answers[1], answers[2], answers[0] ]) fetchMock.mockResponseOnce(JSON.stringify(answer), json);
  start();
  const { container } = render(<Readers/>);
  await waitFor(() => expect(container.textContent).toBe(blocks.base.hash + txs.base.hash + stats.base.total_blocks));
  expect(fetchMock).toHaveBeenCalledTimes(4);
  expect(fetchMock.mock.calls[3][0]).toBe(fetchMock.mock.calls[0][0]);
});
