// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, expect, it, vi } from 'vitest';
import { HttpError } from '@kindle/sdk';
import wire from '@/core/test-fixtures/market-production/core-api-wire.json';
import { useExploreRows } from '@/widgets/explore/use-explore-rows';
import { queryKeys } from '@/core/query-keys';

const fixtureStats = wire.stats.body.data.stats;
const fixtureRanking = wire.v2Reads.responses.rankingsTrending.body.data.snapshot;
const pools = ['0x0000000000000000000000000000000000000001', '0x0000000000000000000000000000000000000002', '0x0000000000000000000000000000000000000003'];
const token = (pool: string) => `0x${'a'.repeat(39)}${pool.at(-1)}`;

const state = vi.hoisted(() => ({
  client: { config: { apiOrigin: 'http://fixture.invalid' } },
  pools: [] as string[],
  calls: [] as string[],
  metadata: new Map<string, Record<string, unknown>>(),
  held: false,
  forceListEmpty: false,
  detailHeld: '',
  releaseDetail: (() => {}) as () => void,
  detailFailOnce: '',
  detailOmission: '',
}));

vi.mock('./client', () => ({ useMarketClient: () => state.client }));
vi.mock('./operations', () => ({ useOperations: () => ({ call: stateCall }) }));
vi.mock('@/core/clients/metadata', () => ({
  fetchTokenMetadataBatch: async (tokens: string[]) => Object.fromEntries(tokens.map(address => [address.toLowerCase(), state.metadata.get(address.toLowerCase()) ?? null])),
  fetchTokenMetadata: async () => null,
  fetchMetadataV2: async () => null,
  fetchMetadataMedia: async () => null,
}));

function ranking(items: string[]) {
  return { data: { snapshot: { ...fixtureRanking, category: 'new', items: items.map((poolAddress, rank) => ({ ...fixtureRanking.items[rank % fixtureRanking.items.length], category: 'new', poolAddress, rank: rank + 1 })) } } };
}
function stats(items: string[]) {
  return { data: { items: items.map(poolAddress => ({ ...fixtureStats, poolAddress, volume24hRaw: '1000000', watermark: { ...fixtureStats.watermark, projectionRevision: '1' } })) } };
}
function listing(poolAddress: string) {
  return { chainId: '125', poolAddress, tokenAddress: token(poolAddress), creator: pools[0], createdAt: '2026-01-01T00:00:00.000Z' };
}
async function stateCall(operation: string, params: { path?: { category?: string; poolAddress?: string }; body?: { poolAddresses?: string[] }; query?: { sort?: string } }) {
  state.calls.push(operation);
  if (operation === 'IF_RANKINGS') return ranking(state.pools);
  if (operation === 'IF_STATS_BATCH') {
    const requested = params.body?.poolAddresses ?? [];
    if (state.held) await new Promise<void>(() => {});
    return stats(requested);
  }
  if (operation === 'IF_POOL_LIST') return { data: { items: state.forceListEmpty ? [] : state.pools.map(listing) } };
  if (operation === 'IF_POOL_DETAIL') {
    const poolAddress = params.path?.poolAddress ?? pools[0];
    if (poolAddress === state.detailHeld) await new Promise<void>(resolve => { state.releaseDetail = resolve; });
    if (poolAddress === state.detailFailOnce) {
      state.detailFailOnce = '';
      throw new Error('detail failed once');
    }
    if (poolAddress === state.detailOmission) throw new HttpError(404, { code: 'NOT_FOUND' } as never);
    return { data: { pool: listing(poolAddress), stats: { poolAddress, watermark: { integrity: 'ok' } }, token: { address: token(poolAddress), decimalsQuality: 'verified', decimals: 18 } } };
  }
  throw new Error(`unexpected ${operation}`);
}

function mount() {
  const output = { rows: [] as ReturnType<typeof useExploreRows>['rows'][], renders: [] as string[], current: [] as ReturnType<typeof useExploreRows>['rows'], error: '', listingState: '', omissions: {} as Record<string, unknown> };
  function View() {
    const state = useExploreRows('new');
    output.current = state.rows;
    output.error = state.ranking.state === 'error' ? state.ranking.error.message : '';
    output.listingState = state.listings.state;
    output.omissions = state.listings.state === 'ready' ? {} : (state.listings as { omissions?: Record<string, unknown> }).omissions ?? {};
    output.rows.push(state.rows);
    output.renders.push(state.rows.map(row => `${row.symbol}/${row.name}/${row.image ?? '-'}/${row.volume24h ?? '-'}`).join('|'));
    return <div ref={state.visiblePoolRootRef}>{state.rows.map(row => <span key={row.poolAddress} data-pool={row.poolAddress} />)}</div>;
  }
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const initialListings = Object.fromEntries(state.pools.map(pool => [pool, { poolAddress: pool, tokenAddress: token(pool), creator: pools[0], createdAtMs: Date.parse('2026-01-01T00:00:00.000Z') }]));
  const initialMetadata = Object.fromEntries(state.pools.map(pool => [token(pool), state.metadata.get(token(pool)) ?? null]));
  client.setQueryData(queryKeys.rankings(state.client.config.apiOrigin, 'new', null, 50), ranking(state.pools));
  client.setQueryData(queryKeys.poolListings(state.client.config.apiOrigin, state.pools), { listings: initialListings, omissions: {} });
  client.setQueryData(queryKeys.tokenMetadataBatch(Object.keys(initialMetadata)), initialMetadata);
  client.setQueryData(queryKeys.statsBatch(state.client.config.apiOrigin, state.pools), stats(state.pools));
  const root = createRoot(document.createElement('div'));
  act(() => root.render(<QueryClientProvider client={client}><View /></QueryClientProvider>));
  return { output, client, root };
}
async function eventually(check: () => boolean, details = '') {
  const deadline = Date.now() + 3000;
  while (!check()) {
    if (Date.now() > deadline) throw new Error(`condition did not settle ${details} ${JSON.stringify({ rows: state.calls, metadata: [...state.metadata] })}`);
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 5)); });
  }
}
function setRanking(client: QueryClient, next: string[]) {
  state.pools = next;
  client.setQueryData(queryKeys.rankings(state.client.config.apiOrigin, 'new', null, 50), ranking(next));
}
function clearListing(client: QueryClient, pool: string) {
  client.removeQueries({ queryKey: queryKeys.poolListing(state.client.config.apiOrigin, pool) });
}

afterEach(() => {
  state.pools = []; state.calls.length = 0; state.metadata.clear(); state.held = false;
  state.forceListEmpty = false; state.detailHeld = ''; state.releaseDetail(); state.releaseDetail = () => {};
  state.detailFailOnce = ''; state.detailOmission = ''; vi.restoreAllMocks();
});

it('keeps every staying coin enriched while a changed listing and metadata key is loading', async () => {
  state.pools = pools.slice(0, 2);
  for (const pool of state.pools) state.metadata.set(token(pool), { token_address: token(pool), name: `Name ${pool.at(-1)}`, symbol: `SYM${pool.at(-1)}`, images: { logo: `image-${pool.at(-1)}` } });
  const view = mount();
  try {
    await eventually(() => view.output.current.length === 2 && view.output.current.every(row => row.name.startsWith('Name')), view.output.error);
    const initialStaying = view.output.current.find(row => row.poolAddress === pools[0]);
    const before = view.output.renders.length;
    state.held = true;
    await act(async () => setRanking(view.client, [pools[0], pools[2]]));
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 30)); });
    const staying = view.output.current.find(row => row.poolAddress === pools[0]);
    expect(staying).toMatchObject({ name: initialStaying?.name, symbol: initialStaying?.symbol, image: initialStaying?.image });
    expect(view.output.renders.slice(before).every(render => render.includes(`${initialStaying?.symbol}/${initialStaying?.name}/${initialStaying?.image}`))).toBe(true);
  } finally { act(() => view.root.unmount()); view.client.clear(); }
});

it('does not retain a pool that left the ranking', async () => {
  state.pools = pools.slice(0, 2);
  for (const pool of state.pools) state.metadata.set(token(pool), { token_address: token(pool), name: `Name ${pool.at(-1)}`, symbol: `SYM${pool.at(-1)}` });
  const view = mount();
  try {
    await eventually(() => view.output.current.length === 2 && view.output.current.some(row => row.poolAddress === pools[1]), view.output.error);
    await act(async () => setRanking(view.client, [pools[0], pools[2]]));
    await eventually(() => view.output.current.length === 2 && view.output.current.some(row => row.poolAddress === pools[2]));
    expect(view.output.current.some(row => row.poolAddress === pools[1])).toBe(false);
  } finally { act(() => view.root.unmount()); view.client.clear(); }
});

it('keeps row shape and enrichment across repeated ranking refreshes', async () => {
  state.pools = pools;
  for (const pool of state.pools) state.metadata.set(token(pool), { token_address: token(pool), name: `Name ${pool.at(-1)}`, symbol: `SYM${pool.at(-1)}`, images: { logo: `image-${pool.at(-1)}` } });
  const view = mount();
  try {
    await eventually(() => view.output.current.length === pools.length && view.output.current.every(row => row.name.startsWith('Name')), view.output.error);
    const expected = view.output.current.map(row => `${row.poolAddress}:${row.symbol}:${row.name}:${row.image}:${row.volume24h}`);
    for (let cycle = 0; cycle < 3; cycle++) {
      await act(async () => setRanking(view.client, [...pools].reverse()));
      await eventually(() => view.output.current.length === pools.length && view.output.current.every(row => row.name.startsWith('Name')), view.output.error);
      expect(view.output.current.map(row => `${row.poolAddress}:${row.symbol}:${row.name}:${row.image}:${row.volume24h}`).sort()).toEqual(expected.slice().sort());
    }
    const stableRows = view.output.current;
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
    expect(view.output.current).toBe(stableRows);
    expect(view.output.renders.every(render => render.split('|').length === pools.length)).toBe(true);
  } finally { act(() => view.root.unmount()); view.client.clear(); }
});

it('keeps every render enriched while a staying coin detail read answers late', async () => {
  state.pools = pools.slice(0, 2);
  for (const pool of state.pools) state.metadata.set(token(pool), { token_address: token(pool), name: `Name ${pool.at(-1)}`, symbol: `SYM${pool.at(-1)}`, images: { logo: `image-${pool.at(-1)}` } });
  const view = mount();
  try {
    await eventually(() => view.output.current.length === 2 && view.output.current.every(row => row.name.startsWith('Name')), view.output.error);
    const known = view.output.current.find(row => row.poolAddress === pools[0])!;
    const from = view.output.renders.length;
    state.forceListEmpty = true;
    state.detailHeld = pools[0];
    clearListing(view.client, pools[0]);
    await act(async () => setRanking(view.client, [pools[0], pools[2]]));
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 40)); });
    expect(view.output.renders.slice(from).every(render => render.includes(`${known.symbol}/${known.name}/${known.image}`))).toBe(true);
    state.detailHeld = '';
    state.releaseDetail();
    await eventually(() => view.output.current.some(row => row.poolAddress === pools[2]), view.output.error);
  } finally { act(() => view.root.unmount()); view.client.clear(); }
});

it('keeps known enrichment and exposes a detail failure notice after one failure', async () => {
  state.pools = pools.slice(0, 2);
  for (const pool of state.pools) state.metadata.set(token(pool), { token_address: token(pool), name: `Name ${pool.at(-1)}`, symbol: `SYM${pool.at(-1)}` });
  const view = mount();
  try {
    await eventually(() => view.output.current.length === 2 && view.output.current.every(row => row.name.startsWith('Name')), view.output.error);
    const known = view.output.current.find(row => row.poolAddress === pools[0])!;
    const from = view.output.renders.length;
    state.forceListEmpty = true;
    state.detailFailOnce = pools[0];
    clearListing(view.client, pools[0]);
    await act(async () => setRanking(view.client, [pools[0], pools[2]]));
    await eventually(() => view.output.listingState === 'error', view.output.error);
    expect(view.output.current.find(row => row.poolAddress === pools[0])).toMatchObject({ name: known.name, symbol: known.symbol });
    expect(view.output.renders.slice(from).every(render => render.includes(`${known.symbol}/${known.name}`))).toBe(true);
  } finally { act(() => view.root.unmount()); view.client.clear(); }
});

it('does not show cached enrichment for a pool returned as a detail omission', async () => {
  state.pools = pools.slice(0, 2);
  for (const pool of state.pools) state.metadata.set(token(pool), { token_address: token(pool), name: `Name ${pool.at(-1)}`, symbol: `SYM${pool.at(-1)}` });
  const view = mount();
  try {
    await eventually(() => view.output.current.length === 2 && view.output.current.every(row => row.name.startsWith('Name')), view.output.error);
    state.forceListEmpty = true;
    state.detailOmission = pools[2];
    await act(async () => setRanking(view.client, [pools[0], pools[2]]));
    await eventually(() => view.output.current.some(row => row.poolAddress === pools[2]), view.output.error);
    const omitted = view.output.current.find(row => row.poolAddress === pools[2])!;
    expect(omitted.name).toContain('0x0000');
    expect(omitted.symbol).toContain('0x0000');
    expect(omitted.name).not.toBe(`Name ${pools[2].at(-1)}`);
  } finally { act(() => view.root.unmount()); view.client.clear(); }
});

it('returns the same rows object when no source data changes', async () => {
  state.pools = pools;
  for (const pool of state.pools) state.metadata.set(token(pool), { token_address: token(pool), name: `Name ${pool.at(-1)}`, symbol: `SYM${pool.at(-1)}` });
  const view = mount();
  try {
    await eventually(() => view.output.current.length === pools.length && view.output.current.every(row => row.name.startsWith('Name')), view.output.error);
    const stable = view.output.current;
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 30)); });
    expect(view.output.current).toBe(stable);
  } finally { act(() => view.root.unmount()); view.client.clear(); }
});
