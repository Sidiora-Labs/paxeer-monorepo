import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { decodeV2Contract } from '@kindle/sdk';
import { canonicalCandleToDisplayBar, createReplayUdfDatafeed, type CanonicalSupply } from './udf-datafeed';
import type { Preview } from '@/page-modules/token/trade-preview';

const fixtures = new URL('../../core/test-fixtures/market-production/', import.meta.url);
const core = JSON.parse(readFileSync(new URL('core-api-wire.json', fixtures), 'utf8'));
const candleTemplate = decodeV2Contract('CandlesResponse', core.candles.body).data.items[0];
const watermark = decodeV2Contract('CandlesResponse', core.candles.body).watermark!;
const pool = candleTemplate.poolAddress;
const baseTime = Math.floor(Date.parse(candleTemplate.start) / 1000);
type Candle = typeof candleTemplate;
type Bar = ReturnType<typeof canonicalCandleToDisplayBar>;
type Position = { height: string; logIndex: string; transactionHash: string; transactionIndex?: string };
type FeedEvent = ['tick', number, number, number] | ['reset'];

const hashFor = (value: string) => {
  const hex = Array.from(value).map(char => char.charCodeAt(0).toString(16).padStart(2, '0')).join('');
  return `0x${hex.padStart(64, '0').slice(-64)}`;
};
const ratio = (value: number) => ({ numerator: String(Math.round(value * 1e12)), denominator: '1000000000000' });

function candleAt(start: number, close: number, volume: number, last: Position, revision = '1', interval = '1m'): Candle {
  const position = {
    ...candleTemplate.close.source.position!,
    ...last,
    transactionIndex: last.transactionIndex ?? '0',
    blockHash: candleTemplate.close.source.position!.blockHash,
  };
  const source = (value: typeof candleTemplate.close.source) => ({ ...value, position });
  const price = ratio(close);
  return decodeV2Contract('Candle', {
    ...candleTemplate,
    start: new Date(start * 1000).toISOString(),
    interval,
    revision,
    firstPosition: position,
    lastPosition: position,
    volumeUsdlRaw: String(Math.round(volume * 1e6)),
    buyVolumeUsdlRaw: String(Math.round(volume * 1e6)),
    sellVolumeUsdlRaw: '0',
    open: { ...candleTemplate.open, ...price, source: source(candleTemplate.open.source) },
    high: { ...candleTemplate.high, ...price, source: source(candleTemplate.high.source) },
    low: { ...candleTemplate.low, ...price, source: source(candleTemplate.low.source) },
    close: { ...candleTemplate.close, ...price, source: source(candleTemplate.close.source) },
  });
}

function earlyTrade(name: string, price: number, height: string, earlyIndex: string, sequence: string, globalIndex = ''): Preview {
  return {
    provisional: true,
    sequence,
    priceWad: String(Math.round(price * 1e18)),
    ordinal: earlyIndex,
    globalIndex,
    poolAddress: pool,
    side: 'buy',
    sender: hashFor(`sender-${name}`).slice(0, 42),
    tokenAmountRaw: '1',
    usdlAmountRaw: '1000000',
    recipient: null,
    recipientAttribution: 'unavailable',
    position: {
      chainId: '125',
      transactionHash: hashFor(`trade-${name}`),
      height,
      transactionIndex: '0',
      logIndex: earlyIndex,
    },
  };
}

function feedHarness(initial: Candle) {
  let candle = initial;
  const candleListeners: Array<(next: Candle) => void> = [];
  const market = {
    getSnapshot: () => ({ firstStateReady: true, noTradesYet: false, stats: null, rows: [] }),
    subscribe: () => () => {},
    subscribeCandles: (options: { topics: string[]; onSnapshot: (snapshot: unknown) => void; onEvent: (event: unknown) => void; onStatus: (status: unknown) => void }) => {
      const interval = options.topics[0]?.split('.').at(-1) === '5m' ? '5m' : '1m';
      const snapshotCandle = interval === '1m' ? candle : {
        ...candle,
        interval,
        start: new Date(Math.floor(baseTime / 300) * 300 * 1000).toISOString(),
      };
      const listener = (next: Candle) => {
        candle = next;
        const eventCandle = interval === '1m' ? next : {
          ...next,
          interval,
          start: new Date(Math.floor(baseTime / 300) * 300 * 1000).toISOString(),
        };
        options.onEvent({
          topic: `market.candles.${pool}.${interval}`,
          payload: eventCandle,
          revision: eventCandle.revision,
          watermark,
          sequence: '2',
        });
      };
      candleListeners.push(listener);
      options.onSnapshot({
        topics: [{ topic: `market.candles.${pool}.${interval}`, payload: snapshotCandle, revision: snapshotCandle.revision, sequence: '1', watermark }],
      });
      options.onStatus({ state: 'live' });
      return () => {
        const index = candleListeners.indexOf(listener);
        if (index >= 0) candleListeners.splice(index, 1);
      };
    },
  };
  const feed = createReplayUdfDatafeed(pool, 'price', undefined, undefined, undefined, undefined, undefined, undefined, market as never);
  return { feed, commit: (next: Candle) => candleListeners.slice().forEach(listener => listener(next)), current: () => candle };
}

async function subscribed(feed: ReturnType<typeof createReplayUdfDatafeed>, resolution = '1', guid = `preview-${resolution}`) {
  const log: FeedEvent[] = [];
  feed.subscribeBars({}, resolution, bar => {
    const value = bar as Bar;
    log.push(['tick', (value.time - baseTime * 1000) / 1000, value.close, value.volume]);
  }, guid, () => log.push(['reset']));
  await Promise.resolve();
  expect(log.length).toBeGreaterThan(0);
  return log;
}

function startFeed(flag = true, now = baseTime + 30) {
  vi.stubEnv('NEXT_PUBLIC_TRADE_PREVIEW_CHART', flag ? '1' : undefined);
  vi.useFakeTimers();
  vi.setSystemTime(now * 1000);
  const initial = candleAt(baseTime, 2, 10, { height: '100', logIndex: '5', transactionHash: hashFor('A') });
  const harness = feedHarness(initial);
  return { ...harness, p1: earlyTrade('p1', 2.1, '101', '1', '1'), p2: earlyTrade('p2', 2.2, '102', '2', '2'), p3: earlyTrade('p3', 2.3, '103', '3', '3') };
}

const commitA = (close: number, volume: number, trade: Preview, revision: string) => candleAt(baseTime, close, volume, {
  height: trade.position.height,
  logIndex: trade.globalIndex || trade.position.logIndex,
  transactionHash: trade.position.transactionHash,
}, revision);
const tickValues = (log: FeedEvent[]): Array<[number, number, number]> =>
  log.filter((event): event is ['tick', number, number, number] => event[0] === 'tick')
    .map(([, time, close, volume]) => [time, close, volume]);

afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });

describe('early trade chart rows', () => {
  it('row a', async () => {
    const { feed, commit, p1 } = startFeed();
    const log = await subscribed(feed);
    feed.setTradePreviews([p1]);
    commit(commitA(2.1, 11, p1, '2'));
    vi.setSystemTime((baseTime + 35.5) * 1000);
    feed.setTradePreviews([]);
    vi.advanceTimersByTime(2000);
    expect(tickValues(log).at(-1)).toEqual([0, 2.1, 11]);
    expect(log).not.toContainEqual(['reset']);
    feed.dispose();
  });

  it('row b', async () => {
    const { feed, commit, p1 } = startFeed();
    const log = await subscribed(feed);
    feed.setTradePreviews([p1]);
    feed.setTradePreviews([{ ...p1, globalIndex: '9' }]);
    commit(commitA(2.1, 11, { ...p1, globalIndex: '9' }, '2'));
    feed.setTradePreviews([]);
    vi.advanceTimersByTime(2000);
    expect(tickValues(log).at(-1)).toEqual([0, 2.1, 11]);
    expect(log).not.toContainEqual(['reset']);
    feed.dispose();
  });

  it('row c', async () => {
    const { feed, commit, p1, p2, p3 } = startFeed();
    const log = await subscribed(feed);
    feed.setTradePreviews([p1]);
    feed.setTradePreviews([p1, p2]);
    feed.setTradePreviews([p1, p2, p3]);
    commit(commitA(2.1, 11, p1, '2'));
    commit(commitA(2.3, 13, p3, '3'));
    expect(tickValues(log)).toEqual(expect.arrayContaining([[0, 2.1, 11], [0, 2.2, 12], [0, 2.3, 13]]));
    expect(tickValues(log).at(-1)).toEqual([0, 2.3, 13]);
    feed.dispose();
  });

  it('row d', async () => {
    const { feed, commit } = startFeed();
    const p1 = earlyTrade('d1', 2.1, '101', '1', '1');
    const p2 = earlyTrade('d2', 2.2, '101', '2', '2');
    const log = await subscribed(feed);
    feed.setTradePreviews([p1, p2]);
    commit(commitA(2.1, 11, p1, '2'));
    commit(commitA(2.2, 12, p2, '3'));
    expect(tickValues(log).at(-1)).toEqual([0, 2.2, 12]);
    feed.dispose();
  });

  it('row e', async () => {
    const { feed, p1 } = startFeed();
    const log = await subscribed(feed);
    feed.setTradePreviews([p1]);
    expect(tickValues(log).at(-1)).toEqual([0, 2.1, 11]);
    feed.dispose();
  });

  it('row f1', async () => {
    const { feed, p1 } = startFeed();
    const log = await subscribed(feed);
    feed.setTradePreviews([p1]);
    feed.setTradePreviews([]);
    vi.advanceTimersByTime(1000);
    feed.setTradePreviews([p1]);
    vi.advanceTimersByTime(1000);
    expect(tickValues(log).at(-1)).toEqual([0, 2.1, 11]);
    feed.dispose();
  });

  it('row f2', async () => {
    const { feed, p1 } = startFeed();
    const log = await subscribed(feed);
    feed.setTradePreviews([p1]);
    feed.setTradePreviews([]);
    vi.advanceTimersByTime(1500);
    expect(tickValues(log).at(-1)).toEqual([0, 2, 10]);
    feed.setTradePreviews([p1]);
    expect(tickValues(log).at(-1)).toEqual([0, 2.1, 11]);
    feed.dispose();
  });

  it('row g', async () => {
    const { feed, p1, p2 } = startFeed();
    const log = await subscribed(feed);
    feed.setTradePreviews([p1, p2]);
    feed.setTradePreviews([p2]);
    vi.advanceTimersByTime(2000);
    expect(tickValues(log).at(-1)).toEqual([0, 2.2, 11]);
    feed.setTradePreviews([]);
    vi.advanceTimersByTime(2000);
    expect(tickValues(log).at(-1)).toEqual([0, 2, 10]);
    feed.dispose();
  });

  it('row h', async () => {
    const { feed, p1 } = startFeed();
    const log = await subscribed(feed);
    feed.setTradePreviews([p1]);
    feed.setTradePreviews([]);
    vi.advanceTimersByTime(2000);
    expect(tickValues(log).slice(-2)).toEqual([[0, 2.1, 11], [0, 2, 10]]);
    expect(log).not.toContainEqual(['reset']);
    feed.dispose();
  });

  it('row i', async () => {
    const { feed, p1 } = startFeed(true, baseTime + 75);
    const log = await subscribed(feed);
    feed.setTradePreviews([p1]);
    expect(tickValues(log).at(-1)).toEqual([60, 2.1, 1]);
    feed.dispose();
    const before = startFeed(true, baseTime + 58);
    const beforeLog = await subscribed(before.feed);
    before.feed.setTradePreviews([before.p1]);
    expect(tickValues(beforeLog).at(-1)).toEqual([0, 2, 10]);
    before.feed.dispose();
    const after = startFeed(true, baseTime + 61);
    const afterLog = await subscribed(after.feed);
    after.feed.setTradePreviews([after.p1]);
    expect(tickValues(afterLog).at(-1)).toEqual([0, 2, 10]);
    after.feed.dispose();
  });

  it('row j', async () => {
    const { feed, p1 } = startFeed(true, baseTime + 75);
    const log = await subscribed(feed);
    feed.setTradePreviews([p1]);
    feed.setTradePreviews([]);
    vi.advanceTimersByTime(2000);
    expect(log.filter(event => event[0] === 'reset')).toHaveLength(1);
    feed.dispose();
  });

  it('row k1', async () => {
    const { feed, p1, p2 } = startFeed();
    const log = await subscribed(feed);
    feed.setTradePreviews([p1]);
    vi.setSystemTime((baseTime + 75) * 1000);
    feed.setTradePreviews([p1, p2]);
    feed.setTradePreviews([p1, p2]);
    feed.setTradePreviews([p1, p2]);
    feed.setTradePreviews([p1, p2]);
    expect(tickValues(log).slice(-2)).toEqual([[0, 2.1, 11], [60, 2.2, 1]]);
    expect(log).not.toContainEqual(['reset']);
    feed.dispose();
  });

  it('row k2', async () => {
    const { feed, commit, p1, p2 } = startFeed();
    const log = await subscribed(feed);
    feed.setTradePreviews([p1]);
    vi.setSystemTime((baseTime + 75) * 1000);
    feed.setTradePreviews([p1, p2]);
    commit(candleAt(baseTime, 2.05, 10.5, { height: '100', logIndex: '6', transactionHash: hashFor('correction') }, '2'));
    commit(commitA(2.1, 11.5, p1, '3'));
    commit(candleAt(baseTime + 60, 2.2, 1, { height: p2.position.height, logIndex: p2.position.logIndex, transactionHash: p2.position.transactionHash }, '1'));
    expect(log.filter(event => event[0] === 'reset')).toHaveLength(0);
    expect(tickValues(log).at(-1)).toEqual([60, 2.2, 1]);
    expect(tickValues(log).slice(2).some(([time]) => time < 60)).toBe(false);
    feed.dispose();
  });

  it('row l', async () => {
    const { feed, p1 } = startFeed();
    const log = await subscribed(feed);
    feed.setTradePreviews([p1]);
    expect(tickValues(log).at(-1)).toEqual([0, 2.1, 11]);
    feed.setSnapshotStats(null);
    expect(tickValues(log).at(-1)).toEqual([0, 2.1, 11]);
    feed.dispose();
  });

  it('row m', async () => {
    const { feed, p1 } = startFeed();
    const supply: CanonicalSupply = { raw: '1000000', decimals: 6 };
    const log = await subscribed(feed);
    feed.selectDisplay('mcap', supply);
    feed.setTradePreviews([p1]);
    const expected = canonicalCandleToDisplayBar(candleAt(baseTime, 2.1, 11, p1.position), 'mcap', supply).close;
    expect(tickValues(log).at(-1)?.[1]).toBe(expected);
    feed.dispose();
  });

  it('row n', async () => {
    const { feed, p1 } = startFeed();
    const log1 = await subscribed(feed, '1', 'preview-1');
    const log5 = await subscribed(feed, '5', 'preview-5');
    feed.setTradePreviews([p1]);
    feed.unsubscribeBars('preview-1');
    feed.subscribeBars({}, '1', bar => log1.push(['tick', (bar.time - baseTime * 1000) / 1000, bar.close, bar.volume]), 'preview-1', () => log1.push(['reset']));
    await Promise.resolve();
    expect(tickValues(log1).at(-1)).toEqual([0, 2.1, 11]);
    expect(tickValues(log5).at(-1)).toEqual([-120, 2.1, 11]);
    feed.dispose();
  });

  it('row o', async () => {
    const { feed, commit, p3 } = startFeed();
    const log = await subscribed(feed);
    feed.setTradePreviews([p3]);
    commit(candleAt(baseTime - 120, 2, 10, { height: '98', logIndex: '1', transactionHash: hashFor('old-2') }, '2'));
    commit(candleAt(baseTime - 60, 2, 10, { height: '99', logIndex: '1', transactionHash: hashFor('old-1') }, '3'));
    commit(candleAt(baseTime, 2, 10, { height: '102', logIndex: '1', transactionHash: hashFor('last-without-p3') }, '4'));
    expect(tickValues(log).at(-1)).toEqual([0, 2.3, 11]);
    feed.dispose();
  });

  it('row p', async () => {
    const a = startFeed(false);
    const aLog = await subscribed(a.feed);
    a.feed.setTradePreviews([a.p1]);
    a.commit(commitA(2.1, 11, a.p1, '2'));
    expect(tickValues(aLog).at(-1)).toEqual([0, 2.1, 11]);
    a.feed.dispose();
    const c = startFeed(false);
    const cLog = await subscribed(c.feed);
    c.feed.setTradePreviews([c.p1, c.p2, c.p3]);
    c.commit(commitA(2.1, 11, c.p1, '2'));
    c.commit(commitA(2.3, 13, c.p3, '3'));
    expect(tickValues(cLog).slice(-2)).toEqual([[0, 2.1, 11], [0, 2.3, 13]]);
    c.feed.dispose();
    const i = startFeed(false, baseTime + 75);
    const iLog = await subscribed(i.feed);
    i.feed.setTradePreviews([i.p1]);
    expect(tickValues(iLog).at(-1)).toEqual([0, 2, 10]);
    i.feed.dispose();
  });
});
