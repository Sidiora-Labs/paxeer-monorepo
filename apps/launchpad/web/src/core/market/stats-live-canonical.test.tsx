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
    calls: 0,
    releaseStats: false,
    subscriptions: [] as string[][],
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
    transport() {
      return {
        snapshot: async (topics: string[]) => snapshot(topics),
        connect: async (input: { receive(value: unknown): void }) => ({
          send(frame: { subscriptionId: string; topics: string[] }) {
            subscribers.set(input.receive, frame.topics);
            state.subscriptions.push(frame.topics);
            input.receive({ op: 'subscribed', subscriptionId: frame.subscriptionId, topics: frame.topics.map(topic => ({ topic, accepted: true, code: '' })), code: null, cursor: null, snapshotUrl: null, watermark: null });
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
    result.current = useExploreRows('new').rows;
    return <div data-rows>{result.current.map(row => <span key={row.poolAddress} data-pool={row.poolAddress} data-volume={row.volume24h ?? ''} data-txns={row.txns ?? ''} />)}</div>;
  }
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const element = document.createElement('div');
  const root = createRoot(element);
  act(() => root.render(<QueryClientProvider client={client}><Rows /></QueryClientProvider>));
  return { element, result, close() { act(() => root.unmount()); client.clear(); } };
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
