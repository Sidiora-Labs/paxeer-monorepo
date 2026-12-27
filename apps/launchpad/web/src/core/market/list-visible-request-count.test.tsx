// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, expect, it, vi } from 'vitest';
import wire from '@/core/test-fixtures/market-production/core-api-wire.json';
import { useExploreRows } from '@/widgets/explore/use-explore-rows';
import { useMarketTopics } from '@/core/realtime/use-data-stream';

const fixtureStats = wire.stats.body.data.stats;
const fixtureRanking = wire.v2Reads.responses.rankingsTrending.body.data.snapshot;

const stream = vi.hoisted(() => {
  const subscribers = new Map<(value: unknown) => void, string[]>();
  const sequences = new Map<string, number>();
  const state = {
    client: { config: { apiOrigin: 'http://fixture.invalid' } },
    pools: [] as string[],
    rankings: null as unknown,
    calls: [] as string[],
    outgoing: [] as string[],
    incoming: [] as string[],
    subscriptions: [] as string[][],
    heartbeats: 0,
    heartbeatTimer: undefined as ReturnType<typeof setInterval> | undefined,
    call: vi.fn(),
  };
  const snapshot = (topics: string[]) => ({
    generatedAt: '2026-10-13T09:45:51.205Z',
    resumeCursor: 'fixture-cursor',
    snapshotId: '4e719a6d-cc81-4e08-b9b4-cdaf822c92f3',
    topics: topics.map(topic => {
      const ranking = topic.startsWith('market.rankings.');
      const category = topic.split('.').at(-1);
      const payload = ranking
        ? { ...fixtureRanking, category, items: state.pools.map((poolAddress, rank) => ({ ...fixtureRanking.items[rank % fixtureRanking.items.length], category, poolAddress, rank: rank + 1 })) }
        : { ...fixtureStats, poolAddress: topic.slice(topic.lastIndexOf('.') + 1) };
      return { topic, payload, sequence: '1', revision: '1', watermark: ranking ? fixtureRanking.watermark : fixtureStats.watermark };
    }),
  });
  return {
    ...state,
    snapshot,
    emit(topic: string, payload: Record<string, unknown>) {
      const sequence = (sequences.get(topic) ?? 1) + 1;
      sequences.set(topic, sequence);
      const frame = { topic, payload, sequence: String(sequence), revision: String(sequence), eventId: `fixture-${sequence}`, occurredAt: '2026-10-13T09:45:52.205Z', coalesced: false, sourceSequenceFirst: null, sourceSequenceLast: null, watermark: payload.watermark };
      for (const [receive, topics] of subscribers) if (topics.includes(topic)) receive(frame);
    },
    transport() {
      return {
        snapshot: async (topics: string[]) => snapshot(topics),
        connect: async (input: { receive(value: unknown): void }) => {
          return {
          send(frame: { op: string; subscriptionId: string; topics: string[] }) {
            if (!state.heartbeatTimer) state.heartbeatTimer = setInterval(() => { state.heartbeats += 1; input.receive({ op: 'heartbeat' }); }, 1_000);
            state.outgoing.push(frame.op);
            subscribers.set(input.receive, frame.topics);
            state.subscriptions.push(frame.topics);
            input.receive({ op: 'subscribed', subscriptionId: frame.subscriptionId, topics: frame.topics.map(topic => ({ topic, accepted: true, code: '' })), code: null, cursor: null, snapshotUrl: null, watermark: null });
            state.incoming.push('subscribed');
            input.receive({ op: 'checkpoint', subscriptionId: frame.subscriptionId, phase: 'replay_complete', cursor: 'fixture-cursor', code: 'REPLAY_COMPLETE', snapshotUrl: null, watermark: null });
            state.incoming.push('checkpoint');
          },
          close() { subscribers.delete(input.receive); },
          };
        },
      };
    },
    reset() {
      subscribers.clear();
      sequences.clear();
      state.pools.length = 0;
      state.rankings = null;
      state.calls.length = 0;
      state.outgoing.length = 0;
      state.incoming.length = 0;
      state.subscriptions.length = 0;
      state.heartbeats = 0;
      if (state.heartbeatTimer) clearInterval(state.heartbeatTimer);
      state.heartbeatTimer = undefined;
      state.call.mockReset();
    },
    subscriberCount() { return subscribers.size; },
  };
});

vi.mock('@kindle/sdk', async importOriginal => ({
  ...(await importOriginal<typeof import('@kindle/sdk')>()),
  browserStreamTransportV2: () => stream.transport(),
}));
vi.mock('./client', () => ({ useMarketClient: () => stream.client }));
vi.mock('./operations', () => ({ useOperations: () => ({ call: stream.call }) }));
vi.mock('./pool-listings', () => ({ usePoolListings: () => ({}) }));
vi.mock('@/hooks/market/use-token-metadata', () => ({ useTokenMetadataBatch: () => ({}) }));

function rowsView() {
  const result = { current: [] as Array<{ poolAddress: string; volume24h: number | null }> };
  function Rows() {
    useMarketTopics([], { onEvent: () => {} });
    const state = useExploreRows('new');
    result.current = state.rows;
    return <div ref={state.visiblePoolRootRef}>{result.current.map(row => <span key={row.poolAddress} data-pool={row.poolAddress} />)}</div>;
  }
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const element = document.createElement('div');
  const root = createRoot(element);
  act(() => root.render(<QueryClientProvider client={client}><Rows /></QueryClientProvider>));
  return { element, result, close() { act(() => root.unmount()); client.clear(); } };
}

async function eventually(check: () => boolean, details = '') {
  const deadline = Date.now() + 3000;
  while (!check()) {
    if (Date.now() > deadline) throw new Error(`condition did not settle ${details}`);
    await vi.advanceTimersByTimeAsync(5);
  }
}

function rankings(pools: string[]) {
  return { data: { snapshot: { ...fixtureRanking, category: 'new', items: pools.map((poolAddress, rank) => ({ ...fixtureRanking.items[rank % fixtureRanking.items.length], category: 'new', poolAddress, rank: rank + 1 })), totalEligible: String(pools.length) } } };
}

function statsBatch(pools: string[], volume = 147278912, txns = 2) {
  return { data: { items: pools.map(poolAddress => ({ ...fixtureStats, poolAddress, volume24hRaw: String(volume), txCount24h: String(txns), buys24h: String(txns), sells24h: '0', watermark: { ...fixtureStats.watermark, projectionRevision: String(volume) } })) } };
}

function count(values: string[], prefix: string) { return values.filter(value => value === prefix || value.startsWith(`${prefix}:`)).length; }

afterEach(() => { stream.reset(); vi.unstubAllGlobals(); vi.useRealTimers(); });

it('counts New-list reads and subscription messages across visibility and scrolling phases', async () => {
  const pools = Array.from({ length: 50 }, (_, index) => `0x${String(index + 1).padStart(40, '0')}`);
  stream.pools.push(...pools);
  stream.rankings = rankings(pools);
  stream.call.mockImplementation(async (operation: string) => {
    stream.calls.push(operation);
    if (operation === 'IF_RANKINGS') return stream.rankings;
    if (operation === 'IF_STATS_BATCH') return statsBatch(pools);
    throw new Error(`unexpected ${operation}`);
  });
  class FakeIntersectionObserver {
    static instances: FakeIntersectionObserver[] = [];
    readonly callback: IntersectionObserverCallback;
    constructor(callback: IntersectionObserverCallback) { this.callback = callback; FakeIntersectionObserver.instances.push(this); }
    observe() {}
    disconnect() {}
    trigger(entries: Array<[Element, boolean]>) { this.callback(entries.map(([target, isIntersecting]) => ({ target, isIntersecting } as IntersectionObserverEntry)), this as unknown as IntersectionObserver); }
  }
  vi.stubGlobal('IntersectionObserver', FakeIntersectionObserver);
  vi.stubGlobal('WebSocket', class FakeWebSocket {});
  Object.defineProperty(document, 'hidden', { configurable: true, value: false });
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const view = rowsView();
  const testHeartbeatTimer = setInterval(() => { stream.heartbeats += 1; }, 1_000);
  const table: Array<{ line: string; calls: Record<string, number>; messages: Record<string, number> }> = [];
  const baseCalls = [
    { IF_RANKINGS: 1, IF_STATS_BATCH: 1 },
    { IF_RANKINGS: 0, IF_STATS_BATCH: 0 },
    { IF_RANKINGS: 1, IF_STATS_BATCH: 0 },
    { IF_RANKINGS: 0, IF_STATS_BATCH: 0 },
    { IF_RANKINGS: 0, IF_STATS_BATCH: 0 },
    { IF_RANKINGS: 1, IF_STATS_BATCH: 0 },
    { IF_RANKINGS: 0, IF_STATS_BATCH: 0 },
  ]; // Measured three times on BASE 9d3fe3e4604a436bd88e548e82bdb627cd4eab5f.
  let observer: FakeIntersectionObserver | undefined;
  let rows: HTMLElement[] = [];
  let previous = { rankings: 0, stats: 0, subscribe: 0, subscribed: 0, checkpoint: 0, subscriptions: 0 };
  const mark = (line: string) => {
    const calls = { IF_RANKINGS: count(stream.calls, 'IF_RANKINGS'), IF_STATS_BATCH: count(stream.calls, 'IF_STATS_BATCH') };
    const subscribe = count(stream.outgoing, 'subscribe');
    const subscribed = count(stream.incoming, 'subscribed');
    const checkpoint = count(stream.incoming, 'checkpoint');
    const topics = Math.max(0, ...stream.subscriptions.slice(previous.subscriptions).map(subscription => subscription.length));
    table.push({ line, calls: { IF_RANKINGS: calls.IF_RANKINGS - previous.rankings, IF_STATS_BATCH: calls.IF_STATS_BATCH - previous.stats }, messages: { subscribe: subscribe - previous.subscribe, subscribed: subscribed - previous.subscribed, checkpoint: checkpoint - previous.checkpoint, topics } });
    previous = { rankings: calls.IF_RANKINGS, stats: calls.IF_STATS_BATCH, subscribe, subscribed, checkpoint, subscriptions: stream.subscriptions.length };
  };
  try {
    await eventually(() => view.result.current.length === pools.length && view.result.current.some(row => row.volume24h !== null) && stream.subscriptions.length > 0, JSON.stringify({ calls: stream.calls, subscriptions: stream.subscriptions }));
    observer = FakeIntersectionObserver.instances[0];
    rows = [...view.element.querySelectorAll<HTMLElement>('[data-pool]')];
    if (observer) {
      observer.trigger(rows.slice(0, 12).map(row => [row, true]));
      await new Promise(resolve => setTimeout(resolve, 1_050));
      await eventually(() => stream.subscriptions.some(topics => topics.filter(topic => topic.startsWith('market.stats.')).length === 12));
    }
    mark('1 first load');

    const heartbeatsBeforeIdle = stream.heartbeats;
    await vi.advanceTimersByTimeAsync(60_000);
    if (stream.heartbeats - heartbeatsBeforeIdle < 59) {
      throw new Error(`heartbeat count ${stream.heartbeats - heartbeatsBeforeIdle}, transport did not attach`);
    }
    expect(stream.heartbeats - heartbeatsBeforeIdle).toBeGreaterThanOrEqual(59);
    mark('2 60s idle');

    for (let index = 0; index < 10; index++) {
      stream.emit('market.rankings.new', { ...fixtureRanking, category: 'new', snapshotId: `4e719a6d-cc81-4e08-b9b4-cdaf822c92f${index}`, items: pools.map((poolAddress, rank) => ({ ...fixtureRanking.items[rank % fixtureRanking.items.length], category: 'new', poolAddress, rank: rank + 1 })), watermark: { ...fixtureRanking.watermark, height: String(index + 2), projectionRevision: String(index + 2) } });
      await vi.advanceTimersByTimeAsync(200);
    }
    for (let index = 0; index < 10; index++) {
      const order = index % 2 === 0 ? pools : [...pools].reverse();
      stream.emit('market.rankings.new', { ...fixtureRanking, category: 'new', snapshotId: `changing-${index}`, items: order.map((poolAddress, rank) => ({ ...fixtureRanking.items[rank % fixtureRanking.items.length], category: 'new', poolAddress, rank: rank + 1 })), watermark: { ...fixtureRanking.watermark, height: String(index + 20), projectionRevision: String(index + 20) } });
      await vi.advanceTimersByTimeAsync(200);
    }
    await vi.advanceTimersByTimeAsync(5_000);
    mark('3 ten ranking frames/2s');

    const before = Date.now();
    stream.emit(`market.stats.${pools[0]}`, { ...fixtureStats, poolAddress: pools[0], volume24hRaw: '199000000', txCount24h: '6', buys24h: '6', sells24h: '0', watermark: { ...fixtureStats.watermark, height: String(BigInt(fixtureStats.watermark.height) + 1n), projectionRevision: '199000000' } });
    if (observer) await eventually(() => view.result.current[0]?.volume24h === 199, JSON.stringify({ row: view.result.current[0], subscriptions: stream.subscriptions, subscribers: stream.subscriberCount() }));
    const visibleLatencyMs = observer ? Date.now() - before : -1;
    mark(`4 visible trade (${visibleLatencyMs}ms)`);

    stream.emit(`market.stats.${pools[20]}`, { ...fixtureStats, poolAddress: pools[20], volume24hRaw: '300000000', watermark: { ...fixtureStats.watermark, projectionRevision: '300000000' } });
    await vi.advanceTimersByTimeAsync(5_000);
    expect(view.result.current[20]?.volume24h).not.toBe(300);
    mark('5 out-of-view trade');

    Object.defineProperty(document, 'hidden', { configurable: true, value: true });
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(30_000);
    Object.defineProperty(document, 'hidden', { configurable: true, value: false });
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(5_000);
    mark('6 hidden 30s then shown');

    if (observer) {
      const next = rows.slice(12, 24);
      observer.trigger([
        ...rows.slice(0, 12).map<[Element, boolean]>(row => [row, false]),
        ...next.map<[Element, boolean]>(row => [row, true]),
      ]);
      await vi.advanceTimersByTimeAsync(1_050);
      await eventually(() => stream.subscriptions.some(topics => topics.filter(topic => topic.startsWith('market.stats.')).some(topic => topic.endsWith(pools[12]))));
    }
    await vi.advanceTimersByTimeAsync(5_000);
    mark('7 scroll next 12');
    console.log(`LIST_VISIBLE_TABLE ${JSON.stringify(table)}`);
    expect(table).toHaveLength(7);
    table.forEach((row, index) => {
      expect(row.calls.IF_RANKINGS).toBeLessThanOrEqual(baseCalls[index].IF_RANKINGS);
      expect(row.calls.IF_STATS_BATCH).toBeLessThanOrEqual(baseCalls[index].IF_STATS_BATCH);
    });
    expect(table[0].messages.subscribe).toBeLessThanOrEqual(3 + 1);
    expect(table[2].messages.subscribe).toBeLessThanOrEqual(2 + 1);
    expect(table[6].messages.subscribe).toBeLessThanOrEqual(1 + 1);
    if (observer) expect(visibleLatencyMs).toBeLessThan(1000);
    console.log(`LIST_VISIBLE_HEARTBEATS ${stream.heartbeats}`);
  } finally { clearInterval(testHeartbeatTimer); view.close(); }
}, 120_000);
