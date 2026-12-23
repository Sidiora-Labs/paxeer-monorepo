// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, expect, it, vi } from 'vitest';
import wire from '@/core/test-fixtures/market-production/core-api-wire.json';
import { useExploreRows } from '@/widgets/explore/use-explore-rows';
import { useMarketTopics } from '@/core/realtime/use-data-stream';
import { queryKeys } from '@/core/query-keys';
import { retainNewestCachedStats, type StatsBatchResponse } from './use-stats-batch';

const fixtureStats = wire.stats.body.data.stats;
const fixtureRanking = wire.v2Reads.responses.rankingsTrending.body.data.snapshot;
const X = '0x0000000000000000000000000000000000000001';
const A = '0x0000000000000000000000000000000000000002';
const B = '0x0000000000000000000000000000000000000003';
const OLD = 100;
const NEW = 200;

const stream = vi.hoisted(() => {
  const X = '0x0000000000000000000000000000000000000001';
  const A = '0x0000000000000000000000000000000000000002';
  const subscribers = new Map<(value: unknown) => void, string[]>();
  const sequences = new Map<string, number>();
  const state = { client: { config: { apiOrigin: 'http://fixture.invalid' } }, pools: [X, A] as string[], calls: [] as string[], held: false, release: (() => {}) as () => void, call: vi.fn() };
  const snapshot = (topics: string[]) => ({ generatedAt: '2026-10-13T09:45:51.205Z', resumeCursor: 'fixture-cursor', snapshotId: 'fixture-snapshot', topics: topics.map(topic => {
    const ranking = topic.startsWith('market.rankings.');
    const payload = ranking ? rankingFrame(state.pools, 'new', '1') : statsRow(topic.slice(topic.lastIndexOf('.') + 1), OLD);
    return { topic, payload, sequence: '1', revision: '1', watermark: payload.watermark };
  }) });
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
      return { snapshot: async (topics: string[]) => snapshot(topics), connect: async (input: { receive(value: unknown): void }) => ({
        send(frame: { subscriptionId: string; topics: string[] }) {
          subscribers.set(input.receive, frame.topics);
          input.receive({ op: 'subscribed', subscriptionId: frame.subscriptionId, topics: frame.topics.map(topic => ({ topic, accepted: true, code: '' })), code: null, cursor: null, snapshotUrl: null, watermark: null });
          input.receive({ op: 'checkpoint', subscriptionId: frame.subscriptionId, phase: 'replay_complete', cursor: 'fixture-cursor', code: 'REPLAY_COMPLETE', snapshotUrl: null, watermark: null });
        },
        close() { subscribers.delete(input.receive); },
      }) };
    },
    reset() { subscribers.clear(); sequences.clear(); state.pools.length = 0; state.pools.push(X, A); state.calls.length = 0; state.held = false; state.release = () => {}; state.call.mockReset(); },
  };
});

function rankingFrame(pools: string[], category: string, revision: string) {
  return { ...fixtureRanking, category, snapshotId: `snapshot-${revision}`, watermark: { ...fixtureRanking.watermark, height: revision, projectionRevision: revision }, items: pools.map((poolAddress, rank) => ({ ...fixtureRanking.items[rank % fixtureRanking.items.length], category, poolAddress, rank: rank + 1 })) };
}
function statsRow(poolAddress: string, volume: number) {
  return { ...fixtureStats, poolAddress, volume24hRaw: String(volume * 1_000_000), txCount24h: '2', buys24h: '2', sells24h: '0', watermark: { ...fixtureStats.watermark, height: String(volume === OLD ? 1 : 2), projectionRevision: String(volume) } };
}
function statsBatch(pools: string[], volume: number) { return { data: { items: pools.map(pool => statsRow(pool, volume)) } }; }

vi.mock('@kindle/sdk', async importOriginal => ({ ...(await importOriginal<typeof import('@kindle/sdk')>()), browserStreamTransportV2: () => stream.transport() }));
vi.mock('./client', () => ({ useMarketClient: () => stream.client }));
vi.mock('./operations', () => ({ useOperations: () => ({ call: stream.call }) }));
vi.mock('./pool-listings', () => ({ usePoolListings: () => ({}) }));
vi.mock('@/hooks/market/use-token-metadata', () => ({ useTokenMetadataBatch: () => ({}) }));

function rowsView(category: 'new' | 'trending' = 'new') {
  const result = { current: [] as Array<{ poolAddress: string; volume24h: number | null }>, renders: [] as string[] };
  function Rows() {
    useMarketTopics([], { onEvent: () => {} });
    const state = useExploreRows(category);
    result.current = state.rows;
    result.renders.push(state.rows.map(row => `${row.poolAddress}:${row.volume24h ?? '-'}`).join('|'));
    return <div ref={state.visiblePoolRootRef}>{state.rows.map(row => <span key={row.poolAddress} data-pool={row.poolAddress} />)}</div>;
  }
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const root = createRoot(document.createElement('div'));
  act(() => root.render(<QueryClientProvider client={client}><Rows /></QueryClientProvider>));
  return { result, client, close() { act(() => root.unmount()); client.clear(); } };
}
async function eventually(check: () => boolean) {
  const deadline = Date.now() + 5000;
  while (!check()) { if (Date.now() > deadline) throw new Error('condition did not settle'); await act(async () => { await new Promise(resolve => setTimeout(resolve, 5)); }); }
}

afterEach(() => { stream.reset(); vi.unstubAllGlobals(); });

function configureStats() {
  stream.call.mockImplementation(async (operation: string, params: { body?: { poolAddresses?: string[] } }) => {
    stream.calls.push(operation);
    if (operation === 'IF_RANKINGS') return { data: { snapshot: rankingFrame(stream.pools, (params as { path?: { category?: string } }).path?.category ?? 'new', '1') } };
    if (operation !== 'IF_STATS_BATCH') throw new Error(`unexpected ${operation}`);
    const pools = params.body?.poolAddresses ?? [];
    if (stream.held && pools.includes(B)) return new Promise(resolve => { stream.release = () => resolve(statsBatch(pools, OLD)); });
    return statsBatch(pools, OLD);
  });
}

function everyRender(view: ReturnType<typeof rowsView>, from: number, bad: RegExp) {
  const seen = view.result.renders.slice(from);
  expect(seen.length).toBeGreaterThan(0);
  for (const r of seen) { expect(r).toContain(X); expect(r).not.toMatch(bad); }
}
const blankX = new RegExp(X + ':-'), oldX = new RegExp(X + ':(100|-)');
async function moveToB(view: ReturnType<typeof rowsView>, category: 'new' | 'trending' = 'new') {
  stream.pools.length = 0;
  stream.pools.push(X, B);
  view.client.setQueryData(queryKeys.rankings(stream.client.config.apiOrigin, category, null, 50), { data: { snapshot: rankingFrame(stream.pools, category, '2') } });
  await eventually(() => view.result.current.some(row => row.poolAddress === X) && view.result.current.some(row => row.poolAddress === B));
}

it('keeps X figures when the ranking changes A to B while B stats are held', async () => {
  configureStats();
  const view = rowsView();
  try {
    await eventually(() => view.result.current.length === 2 && view.result.current[0]?.volume24h === OLD);
    stream.held = true;
    const from = view.result.renders.length;
    await moveToB(view);
    expect(view.result.current.find(row => row.poolAddress === X)?.volume24h).toBe(OLD);
    everyRender(view, from, blankX);
    stream.release();
    await act(async () => { await new Promise(r => setTimeout(r, 60)); });
    everyRender(view, from, blankX);
  } finally { view.close(); }
});

it('does not restore old X figures when returning B to A after a newer X frame', async () => {
  configureStats();
  const view = rowsView();
  try {
    await eventually(() => view.result.current.length === 2 && view.result.current[0]?.volume24h === OLD);
    await moveToB(view);
    view.client.setQueryData(queryKeys.statsBatch(stream.client.config.apiOrigin, [X, B]), statsBatch([X, B], NEW));
    await eventually(() => view.result.current.find(row => row.poolAddress === X)?.volume24h === NEW);
    const from = view.result.renders.length;
    stream.pools.length = 0;
    stream.pools.push(X, A);
    stream.held = true;
    view.client.setQueryData(queryKeys.rankings(stream.client.config.apiOrigin, 'new', null, 50), { data: { snapshot: rankingFrame(stream.pools, 'new', '3') } });
    await eventually(() => view.result.current.some(row => row.poolAddress === A));
    expect(view.result.current.find(row => row.poolAddress === X)?.volume24h).toBe(NEW);
    await act(async () => { await new Promise(r => setTimeout(r, 400)); });
    everyRender(view, from, oldX);
  } finally { view.close(); }
});

it('keeps a coin through ranking reorder and resize while it remains in the frame', async () => {
  configureStats();
  const view = rowsView('trending');
  try {
    await eventually(() => view.result.current.length === 2);
    stream.pools.length = 0;
    stream.pools.push(A, X, B);
    view.client.setQueryData(queryKeys.rankings(stream.client.config.apiOrigin, 'trending', null, 50), { data: { snapshot: rankingFrame(stream.pools, 'trending', '2') } });
    await eventually(() => view.result.current.some(row => row.poolAddress === X));
    expect(view.result.current.map(row => row.poolAddress)).toContain(X);
  } finally { view.close(); }
});

it('keeps the same figures across A to B to A for the mounted Trending list', async () => {
  configureStats();
  const view = rowsView('trending');
  try {
    await eventually(() => view.result.current.length === 2 && view.result.current[0]?.volume24h === OLD);
    await moveToB(view, 'trending');
    expect(view.result.current.find(row => row.poolAddress === X)?.volume24h).toBe(OLD);
    view.client.setQueryData(queryKeys.statsBatch(stream.client.config.apiOrigin, [X, B]), statsBatch([X, B], NEW));
    await eventually(() => view.result.current.find(row => row.poolAddress === X)?.volume24h === NEW);
    const from = view.result.renders.length;
    stream.pools.length = 0;
    stream.pools.push(X, A);
    view.client.setQueryData(queryKeys.rankings(stream.client.config.apiOrigin, 'trending', null, 50), { data: { snapshot: rankingFrame(stream.pools, 'trending', '3') } });
    await eventually(() => view.result.current.some(row => row.poolAddress === A));
    expect(view.result.current.find(row => row.poolAddress === X)?.volume24h).toBe(NEW);
    await act(async () => { await new Promise(r => setTimeout(r, 400)); });
    everyRender(view, from, oldX);
  } finally { view.close(); }
});

it('returns the same rows object when no data changed', async () => {
  configureStats();
  const view = rowsView();
  try {
    await eventually(() => view.result.current.length === 2);
    const before = view.result.current;
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
    expect(view.result.current).toBe(before);
  } finally { view.close(); }
});

it('merges 50 pools from 20 cached keys in a few milliseconds', () => {
  const client = new QueryClient();
  const pools = Array.from({ length: 50 }, (_, n) => `0x${String(n + 1).padStart(40, '0')}`);
  const response = statsBatch(pools, OLD);
  for (let i = 0; i < 20; i++) client.setQueryData(queryKeys.statsBatch('fixture', [...pools, `0x${String(10_000 + i).padStart(40, '0')}`]), response);
  const times: number[] = [];
  for (let i = 0; i < 100; i++) {
    const started = performance.now();
    retainNewestCachedStats(client, 'fixture', response as unknown as StatsBatchResponse);
    times.push(performance.now() - started);
  }
  times.sort((a, b) => a - b);
  expect(times[50]).toBeLessThan(5);
  client.clear();
});
