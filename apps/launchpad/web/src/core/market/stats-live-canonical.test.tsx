// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, expect, it, vi } from 'vitest';
import wire from '@/core/test-fixtures/market-production/core-api-wire.json';
import { useExploreRows } from '@/widgets/explore/use-explore-rows';
import { useMarketTopics } from '@/core/realtime/use-data-stream';
import { queryKeys } from '@/core/query-keys';

const fixtureStats = wire.stats.body.data.stats;
const fixtureRanking = wire.v2Reads.responses.rankingsTrending.body.data.snapshot;

const stream = vi.hoisted(() => {
  const subscribers = new Map<(value: unknown) => void, string[]>();
  const sequences = new Map<string, number>();
  const state = {
    client: { config: { apiOrigin: 'http://fixture.invalid' } },
    pools: [] as string[],
    rankings: null as unknown,
    calls: 0,
    releaseStats: false,
    subscriptions: [] as string[][],
    handoff: null as { topic: string; payload: Record<string, unknown> } | null,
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
      return {
        topic,
        payload,
        sequence: '1',
        revision: '1',
        watermark: ranking ? fixtureRanking.watermark : fixtureStats.watermark,
      };
    }),
  });
  return {
    ...state,
    snapshot,
    emit(topic: string, payload: Record<string, unknown>) {
      const sequence = (sequences.get(topic) ?? 1) + 1;
      sequences.set(topic, sequence);
      const frame = {
        topic,
        payload,
        sequence: String(sequence),
        revision: String(sequence),
        eventId: `fixture-${topic}-${sequence}`,
        occurredAt: '2026-10-13T09:45:52.205Z',
        coalesced: false,
        sourceSequenceFirst: null,
        sourceSequenceLast: null,
        watermark: payload.watermark,
      };
      for (const [receive, topics] of subscribers) if (topics.includes(topic)) receive(frame);
    },
    setHandoff(topic: string, payload: Record<string, unknown>) { state.handoff = { topic, payload }; },
    transport() {
      return {
        snapshot: async (topics: string[]) => snapshot(topics),
        connect: async (input: { receive(value: unknown): void }) => ({
          send(frame: { subscriptionId: string; topics: string[] }) {
            subscribers.set(input.receive, frame.topics);
            state.subscriptions.push(frame.topics);
            input.receive({ op: 'subscribed', subscriptionId: frame.subscriptionId, topics: frame.topics.map(topic => ({ topic, accepted: true, code: '' })), code: null, cursor: null, snapshotUrl: null, watermark: null });
            if (state.handoff && frame.topics.includes(state.handoff.topic)) {
              const sequence = (sequences.get(state.handoff.topic) ?? 1) + 1;
              sequences.set(state.handoff.topic, sequence);
              input.receive({ topic: state.handoff.topic, payload: state.handoff.payload, sequence: String(sequence), revision: String(sequence), eventId: `handoff-${sequence}`, occurredAt: '2026-10-13T09:45:52.205Z', coalesced: false, sourceSequenceFirst: null, sourceSequenceLast: null, watermark: state.handoff.payload.watermark });
              state.handoff = null;
            }
            input.receive({ op: 'checkpoint', subscriptionId: frame.subscriptionId, phase: 'replay_complete', cursor: 'fixture-cursor', code: 'REPLAY_COMPLETE', snapshotUrl: null, watermark: null });
          },
          close() { subscribers.delete(input.receive); },
        }),
      };
    },
    reset() {
      subscribers.clear();
      sequences.clear();
      state.pools.length = 0;
      state.calls = 0;
      state.subscriptions.length = 0;
      state.handoff = null;
      state.releaseStats = false;
      this.releaseStats = false;
      state.call.mockReset();
    },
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

function rowsView(heldTopics: string[] = []) {
  const result = { current: [] as Array<{ poolAddress: string; volume24h: number | null; txns: number | null }> };
  function Rows() {
    useMarketTopics(heldTopics, { onEvent: () => {} });
    const state = useExploreRows('new');
    result.current = state.rows;
    return <div ref={state.visiblePoolRootRef} data-rows>{result.current.map(row => <span key={row.poolAddress} data-pool={row.poolAddress} data-volume={row.volume24h ?? ''} data-txns={row.txns ?? ''} />)}</div>;
  }
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const element = document.createElement('div');
  const root = createRoot(element);
  act(() => root.render(<QueryClientProvider client={client}><Rows /></QueryClientProvider>));
  return { element, result, client, close() { act(() => root.unmount()); client.clear(); } };
}

async function eventually(check: () => boolean, details = () => '') {
  const deadline = Date.now() + 3000;
  while (!check()) {
    if (Date.now() > deadline) throw new Error(`condition did not settle ${details()}`);
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 5)); });
  }
}

function rankings(pools: string[]) {
  return { data: { snapshot: { ...fixtureRanking, category: 'new', items: pools.map((poolAddress, rank) => ({ ...fixtureRanking.items[rank % fixtureRanking.items.length], category: 'new', poolAddress, rank: rank + 1 })), totalEligible: String(pools.length) } } };
}

function statsBatch(pools: string[], volume = 147278912, txns = 2) {
  return { data: { items: pools.map(poolAddress => ({ ...fixtureStats, poolAddress, volume24hRaw: String(volume), txCount24h: String(txns), buys24h: String(txns), sells24h: '0', watermark: { ...fixtureStats.watermark, projectionRevision: String(volume) } })) } };
}

afterEach(() => { stream.reset(); stream.releaseStats = false; vi.unstubAllGlobals(); });

it('updates the first 12 visible rows from stats topics while the remaining rows keep ranking fallback', async () => {
  const pools = Array.from({ length: 50 }, (_, index) => `0x${String(index + 1).padStart(40, '0')}`);
  stream.pools.push(...pools);
  const baseRanking = rankings(pools);
  stream.rankings = baseRanking;
  stream.call.mockImplementation(async (operation: string) => {
    if (operation === 'IF_RANKINGS') return stream.rankings;
    if (operation !== 'IF_STATS_BATCH') throw new Error(`unexpected ${operation}`);
    stream.calls++;
    return statsBatch(pools, 147278912, 2);
  });
  class FakeIntersectionObserver {
    static instances: FakeIntersectionObserver[] = [];
    readonly callback: IntersectionObserverCallback;
    readonly targets = new Set<Element>();
    constructor(callback: IntersectionObserverCallback) { this.callback = callback; FakeIntersectionObserver.instances.push(this); }
    observe(target: Element) { this.targets.add(target); }
    disconnect() { this.targets.clear(); }
    trigger(targets: Element[]) {
      this.callback(targets.map(target => ({ target, isIntersecting: true } as IntersectionObserverEntry)), this as unknown as IntersectionObserver);
    }
  }
  vi.stubGlobal('IntersectionObserver', FakeIntersectionObserver);
  vi.stubGlobal('WebSocket', class FakeWebSocket {});
  const view = rowsView();
  try {
    await eventually(() => view.result.current.length === pools.length && stream.calls > 0 && stream.subscriptions.some(topics => topics.includes('market.rankings.trending')), () => JSON.stringify({ rows: view.result.current.length, calls: stream.calls, subscriptions: stream.subscriptions }));
    const rows = [...view.element.querySelectorAll<HTMLElement>('[data-pool]')];
    const beforeReads = stream.calls;
    const before = Date.now();
    stream.setHandoff(`market.stats.${pools[0]}`, { ...fixtureStats, poolAddress: pools[0], volume24hRaw: '199000000', txCount24h: '6', buys24h: '6', sells24h: '0', watermark: { ...fixtureStats.watermark, projectionRevision: '199000000' } });
    for (const observer of FakeIntersectionObserver.instances) observer.trigger(rows.slice(0, 12));
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 1050)); });
    expect(stream.subscriptions.at(-1)).toEqual(expect.arrayContaining([...pools.slice(0, 12).map(pool => `market.stats.${pool}`), 'market.rankings.trending']));
    expect(Math.max(...stream.subscriptions.map(topics => topics.length))).toBeLessThanOrEqual(14);
    await eventually(() => view.result.current[0]?.volume24h === 199);
    expect(stream.calls).toBe(beforeReads);
    const rankingAt = Date.now();
    stream.emit(`market.stats.${pools[0]}`, { ...fixtureStats, poolAddress: pools[0], volume24hRaw: '200000000', txCount24h: '7', buys24h: '7', sells24h: '0', watermark: { ...fixtureStats.watermark, projectionRevision: '200000000' } });
    await eventually(() => view.result.current[0]?.volume24h === 200, () => JSON.stringify({ row: view.result.current[0], subscriptions: stream.subscriptions }));
    const directAt = Date.now();
    expect(stream.calls).toBe(beforeReads);
    expect(view.result.current[0]?.volume24h).toBe(200);
    expect(view.result.current[0]?.txns).toBe(7);
    stream.emit(`market.stats.${pools[20]}`, { ...fixtureStats, poolAddress: pools[20], volume24hRaw: '300000000', watermark: { ...fixtureStats.watermark, projectionRevision: '3' } });
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(view.result.current[20]?.volume24h).not.toBe(300);
    console.log(`visible stats ${directAt - before}ms, ranking fallback starts at ${rankingAt - before}ms`);
  } finally { view.close(); }
});

it('keeps one observer while ranking order changes and publishes the latest visible subset', async () => {
  const pools = Array.from({ length: 50 }, (_, index) => `0x${String(index + 1).padStart(40, '0')}`);
  stream.pools.push(...pools);
  const baseRanking = rankings(pools);
  stream.rankings = baseRanking;
  stream.call.mockImplementation(async (operation: string) => {
    if (operation === 'IF_RANKINGS') return stream.rankings;
    if (operation === 'IF_STATS_BATCH') { stream.calls++; return statsBatch(pools); }
    throw new Error(`unexpected ${operation}`);
  });
  class FakeIntersectionObserver {
    static instances: FakeIntersectionObserver[] = [];
    readonly callback: IntersectionObserverCallback;
    constructor(callback: IntersectionObserverCallback) { this.callback = callback; FakeIntersectionObserver.instances.push(this); }
    observe() {}
    disconnect() {}
    trigger(targets: Element[]) { this.callback(targets.map(target => ({ target, isIntersecting: true } as IntersectionObserverEntry)), this as unknown as IntersectionObserver); }
  }
  vi.stubGlobal('IntersectionObserver', FakeIntersectionObserver);
  vi.stubGlobal('WebSocket', class FakeWebSocket {});
  const view = rowsView();
  try {
    await eventually(() => view.result.current.length === pools.length && stream.subscriptions.some(topics => topics.includes('market.rankings.new')));
    const rows = [...view.element.querySelectorAll<HTMLElement>('[data-pool]')];
    const observer = FakeIntersectionObserver.instances[0];
    expect(FakeIntersectionObserver.instances).toHaveLength(1);
    observer.trigger(rows);
    const order = [...pools].reverse();
    for (let index = 0; index < 3; index++) {
      await new Promise(resolve => setTimeout(resolve, 400));
      const rotated = [...order.slice(index * 12), ...order.slice(0, index * 12)];
      await act(async () => {
        view.client.setQueryData(queryKeys.rankings(stream.client.config.apiOrigin, 'new', null, 50), {
          ...baseRanking,
          data: { snapshot: { ...baseRanking.data.snapshot, snapshotId: `order-${index}`, items: rotated.map((poolAddress, rank) => ({ ...fixtureRanking.items[rank % fixtureRanking.items.length], category: 'new', poolAddress, rank: rank + 1 })) } },
        });
      });
    }
    await new Promise(resolve => setTimeout(resolve, 1600));
    expect(FakeIntersectionObserver.instances).toHaveLength(1);
    const statsSubscriptions = stream.subscriptions.filter(topics => topics.some(topic => topic.startsWith('market.stats.')));
    expect(statsSubscriptions).toHaveLength(1);
    expect(statsSubscriptions[0].filter(topic => topic.startsWith('market.stats.'))).toHaveLength(12);
    expect(statsSubscriptions[0].every(topic => !topic.startsWith('market.stats.') || pools.includes(topic.slice('market.stats.'.length)))).toBe(true);
  } finally { view.close(); }
}, 10_000);

it('renders a 23-pool New list update through the real CanonicalDataStream fallback', async () => {
  const pools = Array.from({ length: 23 }, (_, index) => `0x${String(index + 1).padStart(40, '0')}`);
  stream.pools.push(...pools);
  stream.rankings = rankings(pools);
  stream.call.mockImplementation(async (operation: string) => {
    if (operation === 'IF_RANKINGS') return stream.rankings;
    if (operation !== 'IF_STATS_BATCH') throw new Error(`unexpected ${operation}`);
    stream.calls++;
    return statsBatch(pools, stream.releaseStats ? 200000000 : 147278912, stream.releaseStats ? 7 : 2);
  });
  vi.stubGlobal('WebSocket', class FakeWebSocket {});
  const view = rowsView();
  try {
    await eventually(() => view.result.current.length === pools.length && stream.subscriptions.some(topics => topics.includes('market.rankings.trending')), () => JSON.stringify({ rows: view.result.current.length, calls: stream.calls, subscriptions: stream.subscriptions }));
    await eventually(() => stream.calls > 0 && view.result.current[0]?.volume24h !== null, () => JSON.stringify({ rows: view.result.current.length, calls: stream.calls, first: view.result.current[0] }));
    expect(view.result.current[0]?.volume24h).toBe(147.278912);
    const before = view.result.current[0];
    const beforeReads = stream.calls;
    stream.releaseStats = true;
    stream.emit('market.rankings.trending', { ...fixtureRanking, snapshotId: 'fixture-new-ranking', items: fixtureRanking.items, watermark: { ...fixtureRanking.watermark, projectionRevision: '2' } });
    await eventually(() => view.result.current[0]?.volume24h !== before?.volume24h);
    expect(view.result.current[0].volume24h).toBe(200);
    expect(view.result.current[0].txns).toBe(7);
    expect(stream.calls).toBe(beforeReads + 1);
  } finally { view.close(); }
});

it('uses direct stats frames for a 9-pool batch without an extra read', async () => {
  const pools = Array.from({ length: 9 }, (_, index) => `0x${String(index + 1).padStart(40, '0')}`);
  stream.pools.push(...pools);
  stream.rankings = rankings(pools);
  stream.call.mockImplementation(async (operation: string) => {
    if (operation === 'IF_RANKINGS') return stream.rankings;
    if (operation !== 'IF_STATS_BATCH') throw new Error(`unexpected ${operation}`);
    stream.calls++;
    return statsBatch(pools);
  });
  vi.stubGlobal('WebSocket', class FakeWebSocket {});
  const view = rowsView();
  try {
    await eventually(() => view.result.current.length === pools.length && stream.calls > 0 && stream.subscriptions.some(topics => topics.some(topic => topic === `market.stats.${pools[0]}`)), () => JSON.stringify({ rows: view.result.current.length, calls: stream.calls, subscriptions: stream.subscriptions }));
    const beforeReads = stream.calls;
    const pool = pools[0];
    stream.emit(`market.stats.${pool}`, { ...fixtureStats, poolAddress: pool, volume24hRaw: '200000000', txCount24h: '7', buys24h: '7', sells24h: '0', watermark: { ...fixtureStats.watermark, projectionRevision: '200000000' } });
    await eventually(() => view.result.current[0]?.volume24h === 200);
    expect(stream.calls).toBe(beforeReads);
    expect(view.result.current[0].txns).toBe(7);
  } finally { view.close(); }
});

it('falls back when a 12-pool batch joins six held topics and still updates from rankings', async () => {
  const pools = Array.from({ length: 12 }, (_, index) => `0x${String(index + 1).padStart(40, '0')}`);
  const held = ['breakout', 'volume', 'gainers', 'losers', 'movers', 'unusual'].map(category => `market.rankings.${category}`);
  stream.pools.push(...pools);
  stream.rankings = rankings(pools);
  stream.call.mockImplementation(async (operation: string) => {
    if (operation === 'IF_RANKINGS') return stream.rankings;
    if (operation !== 'IF_STATS_BATCH') throw new Error(`unexpected ${operation}`);
    stream.calls++;
    return statsBatch(pools, stream.releaseStats ? 201000000 : 147278912, stream.releaseStats ? 8 : 2);
  });
  vi.stubGlobal('WebSocket', class FakeWebSocket {});
  const view = rowsView(held);
  try {
    await eventually(() => view.result.current.length === pools.length && stream.subscriptions.some(topics => topics.includes('market.rankings.trending')), () => JSON.stringify({ rows: view.result.current.length, calls: stream.calls, subscriptions: stream.subscriptions }));
    await eventually(() => stream.calls > 0 && view.result.current[0]?.volume24h !== null, () => JSON.stringify({ rows: view.result.current.length, calls: stream.calls, first: view.result.current[0], subscriptions: stream.subscriptions }));
    expect(view.result.current[0]?.volume24h).toBe(147.278912);
    const before = view.result.current[0];
    const beforeReads = stream.calls;
    stream.releaseStats = true;
    stream.emit('market.rankings.trending', { ...fixtureRanking, snapshotId: 'fixture-held-ranking', watermark: { ...fixtureRanking.watermark, projectionRevision: '3' } });
    await eventually(() => view.result.current[0]?.volume24h !== before?.volume24h);
    expect(view.result.current[0].volume24h).toBe(201);
    expect(view.result.current[0].txns).toBe(8);
    expect(stream.calls).toBe(beforeReads + 1);
  } finally { view.close(); }
});
