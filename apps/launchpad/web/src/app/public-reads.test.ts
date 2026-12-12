import { QueryClient, hydrate } from '@tanstack/react-query';
import { describe, expect, it, vi } from 'vitest';
import { queryKeys } from '@/core/query-keys';
import { v2Reads } from '@/core/test-fixtures/market-production/v2-reads';
import { publicReads, publicState, startShellReads, startTrades } from './public-reads';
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
    startShellReads(reads);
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
