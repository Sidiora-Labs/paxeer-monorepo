// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Duplex } from 'node:stream';
import { createRequire } from 'node:module';
import { URL as NodeURL } from 'node:url';
import { setTimeout as networkTick } from 'node:timers/promises';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, test, vi } from 'vitest';
import { SdkClient, browserStreamTransportV2, decodeV2Contract, type ReconnectStatus, type V2TopicSnapshot } from '@kindle/sdk';
import { MarketSession } from '@/page-modules/token/market-session';
import { MarketTradeFeed } from '@/page-modules/token/market-trade-feed';
import { FreshnessNotice } from '@/widgets/coin/freshness-notice';
import { createReplayUdfDatafeed, registerChartReplayTransport, type ChartFreshness } from '@/widgets/trading/udf-datafeed';
import { CanonicalDataStream, subscribeMarketTopics } from './data-stream';

interface ServerSocket {
  send(data: string): void;
  on(event: 'message', listener: (data: unknown) => void): void;
  terminate(): void;
}
interface SocketServer {
  clients: Set<ServerSocket>;
  handleUpgrade(request: IncomingMessage, socket: Duplex, head: Buffer, done: (socket: ServerSocket) => void): void;
  close(): void;
}
const { WebSocketServer } = createRequire(import.meta.url)('ws') as {
  WebSocketServer: new (options: { noServer: true }) => SocketServer;
};
const wire = JSON.parse(readFileSync(new NodeURL('../test-fixtures/market-production/core-api-wire.json', import.meta.url), 'utf8'));
const snapshotResponse = decodeV2Contract('TopicSnapshotReadResponse', wire.snapshot.body);
const candleResponse = decodeV2Contract('CandlesResponse', wire.candles.body);
const chartsWire = JSON.parse(readFileSync(new NodeURL('../test-fixtures/market-production/charts-wire.json', import.meta.url), 'utf8'));
const notFound = decodeV2Contract('Error', JSON.parse(chartsWire.unknownSymbol.bodyBytes));
const candle = candleResponse.data.items[0];
const pool = candle.poolAddress;
const candleTopic = `market.candles.${pool}.5m`;
const topics = snapshotResponse.data.snapshot.topics.map(entry => entry.topic);
const clients = ['market', 'canonical', 'chart'] as const;
type ClientKind = typeof clients[number];

function visibility(state: DocumentVisibilityState) {
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: state });
  document.dispatchEvent(new Event('visibilitychange'));
}

async function eventually(predicate: () => boolean, describe = () => 'Stream state') {
  for (let turn = 0; !predicate(); turn++) {
    if (turn === 400) throw new Error(`${describe()} did not settle`);
    await networkTick(5);
  }
  await networkTick(20);
}

async function snapshotOrigin() {
  const requests: number[] = [];
  const subscriptions: string[][] = [];
  let refuse = false;
  let latest = candle;
  let ready = false;
  let failure = { status: 404, code: 'TOPIC_NOT_STARTED', retryAfterMs: 8000 };
  const json = (response: ServerResponse, status: number, body: unknown) => {
    response.writeHead(status, { 'Content-Type': 'application/json', 'X-Schema-Version': '2', 'Cache-Control': 'no-store' });
    response.end(JSON.stringify(body));
  };
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://localhost');
    if (url.pathname === '/v2/snapshots') {
      requests.push(Date.now());
      if (!ready) {
        json(response, failure.status, decodeV2Contract('Error', {
          code: failure.code, message: failure.code, requestId: snapshotResponse.requestId,
          retryable: failure.status === 404, retryAfterMs: failure.retryAfterMs, fieldErrors: [], details: null,
        }));
        return;
      }
      const requested = (url.searchParams.get('topics') ?? '').split(',');
      const snapshot = snapshotResponse.data.snapshot;
      const entries = requested[0]?.startsWith('market.candles.')
        ? [{ topic: requested[0], payload: { ...latest, interval: requested[0].split('.').at(-1) }, sequence: '1', revision: latest.revision, watermark: candleResponse.watermark }]
        : snapshot.topics.filter(entry => requested.includes(entry.topic));
      json(response, 200, { ...snapshotResponse, data: { snapshot: { ...snapshot, topics: entries } } });
      return;
    }
    if (url.pathname === `/v2/pools/${pool}/candles`) {
      const from = Date.parse(url.searchParams.get('from') ?? '');
      const to = Date.parse(url.searchParams.get('to') ?? '');
      const items = ready && from <= Date.parse(candle.start) && Date.parse(candle.start) < to ? [latest] : [];
      json(response, 200, { ...candleResponse, data: { ...candleResponse.data, items } });
      return;
    }
    if (url.pathname === `/v2/pools/${pool}/trades`) { json(response, 200, wire.tradesFirstPage.body); return; }
    json(response, 404, notFound);
  });
  const sockets = new WebSocketServer({ noServer: true });
  const connections = new Set<ServerSocket>();
  server.on('upgrade', (request, socket, head) => sockets.handleUpgrade(request, socket, head, connection => {
    connections.add(connection);
    connection.on('message', raw => {
      const subscribe = decodeV2Contract('Subscribe', JSON.parse(String(raw)));
      subscriptions.push(subscribe.topics);
      if (refuse) {
        refuse = false;
        connection.send(JSON.stringify({ ...wire.replayFrames[0], subscriptionId: subscribe.subscriptionId,
          op: 'resnapshot_required', code: 'RESUME_INVALID' }));
        return;
      }
      for (const control of wire.replayFrames) connection.send(JSON.stringify({ ...control, subscriptionId: subscribe.subscriptionId }));
    });
  }));
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const streamOrigin = origin.replace(/^http/, 'ws');
  const client = new SdkClient({ apiOrigin: origin, identityOrigin: origin, mediaOrigin: origin, streamOrigin, approvedStreamOrigins: [streamOrigin], production: false });
  return {
    origin, client, requests, subscriptions,
    emitCandle: (payload: typeof candle, sequence = 2) => {
      const event = { topic: candleTopic, eventId: `candle-${sequence}`, payload, sequence: String(sequence), revision: payload.revision,
        occurredAt: new Date().toISOString(), coalesced: false, sourceSequenceFirst: null, sourceSequenceLast: null, watermark: null };
      for (const connection of connections) connection.send(JSON.stringify(event));
    },
    advance: () => {
      latest = { ...candle, revision: '3', close: { ...candle.close, numerator: String(BigInt(candle.close.numerator) + 1n) } };
    },
    disconnect: (rejectResume = false) => {
      refuse = rejectResume;
      for (const socket of sockets.clients) socket.terminate();
    },
    publish: () => { ready = true; },
    answer: (value: typeof failure) => { failure = value; },
    close: async () => {
      for (const socket of sockets.clients) socket.terminate();
      sockets.close();
      server.closeAllConnections();
      await new Promise<void>(resolve => server.close(() => resolve()));
    },
  };
}

function streamClient(kind: ClientKind, fixture: Awaited<ReturnType<typeof snapshotOrigin>>) {
  if (kind === 'market') {
    const session = new MarketSession(fixture.client, pool);
    void session.start();
    return {
      waiting: () => {
        expect(session.getSnapshot()).toMatchObject({ rows: [], stream: 'loading', error: null, watermark: null });
      },
      answered: () => session.getSnapshot().stream === 'live',
      failed: () => session.getSnapshot().stream === 'stale' && session.getSnapshot().error !== null,
      retry: () => { void session.start(); },
      close: () => session.close(),
      snapshot: () => session.getSnapshot(),
    };
  }
  if (kind === 'canonical') {
    const stream = new CanonicalDataStream(fixture.client, { applicationOrigin: window.location.origin, snapshotPath: '/v2/snapshots' }, false, '');
    const snapshots: V2TopicSnapshot[] = [];
    const statuses: ReconnectStatus[] = [];
    stream.subscribe({ topics, installSnapshot: value => { snapshots.push(value); }, onEvent: () => {}, onStatus: value => statuses.push(value) });
    return {
      waiting: () => {
        expect(snapshots).toEqual([]);
        expect(stream.status).toEqual({ state: 'loading', circuitOpen: false, authenticationRequired: false });
        expect(statuses.some(status => status.state === 'stale' || status.state === 'resync-required')).toBe(false);
      },
      answered: () => snapshots.length === 1 && stream.status.state === 'live',
      failed: () => stream.status.state === 'stale' && stream.status.reason !== undefined,
      retry: () => { void stream.retry(); },
      close: () => stream.dispose(),
    };
  }
  const authorization = new AbortController();
  const release = registerChartReplayTransport({
    transport: browserStreamTransportV2(fixture.client, { applicationOrigin: window.location.origin, snapshotPath: '/v2/snapshots' }, false), signal: authorization.signal,
  });
  const states: ChartFreshness[] = [];
  const feed = createReplayUdfDatafeed(pool, 'price', value => states.push(value), undefined, { apiOrigin: fixture.origin, valuationOrigin: fixture.origin });
  const ticks: unknown[] = [];
  feed.subscribeBars({}, '1', value => ticks.push(value), 'chart');
  return {
    waiting: () => {
      expect(ticks).toEqual([]);
      expect(states.at(-1)).toMatchObject({ connectionStatus: 'snapshotting', lagReason: null });
      expect(states.every(state => state.lagReason === null)).toBe(true);
      expect(feed.resourceCounts()).toMatchObject({ sockets: 0, timers: 0 });
    },
    answered: () => feed.replayStatus()[0]?.replayComplete === true && ticks.length > 0,
    failed: () => states.some(state => state.connectionStatus === 'resync_required' && state.lagReason !== null),
    retry: () => feed.retry(),
    close: () => { feed.dispose(); authorization.abort(); release(); },
  };
}

afterEach(() => {
  visibility('visible');
  vi.useRealTimers();
});

async function topicNotStartedWaitsForHintThenStartsEachStream() {
  for (const kind of clients) {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    vi.setSystemTime(Date.parse(candle.start) + 90_000);
    visibility('visible');
    const fixture = await snapshotOrigin();
    const consumer = streamClient(kind, fixture);
    try {
      await eventually(() => fixture.requests.length === 1, () => `${kind}: snapshot requests=${fixture.requests.length}`);
      consumer.waiting();
      await vi.advanceTimersByTimeAsync(7999);
      await networkTick(20);
      expect(fixture.requests).toHaveLength(1);
      consumer.retry();
      await networkTick(20);
      expect(fixture.requests).toHaveLength(1);
      consumer.waiting();
      fixture.publish();
      await vi.advanceTimersByTimeAsync(1);
      await eventually(consumer.answered, () => `${kind}: snapshot requests=${fixture.requests.length}, stream awaiting live state`);
      expect(fixture.requests).toHaveLength(2);
      expect(fixture.requests[1] - fixture.requests[0]).toBe(8000);
    } finally { consumer.close(); await fixture.close(); vi.useRealTimers(); }
  }
}
test(topicNotStartedWaitsForHintThenStartsEachStream, topicNotStartedWaitsForHintThenStartsEachStream);

async function topicNotStartedRepeatsWithFiveSecondMinimum() {
  for (const kind of clients) {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    const fixture = await snapshotOrigin();
    fixture.answer({ status: 404, code: 'TOPIC_NOT_STARTED', retryAfterMs: 1000 });
    const consumer = streamClient(kind, fixture);
    try {
      await eventually(() => fixture.requests.length === 1, () => `${kind}: snapshot requests=${fixture.requests.length}`);
      for (let repeat = 1; repeat <= 2; repeat++) {
        consumer.waiting();
        await vi.advanceTimersByTimeAsync(4999);
        await networkTick(20);
        expect(fixture.requests).toHaveLength(repeat);
        await vi.advanceTimersByTimeAsync(1);
        await eventually(() => fixture.requests.length === repeat + 1, () => `${kind}: snapshot requests=${fixture.requests.length}`);
        consumer.waiting();
        expect(fixture.requests[repeat] - fixture.requests[repeat - 1]).toBe(5000);
      }
    } finally { consumer.close(); await fixture.close(); vi.useRealTimers(); }
  }
}
test(topicNotStartedRepeatsWithFiveSecondMinimum, topicNotStartedRepeatsWithFiveSecondMinimum);

async function topicNotStartedStopsRepeatsWhileHiddenAndAfterClose() {
  for (const kind of clients) {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    const fixture = await snapshotOrigin();
    const consumer = streamClient(kind, fixture);
    try {
      await eventually(() => fixture.requests.length === 1, () => `${kind}: snapshot requests=${fixture.requests.length}`);
      consumer.waiting();
      visibility('hidden');
      await vi.advanceTimersByTimeAsync(1000);
      visibility('visible');
      await networkTick(20);
      expect(fixture.requests).toHaveLength(1);
      visibility('hidden');
      await vi.advanceTimersByTimeAsync(30_000);
      await networkTick(20);
      expect(fixture.requests).toHaveLength(1);
      visibility('visible');
      await eventually(() => fixture.requests.length === 2, () => `${kind}: snapshot requests=${fixture.requests.length}`);
      consumer.close();
      await vi.advanceTimersByTimeAsync(30_000);
      visibility('hidden');
      visibility('visible');
      await networkTick(20);
      expect(fixture.requests).toHaveLength(2);
    } finally { consumer.close(); await fixture.close(); vi.useRealTimers(); }
  }
}
test(topicNotStartedStopsRepeatsWhileHiddenAndAfterClose, topicNotStartedStopsRepeatsWhileHiddenAndAfterClose);

async function otherSnapshotFailuresKeepEachStreamsErrorState() {
  for (const kind of clients) {
    for (const failure of [
      { status: 404, code: 'NOT_FOUND', retryAfterMs: 5000 },
      { status: 503, code: 'DEPENDENCY_UNAVAILABLE', retryAfterMs: 5000 },
      { status: 401, code: 'AUTH_REQUIRED', retryAfterMs: 5000 },
      { status: 503, code: 'TOPIC_NOT_STARTED', retryAfterMs: 5000 },
      { status: 200, code: 'INVALID_SNAPSHOT', retryAfterMs: 5000 },
    ]) {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      const fixture = await snapshotOrigin();
      fixture.answer(failure);
      const consumer = streamClient(kind, fixture);
      try {
        await eventually(consumer.failed);
        if (kind === 'canonical' && failure.status === 404) {
          await vi.advanceTimersByTimeAsync(1000);
          await networkTick(20);
          expect(consumer.failed()).toBe(true);
        }
        expect(fixture.requests).toHaveLength(1);
      }
      finally { consumer.close(); await fixture.close(); vi.useRealTimers(); }
    }
  }
}
test(otherSnapshotFailuresKeepEachStreamsErrorState, otherSnapshotFailuresKeepEachStreamsErrorState);

async function topicNotStartedShowsEmptyTradesAndWaitingUpdates() {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const fixture = await snapshotOrigin();
  const session = new MarketSession(fixture.client, pool);
  const detail = decodeV2Contract('PoolDetailResponse', wire.v2Reads.responses.poolDetailReal.body);
  session.setPoolDetail(decodeV2Contract('PoolStats', {
    ...detail.data.stats, buys24h: '0', sells24h: '0', txCount24h: '0',
    uniqueTraders24h: '0', volume24hRaw: '0', realUsdlBalanceRaw: '0',
  }), detail.generatedAt);
  void session.start();
  const container = document.createElement('div');
  const root = createRoot(container);
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  try {
    await eventually(() => session.getSnapshot().noTradesYet, () => `market view: snapshot requests=${fixture.requests.length}`);
    expect(fixture.requests).toHaveLength(1);
    const state = session.getSnapshot();
    const trade = decodeV2Contract('Trade', wire.trades.body.data.items[0]);
    await act(async () => root.render(<>
      <MarketTradeFeed pool={{ chainId: '125', poolAddress: pool, tokenAddress: trade.emittingContract }} token={{ address: trade.emittingContract, decimals: 6, decimalsQuality: 'verified' }} rows={state.rows} watermark={state.watermark} contiguous={false} />
      <FreshnessNotice freshness={session.status(Date.now())} stream={state.stream} error={state.error} noTradesYet={state.noTradesYet} onReconnect={() => { void session.start(); }} />
    </>));
    expect(container.textContent).toContain('No trades yet');
    expect(container.textContent).toContain('Waiting for trades');
    expect(container.textContent).not.toMatch(/TOPIC_NOT_STARTED|Updates off|Live updates are off/);
    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(container.querySelector('[data-freshness-chip="waiting"]')).not.toBeNull();
  } finally { await act(async () => root.unmount()); session.close(); await fixture.close(); }
}
test(topicNotStartedShowsEmptyTradesAndWaitingUpdates, topicNotStartedShowsEmptyTradesAndWaitingUpdates);

test('canonical stream stays live when a trade opens a new candle', async () => {
  const fixture = await snapshotOrigin();
  fixture.publish();
  const stream = new CanonicalDataStream(fixture.client, { applicationOrigin: window.location.origin, snapshotPath: '/v2/snapshots' }, false, '');
  const events: string[] = [];
  const statuses: ReconnectStatus[] = [];
  const release = stream.subscribe({ topics: [candleTopic], installSnapshot: () => {}, onEvent: event => events.push(decodeV2Contract('Candle', event.payload).start), onStatus: status => statuses.push(status) });
  try {
    await eventually(() => stream.status.state === 'live');
    const next = { ...candle, start: new Date(Date.parse(candle.start) + 5 * 60_000).toISOString(), revision: '1' };
    fixture.emitCandle(next);
    await eventually(() => events.length === 1);
    expect(events).toEqual([next.start]);
    expect(stream.status.state).toBe('live');
    expect(statuses.some(status => status.state === 'stale' || status.state === 'resync-required')).toBe(false);
  } finally {
    release();
    stream.dispose();
    await fixture.close();
  }
});

test.each(['resume accepted', 'resume refused', 'socket reopened', 'hidden for one minute', 'interval changed offline'])(
  'mounted chart keeps its candle on %s', async scenario => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.parse(candle.start) + 30_000);
    const fixture = await snapshotOrigin();
    fixture.publish();
    const states: string[] = [];
    const ticks: number[] = [];
    const feed = createReplayUdfDatafeed(pool, 'price', state => states.push(state.connectionStatus),
      undefined, { apiOrigin: fixture.origin, valuationOrigin: fixture.origin }, undefined, undefined, undefined, {
        getSnapshot: () => ({ firstStateReady: true, noTradesYet: false }),
        subscribe: () => () => {},
        subscribeCandles: options => subscribeMarketTopics(fixture.client, options),
      });
    const subscribe = (interval: string) => feed.subscribeBars({}, interval, bar => ticks.push(bar.close), 'accessible-chart');
    try {
      subscribe('1');
      await eventually(() => states.at(-1) === 'live' && ticks.length === 1);
      const minute = 'market.candles.' + pool.toLowerCase() + '.1m';
      expect(fixture.subscriptions).toEqual([[minute]]);
      fixture.advance();
      states.length = 0;
      const change = scenario === 'interval changed offline';
      if (change || scenario === 'hidden for one minute') {
        Object.defineProperty(document, 'hidden', { configurable: true, value: true });
        visibility('hidden');
        if (change) subscribe('5');
        vi.setSystemTime(Date.now() + 60_000);
        expect(fixture.subscriptions).toHaveLength(1);
        Object.defineProperty(document, 'hidden', { configurable: true, value: false });
        visibility('visible');
      } else {
        if (scenario === 'socket reopened') {
          feed.subscribeBars({}, '1', () => {}, 'widget');
          feed.unsubscribeBars('widget');
        }
        fixture.disconnect(scenario === 'resume refused');
      }
      await eventually(() => fixture.subscriptions.length >= 2 && states.at(-1) === 'live' && ticks.length > 1,
        () => JSON.stringify({ states, ticks, subscriptions: fixture.subscriptions }));
      expect(fixture.subscriptions.slice(1)).toEqual(scenario === 'resume refused'
        ? [[minute], [minute]] : [[change ? minute.replace('.1m', '.5m') : minute]]);
      expect(fixture.requests).toHaveLength(change || scenario === 'hidden for one minute' || scenario === 'resume refused' ? 2 : 1);
      expect(ticks.at(-1)).not.toBe(ticks[0]);
    } finally {
      feed.dispose();
      Reflect.deleteProperty(document, 'hidden');
      await fixture.close();
    }
  }
);
