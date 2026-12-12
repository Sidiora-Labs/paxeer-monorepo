import { QueryClient, QueryObserver, hydrate } from '@tanstack/react-query';
import { sharedPublicRead } from './shared-public-read';
import { receivedState } from '@/core/market/public-hydration';
import { describe, expect, it, vi } from 'vitest';
import { queryKeys } from '@/core/query-keys';
import { v2Reads } from '@/core/test-fixtures/market-production/v2-reads';
import { publicReads, publicState, startTraders, startTrades } from './public-reads';
import { startRanking } from './trending-boundary';

const origin = 'http://127.0.0.1:4301';
const origins = {
  data: origin, gateway: origin, metadata: origin, pnl: origin, stream: 'ws://127.0.0.1:4301',
  stats: null, livestream: null, privateApi: null, privateStream: null,
};

describe('first public reads', () => {
  it('starts both rankings and both sorted lists before any reply, with no authority or private calls', async () => {
    const reads = publicReads(origins);
    const requests: string[] = [];
    const resolvers: Array<() => void> = [];
    vi.spyOn(reads.operations, 'call').mockImplementation((operation, input) => {
      requests.push(operation + JSON.stringify(input));
      return new Promise((_, reject) => resolvers.push(() => reject(new Error('offline'))));
    });
    const pending = Promise.all([startRanking(reads, 'trending'), startRanking(reads, 'new')]);
    expect(requests).toHaveLength(4);
    for (const sort of ['trending', 'new']) {
      expect(requests.some(call => call.startsWith('IF_POOL_LIST') && call.includes(sort))).toBe(true);
      expect(requests.some(call => call.startsWith('IF_RANKINGS') && call.includes(sort))).toBe(true);
    }
    resolvers.forEach(finish => finish());
    await pending;
    expect(publicState(reads.client).queries).toHaveLength(0);
  });

  it('hands one pending trader page across hydration and starts trades independently of the shell', async () => {
    const reads = publicReads(origins);
    const pool = v2Reads.pools.real;
    const paths: string[] = [];
    vi.spyOn(reads.market, 'requestV2').mockImplementation(path => {
      paths.push(path);
      return new Promise(() => {});
    });
    vi.spyOn(reads.operations, 'call').mockImplementation(() => new Promise(() => {}));
    startTraders(reads);
    startTrades(reads, pool);
    expect(paths).toEqual(['/v2/leaderboards/trader?window=24h&limit=100', `/v2/pools/${pool}/trades?limit=100`]);
    const browser = new QueryClient();
    hydrate(browser, publicState(reads.client));
    const key = queryKeys.leaderboard('trader', '24h', 100);
    const duplicate = vi.fn();
    void browser.prefetchQuery({ queryKey: key, queryFn: duplicate });
    expect(duplicate).not.toHaveBeenCalled();
    expect(browser.getQueryState(key)?.fetchStatus).toBe('fetching');
    expect(browser.getQueryState(queryKeys.trades(origin, pool, null))?.fetchStatus).toBe('fetching');
  });
});

describe('anonymous server sharing', () => {
  it('coalesces 100 visitors by origin and evicts failures and expired answers', async () => {
    const read = sharedPublicRead<number>();
    const now = vi.spyOn(Date, 'now').mockReturnValue(1000);
    try {
      const load = vi.fn(async () => 1);
      await Promise.all(Array.from({ length: 100 }, () => read(origin, load)));
      expect(load).toHaveBeenCalledTimes(1);
      now.mockReturnValue(2999);
      expect(await read(origin, load)).toBe(1);
      expect(load).toHaveBeenCalledTimes(1);
      await expect(read('other', async () => { throw new Error('offline'); })).rejects.toThrow('offline');
      expect(await read('other', load)).toBe(1);
      now.mockReturnValue(3000);
      await read(origin, load);
      expect(load).toHaveBeenCalledTimes(3);
    } finally {
      now.mockRestore();
    }
  });
});

describe('delayed browser startup', () => {
  it('keeps pending markup on the first render even if Flight already has the answer', async () => {
    const key = queryKeys.platformStats();
    const server = new QueryClient();
    void server.prefetchQuery({ queryKey: key, queryFn: () => new Promise(() => {}) });
    const state = publicState(server);
    // React's fulfilled thenables call their handler synchronously.
    state.queries[0]!.promise = {
      then(resolve: (value: number) => void) { resolve(42); },
    } as unknown as Promise<number>;
    const browser = new QueryClient();
    hydrate(browser, receivedState(browser, state, Date.now()));
    expect(browser.getQueryState(key)?.status).toBe('pending');
    await browser.getQueryCache().find({ queryKey: key })?.promise;
    expect(browser.getQueryData(key)).toBe(42);
    browser.clear();
    server.clear();
  });

  it('takes a full freshness window on receipt, then reacts to live invalidation', async () => {
    const key = queryKeys.rankings(origin, 'trending', null, 50);
    const server = new QueryClient();
    server.setQueryData(key, 1, { updatedAt: Date.now() - 16000 });
    const client = new QueryClient();
    const state = publicState(server);
    const now = Date.now();
    hydrate(client, receivedState(client, state, now));
    expect(client.getQueryState(key)?.dataUpdatedAt).toBe(now);
    const queryFn = vi.fn(async () => 2);
    const observer = new QueryObserver(client, { queryKey: key, queryFn, staleTime: 10000 });
    const unsubscribe = observer.subscribe(() => {});
    expect(queryFn).not.toHaveBeenCalled();
    await client.invalidateQueries({ queryKey: key });
    expect(queryFn).toHaveBeenCalledTimes(1);
    expect(client.getQueryData(key)).toBe(2);
    hydrate(client, receivedState(client, state, now + 30000));
    expect(client.getQueryData(key)).toBe(2);
    unsubscribe();
    client.clear();
  });
});
