import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';
import { setTimeout as pause } from 'node:timers/promises';
import {
  browserStreamTransportV2,
  decodeV2Contract,
  SdkClient,
  type V2ContractTypes,
} from '@kindle/sdk';
import { expect, test, vi } from 'vitest';
import { chartModeFeed } from './chart-mode-feed';
import {
  canonicalCandleToDisplayBar,
  CHART_RESOLUTIONS,
  CANDLE_PAGE_LIMIT,
  createReplayUdfDatafeed,
  registerChartReplayTransport,
  resolutionToWsTimeframe,
  type ChartAccessibleView,
  type ChartMode,
} from './udf-datafeed';

const fixtures = new URL('../../core/test-fixtures/market-production/', import.meta.url);
const core = JSON.parse(readFileSync(new URL('core-api-wire.json', fixtures), 'utf8'));
const charts = JSON.parse(readFileSync(new URL('charts-wire.json', fixtures), 'utf8'));
const candlePage = decodeV2Contract('CandlesResponse', core.candles.body);
const snapshotPage = decodeV2Contract('TopicSnapshotReadResponse', core.snapshot.body);
const tradesPage = decodeV2Contract('TradesResponse', core.trades.body);
const poolDetail = core.v2Reads.responses.poolDetailReal.body;
const valuationPage = JSON.parse(charts.valuationHistory.bodyBytes);
const candleTemplate = candlePage.data.items[0];
const pool = candleTemplate.poolAddress;
const supply = {
  raw: valuationPage.valuations[0].supply[0].totalSupplyRaw as string,
  decimals: valuationPage.valuations[0].supply[0].decimals as number,
};
const minute = 60;
const base = Math.floor(Date.parse('2026-10-13T00:00:00.000Z') / 1000);
type Candle = V2ContractTypes['Candle'];
type Bar = ReturnType<typeof canonicalCandleToDisplayBar>;
type Feed = ReturnType<typeof createReplayUdfDatafeed>;
interface PeerSocket {
  send(frame: string): void;
  terminate(): void;
  on(event: 'message', receive: (bytes: Buffer) => void): void;
}
const { WebSocketServer } = createRequire(import.meta.url)('ws') as {
  WebSocketServer: new (options: { server: ReturnType<typeof createServer> }) => {
    clients: Set<PeerSocket>;
    on(event: 'connection', receive: (socket: PeerSocket) => void): void;
    close(callback: () => void): void;
  };
};

/** A candle with one trade (or several, when `prices` lists them in order) in the one-minute series. */
function candleAt(start: number, prices: number[], revision = candleTemplate.revision): Candle {
  const ratio = (value: number) => ({ numerator: String(value), denominator: '100000000000' });
  const high = Math.max(...prices),
    low = Math.min(...prices);
  return decodeV2Contract('Candle', {
    ...candleTemplate,
    interval: resolutionToWsTimeframe('1'),
    start: new Date(start * 1000).toISOString(),
    revision,
    open: { ...candleTemplate.open, ...ratio(prices[0]) },
    high: { ...candleTemplate.high, ...ratio(high) },
    low: { ...candleTemplate.low, ...ratio(low) },
    close: { ...candleTemplate.close, ...ratio(prices[prices.length - 1]) },
  });
}
/** Six single-trade candles at different prices with empty minutes between some of them. */
const sixSingleTrades = [
  candleAt(base, [1_000_000]),
  candleAt(base + minute, [1_300_000]),
  candleAt(base + 4 * minute, [900_000]),
  candleAt(base + 5 * minute, [1_100_000]),
  candleAt(base + 9 * minute, [1_600_000]),
  candleAt(base + 15 * minute, [1_200_000]),
];
function served(candle: Candle, mode: ChartMode = 'price'): Bar {
  return canonicalCandleToDisplayBar(candle, mode, mode === 'mcap' ? supply : undefined);
}
function history(feed: Feed, from: number, to: number) {
  return new Promise<Bar[]>((resolve, reject) => {
    feed.getBars({}, '1', { from, to }, (bars) => resolve(bars), (reason) => reject(new Error(reason)));
  });
}
async function until(check: () => boolean) {
  const deadline = performance.now() + 5000;
  while (!check()) {
    if (performance.now() >= deadline) throw new Error('Chart state did not settle');
    await pause(10);
  }
}
function ratioValue(text: string): number {
  const [numerator, denominator] = text.split('/');
  return denominator === undefined ? Number(numerator) : Number(numerator) / Number(denominator);
}
function expectJoined(bars: Bar[], candles: Candle[], mode: ChartMode = 'price') {
  expect(bars.map((bar) => bar.time)).toEqual(candles.map((candle) => Date.parse(candle.start)));
  bars.forEach((bar, index) => {
    const own = served(candles[index], mode);
    expect(bar.close).toBe(own.close);
    expect(bar.volume).toBe(own.volume);
    expect(bar.high).toBe(Math.max(own.high, bar.open));
    expect(bar.low).toBe(Math.min(own.low, bar.open));
    if (index > 0) expect(bar.open, `bar ${index} opens at the close before it`).toBe(bars[index - 1].close);
  });
}

/** Canonical candles, the pool record, the valuation route and the candle topic, all on one local peer. */
async function chartsPeer(options: { poolRecord?: boolean | 'unavailable' } = {}) {
  let candles: Candle[] = [];
  let snapshotCandle = candleTemplate;
  let sequence = 1;
  let refuse: (url: URL) => boolean = () => false;
  const candleReads: Array<{ from: string; to: string }> = [];
  const subscriptions = new Map<PeerSocket, V2ContractTypes['Subscribe']>();
  const server = createServer((request, response) => {
    const url = new URL(request.url!, 'http://localhost');
    response.setHeader('Content-Type', 'application/json');
    response.setHeader('X-Schema-Version', '2');
    const json = (body: unknown) => response.end(JSON.stringify(body));
    if (url.pathname.endsWith('/candles')) {
      const from = Date.parse(url.searchParams.get('from')!) / 1000;
      const to = Date.parse(url.searchParams.get('to')!) / 1000;
      candleReads.push({ from: url.searchParams.get('from')!, to: url.searchParams.get('to')! });
      if (refuse(url)) {
        response.writeHead(503);
        json({ code: 'INTEGRITY_QUARANTINED', retryable: true, retryAfterMs: 10 });
        return;
      }
      const matching = candles.filter(
        (candle) =>
          candle.interval === url.searchParams.get('interval') &&
          Date.parse(candle.start) / 1000 >= from &&
          Date.parse(candle.start) / 1000 < to
      );
      const offset = Number(url.searchParams.get('cursor') ?? 0);
      const limit = Number(url.searchParams.get('limit'));
      json(
        decodeV2Contract('CandlesResponse', {
          ...candlePage,
          data: {
            ...candlePage.data,
            seriesModelVersion: candles[0]?.seriesModelVersion ?? candlePage.data.seriesModelVersion,
            items: matching.slice(offset, offset + limit),
          },
          nextCursor: offset + limit < matching.length ? String(offset + limit) : null,
        })
      );
      return;
    }
    if (url.pathname === `/v2/pools/${pool}` && options.poolRecord) {
      if (options.poolRecord === 'unavailable') {
        response.writeHead(503);
        json({ code: 'DEPENDENCY_UNAVAILABLE', retryable: true, retryAfterMs: 5000 });
        return;
      }
      json(poolDetail);
      return;
    }
    if (url.pathname === '/v2/udf/history') {
      const from = Number(url.searchParams.get('from'));
      const to = Number(url.searchParams.get('to'));
      const matching = candles.filter(
        (candle) => Date.parse(candle.start) / 1000 >= from && Date.parse(candle.start) / 1000 < to
      );
      json({
        ...valuationPage,
        snapshotId: candlePage.data.snapshotId,
        t: matching.map((candle) => Date.parse(candle.start) / 1000),
        valuations: matching.map(() => structuredClone(valuationPage.valuations[0])),
      });
      return;
    }
    if (url.pathname === '/v2/snapshots') {
      const topic = url.searchParams.get('topics')!;
      json(
        decodeV2Contract('TopicSnapshotReadResponse', {
          ...snapshotPage,
          data: {
            snapshot: {
              ...snapshotPage.data.snapshot,
              topics: [
                {
                  topic,
                  payload: snapshotCandle,
                  revision: snapshotCandle.revision,
                  sequence: String(sequence),
                  watermark: candlePage.watermark,
                },
              ],
            },
          },
        })
      );
      return;
    }
    if (url.pathname.endsWith('/trades')) {
      json(tradesPage);
      return;
    }
    response.writeHead(404);
    response.end('{}');
  });
  const sockets = new WebSocketServer({ server });
  const sendControl = (socket: PeerSocket, subscriptionId: string, op: 'subscribed' | 'checkpoint' | 'heartbeat') => {
    const recorded =
      op === 'heartbeat'
        ? JSON.parse(core.heartbeat.frameBytes)
        : core.replayFrames.find((frame: { op: string }) => frame.op === op);
    socket.send(
      JSON.stringify(
        decodeV2Contract('StreamControl', {
          ...recorded,
          subscriptionId,
          ...(op === 'subscribed'
            ? {
                topics: subscriptions
                  .get(socket)!
                  .topics.map((topic) => ({ topic, accepted: true, code: '' })),
              }
            : {}),
        })
      )
    );
  };
  sockets.on('connection', (socket) =>
    socket.on('message', (bytes) => {
      const frame = JSON.parse(bytes.toString());
      if (frame.op === 'ping') {
        sendControl(socket, subscriptions.get(socket)!.subscriptionId, 'heartbeat');
        return;
      }
      const subscribe = decodeV2Contract('Subscribe', frame);
      subscriptions.set(socket, subscribe);
      sendControl(socket, subscribe.subscriptionId, 'subscribed');
      sendControl(socket, subscribe.subscriptionId, 'checkpoint');
    })
  );
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    origin,
    candleReads,
    refusePages: (predicate: typeof refuse) => { refuse = predicate; },
    setCandles: (values: Candle[]) => {
      candles = values;
    },
    setSnapshot: (candle: Candle) => {
      snapshotCandle = candle;
    },
    update: (candle: Candle) => {
      snapshotCandle = candle;
      candles = [
        ...candles.filter((old) => old.interval !== candle.interval || old.start !== candle.start),
        candle,
      ].sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
      sequence++;
      for (const [socket, subscription] of subscriptions) {
        const topic = `market.candles.${pool}.${candle.interval}`;
        if (!subscription.topics.includes(topic)) continue;
        socket.send(
          JSON.stringify(
            decodeV2Contract('CandleEvent', {
              ...core.liveFrames[0],
              topic,
              payload: candle,
              revision: candle.revision,
              sequence: String(sequence),
              watermark: candlePage.watermark,
            })
          )
        );
      }
    },
    close: async () => {
      for (const socket of sockets.clients) socket.terminate();
      await new Promise<void>((resolve) => sockets.close(resolve));
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
    },
  };
}
type Peer = Awaited<ReturnType<typeof chartsPeer>>;
function bind(peer: Peer) {
  const streamOrigin = peer.origin.replace(/^http/, 'ws');
  const client = new SdkClient({
    apiOrigin: peer.origin,
    identityOrigin: peer.origin,
    mediaOrigin: peer.origin,
    streamOrigin,
    approvedStreamOrigins: [streamOrigin],
    production: false,
  });
  const authorization = new AbortController();
  const release = registerChartReplayTransport({
    transport: browserStreamTransportV2(client, { applicationOrigin: peer.origin, snapshotPath: '/v2/snapshots' }, false),
    signal: authorization.signal,
  });
  return () => {
    authorization.abort();
    release();
  };
}
function feedFor(peer: Peer, mode: ChartMode = 'price', views: ChartAccessibleView[] = []) {
  return createReplayUdfDatafeed(
    pool,
    mode,
    () => {},
    mode === 'mcap' ? supply : undefined,
    { apiOrigin: peer.origin, valuationOrigin: peer.origin },
    (view) => views.push(view)
  );
}
async function withPeer(run: (peer: Peer) => Promise<void>, options?: Parameters<typeof chartsPeer>[0]) {
  const peer = await chartsPeer(options);
  try {
    await run(peer);
  } finally {
    await peer.close();
  }
}

async function barsOpenAtThePreviousClose() {
  await withPeer(async (peer) => {
    peer.setCandles(sixSingleTrades);
    const feed = feedFor(peer);
    try {
      const bars = await history(feed, base - 10 * minute, base + 20 * minute);
      expect(bars).toHaveLength(6);
      expect(bars[0]).toEqual(served(sixSingleTrades[0]));
      expectJoined(bars, sixSingleTrades);
      // Every candle has one trade at its own price: the drawn bar spans from the close before it.
      for (let index = 1; index < bars.length; index++) expect(bars[index].high).toBeGreaterThan(bars[index].low);
    } finally {
      feed.dispose();
    }
  });
}
test(barsOpenAtThePreviousClose, barsOpenAtThePreviousClose);

test('minute candles render before the pool detail retry window', async () => {
  await withPeer(async (peer) => {
    peer.setCandles(sixSingleTrades);
    const feed = feedFor(peer);
    try {
      const bars = await history(feed, base - 10 * minute, base + 20 * minute);
      expect(bars[0]).toEqual(served(sixSingleTrades[0]));
      expectJoined(bars, sixSingleTrades);
    } finally {
      feed.dispose();
    }
  }, { poolRecord: 'unavailable' });
}, 3000);

async function firstBarOpensAtTheStartingPrice() {
  const virtual = BigInt(poolDetail.data.pool.virtualUsdlReserveRaw);
  const decimals = BigInt(poolDetail.data.token.decimals);
  const total = BigInt(poolDetail.data.token.totalSupplyRaw);
  // Exact quotient to 30 places, then one rounding, as the feed rounds.
  const startingPrice = Number(`${(virtual * 10n ** decimals * 10n ** 30n) / (total * 1_000_000n)}e-30`);
  const startingValuation = Number(virtual) / 1_000_000;
  await withPeer(
    async (peer) => {
      peer.setCandles(sixSingleTrades);
      const views: ChartAccessibleView[] = [];
      const feed = feedFor(peer, 'price', views);
      const marketCap = feedFor(peer, 'mcap');
      try {
        const bars = await history(feed, base - 10 * minute, base + 20 * minute);
        expect(bars[0].open).toBe(startingPrice);
        expect(bars[0].low).toBe(Math.min(served(sixSingleTrades[0]).low, startingPrice));
        expectJoined(bars, sixSingleTrades);
        expect(ratioValue(views.at(-1)!.rows[0].open)).toBe(startingPrice);
        const valued = await history(marketCap, base - 10 * minute, base + 20 * minute);
        expect(valued[0].open).toBe(startingValuation);
        expectJoined(valued, sixSingleTrades, 'mcap');
      } finally {
        feed.dispose();
        marketCap.dispose();
      }
    },
    { poolRecord: true }
  );
  // Without a readable pool record the first bar keeps its own served open.
  await withPeer(async (peer) => {
    peer.setCandles(sixSingleTrades);
    const feed = feedFor(peer);
    try {
      expect((await history(feed, base - 10 * minute, base + 20 * minute))[0]).toEqual(served(sixSingleTrades[0]));
    } finally {
      feed.dispose();
    }
  });
}
test(firstBarOpensAtTheStartingPrice, firstBarOpensAtTheStartingPrice);

async function pageBoundaryKeepsContinuity() {
  await withPeer(async (peer) => {
    // Many earlier candles than one page holds, then a long quiet stretch before the newest page.
    const early = Array.from({ length: 70 }, (_, index) =>
      candleAt(base + index * minute, [1_000_000 + ((index * 7919) % 500_000)])
    );
    const late = [
      candleAt(base + 300 * minute, [700_000]),
      candleAt(base + 302 * minute, [2_100_000]),
      candleAt(base + 303 * minute, [1_500_000]),
    ];
    peer.setCandles([...early, ...late]);
    const feed = feedFor(peer);
    try {
      const newest = await history(feed, base + 250 * minute, base + 310 * minute);
      // Only the initial oldest-first probe (including its cursor) may
      // start before launch. Never walk forward from 1970 by halving.
      const beforeLaunch = peer.candleReads.filter(({ from }) => Date.parse(from) < base * 1000);
      expect(beforeLaunch.every(({ from }) => Date.parse(from) === 0)).toBe(true);
      const handed = structuredClone(newest);
      const reads = peer.candleReads.length;
      const older = await history(feed, base, base + 250 * minute);
      expect(peer.candleReads.length - reads, 'at most two extra predecessor reads').toBeLessThanOrEqual(Math.ceil(early.length / CANDLE_PAGE_LIMIT) + 2);
      expect(newest[0].open, 'the newest page already opened at the close before it').toBe(older.at(-1)!.close);
      expectJoined(older, early);
      expectJoined([...older, ...newest], [...early, ...late]);
      const times = [...older, ...newest].map((bar) => bar.time);
      expect(new Set(times).size, 'no bar is handed over twice').toBe(times.length);
      expect(newest).toEqual(handed);
      expect(await history(feed, base + 250 * minute, base + 310 * minute), 'a handed bar never changes').toEqual(handed);
    } finally {
      feed.dispose();
    }
  });
}
test(pageBoundaryKeepsContinuity, pageBoundaryKeepsContinuity);

async function liveBarOpensAtThePreviousClose(mode: ChartMode) {
  await withPeer(async (peer) => {
    const release = bind(peer);
    peer.setCandles(sixSingleTrades);
    peer.setSnapshot(sixSingleTrades.at(-1)!);
    const feed = feedFor(peer, mode);
    const ticks: Bar[] = [];
    try {
      const bars = await history(feed, base - 10 * minute, base + 20 * minute);
      feed.subscribeBars({}, '1', (bar) => ticks.push(bar), 'chart');
      await until(() => feed.replayStatus()[0]?.replayComplete === true && ticks.length >= 1);
      // The snapshot replays the newest candle: it is drawn exactly as the history handed it.
      expect(ticks.at(-1)).toEqual(bars.at(-1));
      const next = candleAt(base + 18 * minute, [800_000]);
      peer.update(next);
      await until(() => ticks.at(-1)?.time === Date.parse(next.start));
      expect(ticks.at(-1)!.open).toBe(bars.at(-1)!.close);
      expectJoined([bars.at(-1)!, ticks.at(-1)!], [sixSingleTrades.at(-1)!, next], mode);
      const opened = ticks.at(-1)!.open;
      const updated = candleAt(base + 18 * minute, [800_000, 600_000, 1_900_000, 1_000_000], String(BigInt(next.revision) + 1n));
      peer.update(updated);
      await until(() => ticks.at(-1)?.close === served(updated, mode).close);
      expect(ticks.at(-1)!.open, 'an update keeps the open').toBe(opened);
      expect(ticks.at(-1)!.high).toBe(served(updated, mode).high);
      expect(ticks.at(-1)!.low).toBe(served(updated, mode).low);
      const after = candleAt(base + 25 * minute, [1_250_000]);
      peer.update(after);
      await until(() => ticks.at(-1)?.time === Date.parse(after.start));
      expect(ticks.at(-1)!.open).toBe(served(updated, mode).close);
      expectJoined(ticks.slice(-1), [after], mode);
    } finally {
      feed.dispose();
      release();
    }
  });
}
test.each(['price', 'mcap'] as const)('live %s bars open at the previous close', liveBarOpensAtThePreviousClose, 15000);

test('fixed supply keeps the series across all interval changes and back to 1m', async () => {
  await withPeer(async (peer) => {
    const feed = feedFor(peer, 'mcap');
    try {
      for (const resolution of [...Object.keys(CHART_RESOLUTIONS), '1']) {
        const { timeframe, seconds } = CHART_RESOLUTIONS[resolution as keyof typeof CHART_RESOLUTIONS];
        const rows = sixSingleTrades.map((candle, i) => ({
          ...candle, interval: timeframe, start: new Date((base + i * seconds) * 1000).toISOString(),
        }));
        peer.setCandles(rows);
        const bars = await new Promise<Bar[]>((resolve, reject) =>
          feed.getBars({}, resolution, { from: base, to: base + rows.length * seconds }, resolve, reject));
        expectJoined(bars, rows, 'mcap');
      }
    } finally {
      feed.dispose();
    }
  });
}, 15000);

async function marketCapBarsAreContinuous() {
  await withPeer(async (peer) => {
    peer.setCandles(sixSingleTrades);
    const feed = feedFor(peer, 'mcap');
    try {
      const older = await history(feed, base - 10 * minute, base + 5 * minute);
      const newer = await history(feed, base + 5 * minute, base + 20 * minute);
      expect(newer[0].open).toBe(older.at(-1)!.close);
      expectJoined([...older, ...newer], sixSingleTrades, 'mcap');
    } finally {
      feed.dispose();
    }
  });
}
test(marketCapBarsAreContinuous, marketCapBarsAreContinuous);

async function noBarIsInventedForAnEmptyInterval() {
  await withPeer(async (peer) => {
    peer.setCandles(sixSingleTrades);
    const feed = feedFor(peer);
    try {
      const bars = await history(feed, base - 10 * minute, base + 20 * minute);
      expect(bars.map((bar) => bar.time)).toEqual(sixSingleTrades.map((candle) => Date.parse(candle.start)));
      expect(bars.map((bar) => bar.volume)).toEqual(sixSingleTrades.map((candle) => served(candle).volume));
      // Candles across empty minutes are joined in price, not in time.
      expect(bars[2].open).toBe(bars[1].close);
      expect(bars[5].open).toBe(bars[4].close);
      expect(await history(feed, base + 10 * minute, base + 15 * minute)).toEqual([]);
    } finally {
      feed.dispose();
    }
  });
}
test(noBarIsInventedForAnEmptyInterval, noBarIsInventedForAnEmptyInterval);

async function priceListShowsTheDrawnBars() {
  await withPeer(async (peer) => {
    peer.setCandles(sixSingleTrades);
    const views: ChartAccessibleView[] = [];
    const feed = feedFor(peer, 'price', views);
    try {
      const newer = await history(feed, base + 5 * minute, base + 20 * minute);
      const older = await history(feed, base - 10 * minute, base + 5 * minute);
      const bars = [...older, ...newer];
      const rows = views.at(-1)!.rows.filter((row) => row.interval === '1m');
      expect(rows.map((row) => Date.parse(row.start))).toEqual(bars.map((bar) => bar.time));
      rows.forEach((row, index) => {
        for (const name of ['open', 'high', 'low', 'close'] as const)
          expect(ratioValue(row[name]), `${name} of row ${index}`).toBeCloseTo(bars[index][name], 15);
        if (index > 0) expect(row.open).toBe(rows[index - 1].close);
      });
    } finally {
      feed.dispose();
    }
  });
}
test(priceListShowsTheDrawnBars, priceListShowsTheDrawnBars);

test('each fill marks only the latest close with the shared stats price and total valuation', async () => {
  await withPeer(async (peer) => {
    const position = candleTemplate.close.source.position!;
    const trades = sixSingleTrades.map((candle, i) => {
      const eventId = String(i + 1).padStart(64, '0');
      return {
        candle: { ...candle, close: { ...candle.close, source: { ...candle.close.source, sourceEventId: eventId } } },
        trade: { ...tradesPage.data.items[0], eventId, position },
      };
    });
    const candles: Candle[] = [];
    for (const { candle, trade } of trades) {
      candles.push(candle);
      peer.setCandles(candles);
      const spotPriceWad = BigInt(candle.close.numerator) * 11000000n;
      const totalSupplyValuationUsdlRaw = spotPriceWad * BigInt(supply.raw) / 10n ** BigInt(12 + supply.decimals);
      const stats = {
        ...poolDetail.data.stats, poolAddress: pool,
        watermark: { ...poolDetail.data.stats.watermark, height: position.height, blockHash: position.blockHash },
        spotPriceWad: String(spotPriceWad), totalSupplyValuationUsdlRaw: String(totalSupplyValuationUsdlRaw),
      };
      const market = {
        getSnapshot: () => ({ firstStateReady: true, noTradesYet: false, stats, rows: [trade] }),
        subscribe: () => () => {},
      };
      for (const mode of ['price', 'mcap'] as const) {
        const feed = createReplayUdfDatafeed(pool, mode, undefined, supply,
          { apiOrigin: peer.origin, valuationOrigin: peer.origin }, undefined, undefined, undefined, market);
        try {
          const bars = await history(feed, base, base + 20 * minute);
          const last = bars[bars.length - 1];
          expect(last.close).toBe(mode === 'price' ? Number(spotPriceWad) / 1e18 : Number(totalSupplyValuationUsdlRaw) / 1e6);
          expect(last.high).toBeGreaterThanOrEqual(last.close);
          expect(last.low).toBeLessThanOrEqual(last.close);
          expect(bars.slice(0, -1).map(bar => bar.close)).toEqual(candles.slice(0, -1).map(item => served(item, mode).close));
        } finally {
          feed.dispose();
        }
      }
    }
  });
}, 30000);

function marked(candle: Candle): Candle {
  const result = structuredClone(candle);
  result.seriesModelVersion = 'qualified-mark-v3';
  for (const price of [result.open, result.high, result.low, result.close]) {
    price.source.kind = 'post_swap_spot';
    price.source.amountBasis = 'effective_reserves';
  }
  return result;
}

test('a mark candle keeps the recorded close and extrema even when stats describe another fill in the block', async () => {
  await withPeer(async (peer) => {
    const candle = marked(candleAt(base, [1_200_000, 1_500_000, 1_100_000]));
    peer.setCandles([candle]);
    const position = candle.close.source.position!;
    const stats = {
      ...poolDetail.data.stats, poolAddress: pool, spotPriceWad: '999000000000000',
      watermark: { ...poolDetail.data.stats.watermark, height: position.height, blockHash: position.blockHash },
      totalSupplyValuationUsdlRaw: '999000000000',
    };
    const trade = { ...tradesPage.data.items[0], eventId: candle.close.source.sourceEventId!, position };
    const market = {
      getSnapshot: () => ({ firstStateReady: true, noTradesYet: false, stats, rows: [trade] }),
      subscribe: () => () => {},
    };
    for (const mode of ['price', 'mcap'] as const) {
      const feed = createReplayUdfDatafeed(pool, mode, undefined, supply,
        { apiOrigin: peer.origin, valuationOrigin: peer.origin }, undefined, undefined, undefined, market);
      try {
        expect(await history(feed, base, base + minute)).toEqual([served(candle, mode)]);
      } finally {
        feed.dispose();
      }
    }
  });
});

test('only the first swap source opens a mark series at the pool reserve ratio', async () => {
  await withPeer(async (peer) => {
    const first = marked(sixSingleTrades[0]);
    const next = marked(sixSingleTrades[1]);
    next.firstPosition = { ...next.firstPosition, logIndex: '9' };
    next.open = first.close;
    next.low = first.close;
    peer.setCandles([first, next]);
    const feed = feedFor(peer);
    try {
      const [a, b] = await history(feed, base, base + 2 * minute);
      expect(a.open).toBe(Number(poolDetail.data.pool.virtualUsdlReserveRaw) *
        10 ** (poolDetail.data.token.decimals - 6) / Number(poolDetail.data.token.totalSupplyRaw));
      expect(b.open).toBe(a.close);
      expect(peer.candleReads).toHaveLength(1);
    } finally {
      feed.dispose();
    }
  }, { poolRecord: true });
});

test.each(['price', 'mcap'] as const)('first live %s mark opens like fresh history', async mode => {
  await withPeer(async peer => {
    const release = bind(peer);
    const first = marked(sixSingleTrades[0]);
    peer.setCandles([first]);
    peer.setSnapshot(first);
    const feed = feedFor(peer, mode);
    const fresh = feedFor(peer, mode);
    const ticks: Bar[] = [];
    try {
      const [bar] = await history(fresh, base, base + minute);
      expect(bar.open).not.toBe(bar.close);
      feed.subscribeBars({}, '1', tick => ticks.push(tick), 'first');
      await until(() => ticks.at(-1)?.open === bar.open);
      expect(ticks.at(-1)).toEqual(bar);
    } finally {
      feed.dispose();
      fresh.dispose();
      release();
    }
  }, { poolRecord: true });
}, 15000);

test('refused backfill retries the same range and keeps the accepted tail on reset', async () => {
  await withPeer(async peer => {
    const late = base + 4 * 86400;
    const tail = marked(candleAt(late, [1_500_000]));
    tail.open.source.position!.logIndex = '999';
    peer.setCandles([marked(sixSingleTrades[0]), tail]);
    const feed = feedFor(peer);
    const failed: URL[] = [];
    peer.refusePages(url => {
      if (Date.parse(url.searchParams.get('from')!) !== 0) return false;
      failed.push(url);
      return true;
    });
    try {
      const bars = await new Promise<Bar[]>((resolve, reject) =>
        feed.getBars({}, '1', { from: late, to: late + minute, countBack: 300 },
          (items, meta) => meta.noData ? reject(new Error('Lost tail')) : resolve(items), reject)
      );
      expect(failed.map(url => url.searchParams.get('limit'))).toEqual(['18', '9']);
      expect(failed[0].searchParams.get('to')).toBe(failed[1].searchParams.get('to'));
      expect(bars.map(bar => bar.time)).toEqual([late * 1000]);
      peer.refusePages(() => true);
      await new Promise<void>((resolve, reject) =>
        feed.getBars({}, '1', { from: late - 300 * minute, to: late, countBack: 299, firstDataRequest: false },
          (items, meta) => items.length === 0 && meta.noData ? resolve() : reject(new Error('Expected end of read')),
          reject)
      );
      expect(await history(feed, late, late + minute)).toEqual(bars);
      peer.refusePages(() => false);
      await pause(200);
      expect(await history(feed, base, base + minute)).toHaveLength(1);
    } finally {
      feed.dispose();
    }
  });
});

test('a smaller retry binds subsequent cursors and a failed reset retains the full series', async () => {
  await withPeer(async peer => {
    const candles = Array.from({ length: 51 }, (_, i) =>
      marked(candleAt(base + i * minute, [1_000_000 + i])));
    peer.setCandles(candles);
    const reads: string[][] = [];
    const feed = feedFor(peer);
    try {
      await history(feed, base, base + minute);
      peer.refusePages(({ searchParams }) => {
        reads.push([searchParams.get('limit')!, searchParams.get('cursor') ?? '']);
        return reads.length === 1;
      });
      const bars = await history(feed, base, base + 51 * minute);
      expect(reads).toEqual([['18', ''], ['9', ''], ['9', '9'], ['9', '18'], ['9', '27'], ['9', '36'], ['9', '45']]);
      expect(bars).toHaveLength(51);
      peer.refusePages(url => url.searchParams.has('cursor'));
      expect(await history(feed, base, base + 51 * minute)).toEqual(bars);
    } finally {
      feed.dispose();
    }
  });
});

test('a failed cursor keeps the validated prefix and retries with the bound limit', async () => {
  await withPeer(async peer => {
    const candles = Array.from({ length: 51 }, (_, i) =>
      marked(candleAt(base + i * minute, [1_000_000 + i])));
    peer.setCandles(candles);
    const failed: string[] = [];
    peer.refusePages(url => {
      if (!url.searchParams.has('cursor')) return false;
      failed.push(url.search);
      return true;
    });
    const feed = feedFor(peer);
    try {
      const bars = await history(feed, base, base + 51 * minute);
      expect(bars.map(bar => bar.time)).toEqual(candles.slice(0, 18).map(c => Date.parse(c.start)));
      expect(failed).toHaveLength(2);
      expect(failed[1]).toBe(failed[0]);
    } finally {
      feed.dispose();
    }
  });
});

test('countBack includes sparse older trades on first load and reset', async () => {
  await withPeer(async peer => {
    const late = base + 4 * 86400;
    const candles = [...sixSingleTrades, candleAt(late, [1_500_000])];
    peer.setCandles(candles);
    const feed = feedFor(peer);
    try {
      for (const firstDataRequest of [true, false]) {
        for (const countBack of [3, 50]) {
          const bars = await new Promise<Bar[]>((resolve, reject) =>
            feed.getBars({}, '1', { from: late, to: late + minute, countBack, firstDataRequest },
              (items, meta) => meta.noData ? reject(new Error('Premature end of history')) : resolve(items), reject)
          );
          expectJoined(bars, candles.slice(-countBack));
        }
      }
    } finally {
      feed.dispose();
    }
  });
});

test('opening readers share a page and use its preceding bucket without returning it', async () => {
  await withPeer(async peer => {
    peer.setCandles(sixSingleTrades);
    const feed = feedFor(peer);
    const from = base + minute;
    const to = base + 20 * minute;
    const read = (accessible: boolean) => new Promise<Bar[]>((resolve, reject) =>
      feed.getBars({}, '1', { from, to, accessible, firstDataRequest: !accessible }, resolve, reject)
    );
    try {
      const [accessible, chart] = await Promise.all([read(true), read(false)]);
      expect(peer.candleReads).toHaveLength(1);
      expect(chart).toEqual(accessible);
      expectJoined(chart, sixSingleTrades.slice(1));
      expect(chart[0].open).toBe(served(sixSingleTrades[0]).close);
      await read(false);
      expect(peer.candleReads.length).toBeGreaterThan(1);
    } finally {
      feed.dispose();
    }
  });
});

test('switching units reuses canonical history and retires old callbacks while the stream continues', async () => {
  await withPeer(async (peer) => {
    peer.setCandles(sixSingleTrades);
    const replay = feedFor(peer);
    const feed = chartModeFeed(replay, pool);
    const price = { ticker: feed.symbol() };
    const period = { from: base - 10 * minute, to: base + 20 * minute };
    const read = () => new Promise<Bar[]>((resolve, reject) =>
      feed.getBars({ ticker: feed.symbol() }, '1', period, resolve, reject));
    try {
      expectJoined(await read(), sixSingleTrades);
      const reads = peer.candleReads.length;
      let late = false;
      const pending = vi.spyOn(replay, 'getBars').mockImplementationOnce((_s, _r, _p, result) => {
        queueMicrotask(() => result([served(sixSingleTrades[0])], {}));
      });
      feed.getBars(price, '1', period, () => { late = true; }, () => { late = true; });
      pending.mockRestore();
      const staleError = vi.fn();
      const staleMarks = vi.fn();
      vi.spyOn(replay, 'getBars').mockImplementationOnce((_s, _r, _p, _result, error) => {
        queueMicrotask(() => error('late history failure'));
      });
      vi.spyOn(replay, 'getMarks').mockImplementationOnce((_s, _from, _to, callback) => {
        queueMicrotask(() => callback([]));
      });
      feed.getBars(price, '1', period, vi.fn(), staleError);
      feed.getMarks(price, period.from, period.to, staleMarks);
      let send!: (bar: Bar) => void;
      vi.spyOn(replay, 'subscribeBars').mockImplementation((_s, _r, tick) => { send = tick; });
      vi.spyOn(replay, 'retarget').mockImplementation((_guid, tick) => { send = tick; });
      const old = vi.fn();
      feed.subscribeBars(price, '1', old, 'price');
      const stale = send;
      replay.selectResolution('5');
      replay.selectResolution('1');
      feed.selectMode('mcap', supply);
      expectJoined(await read(), sixSingleTrades, 'mcap');
      expect(late).toBe(false);
      expect(staleError).not.toHaveBeenCalled();
      expect(staleMarks).not.toHaveBeenCalled();
      const cap = { ticker: feed.symbol() };
      const earlier = await new Promise<Bar[]>((resolve, reject) =>
        feed.getBars(cap, '1', { from: base - minute, to: base, firstDataRequest: false },
          (bars, meta) => meta.noData ? resolve(bars) : reject(new Error('Expected series start')), reject));
      expect(earlier).toEqual([]);
      expect(peer.candleReads.length).toBe(reads);
      const update = served(candleAt(base + 16 * minute, [1_400_000]), 'mcap');
      stale(served(sixSingleTrades[0]));
      send(update);
      expect(old).not.toHaveBeenCalled();
      const current = vi.fn();
      feed.subscribeBars(cap, '1', current, 'cap');
      feed.unsubscribeBars('price');
      stale(served(sixSingleTrades[1]));
      expect(current).toHaveBeenCalledWith(update);
      feed.selectMode('price');
      feed.subscribeBars(cap, '1', current, 'late-cap');
      expectJoined(await read(), sixSingleTrades);
      expect(peer.candleReads.length).toBe(reads);
      expect(current).toHaveBeenCalledTimes(1);
    } finally {
      feed.dispose();
    }
  });
});
