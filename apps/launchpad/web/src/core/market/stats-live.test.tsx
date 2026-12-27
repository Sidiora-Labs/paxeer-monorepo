// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, expect, it, vi } from 'vitest';
import wire from '@/core/test-fixtures/market-production/core-api-wire.json';
import { useExploreRows } from '@/widgets/explore/use-explore-rows';
import { WindowStatsCard } from '@/widgets/terminal/right-rail/window-stats-card';
import StatsAuditPanel from '@/widgets/coin/stats-audit-panel';
import type { PoolStats } from './use-stats-batch';

const live = vi.hoisted(() => ({ event: () => {}, call: vi.fn(), rankings: null as unknown }));
vi.mock('@/core/realtime/use-data-stream', () => ({
  useMarketTopics(topics: string[], options: { onEvent(): void }) {
    if (topics.length && (topics.every(topic => topic.startsWith('market.stats.')) || topics.every(topic => topic.startsWith('market.rankings.')))) live.event = options.onEvent;
  },
}));
vi.mock('./operations', () => ({ useOperations: () => live }));
vi.mock('./client', () => ({ useMarketClient: () => ({ config: { apiOrigin: wire.origin } }) }));
vi.mock('./use-rankings', () => ({ useRankings: () => ({ data: live.rankings ?? wire.v2Reads.responses.rankingsTrending.body }) }));
vi.mock('./pool-listings', () => ({ usePoolListings: () => ({}) }));
vi.mock('@/hooks/market/use-token-metadata', () => ({ useTokenMetadataBatch: () => ({}) }));
vi.mock('./use-pool-snapshot', () => ({ usePoolSnapshot: () => ({ isPending: false }) }));

function mount(children: React.ReactNode) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.useFakeTimers();
  const client = new QueryClient();
  const element = document.createElement('div');
  const root = createRoot(element);
  act(() => root.render(<QueryClientProvider client={client}>{children}</QueryClientProvider>));
  return { element, close() { act(() => root.unmount()); client.clear(); } };
}
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

it.each([404, 503, 'pending'])('shares one optional read and keeps stats on %s', async status => {
  const fetch = vi.fn(() => status === 'pending' ? new Promise<Response>(() => {}) : Promise.resolve(new Response(null, { status: Number(status) })));
  vi.stubGlobal('fetch', fetch);
  const stats = { ...wire.stats.body.data.stats, priceChangeBps24h: '1659', changeBaselineQuality: 'complete',
    priceChangeBps5m: '123', changeBaselineQuality5m: 'complete' } as PoolStats;
  const view = mount(<><WindowStatsCard stats={stats} /><StatsAuditPanel liveStats={stats} poolAddress={stats.poolAddress} /></>);
  try {
    await advance(3000);
    const panels = view.element.querySelectorAll('[aria-label="Window stats"],[data-coin-section="stats"]');
    expect(panels).toHaveLength(2);
    for (const panel of panels) {
      expect(panel.textContent).toContain('+16.59%');
      expect(panel.textContent).toContain('$147.28');
      act(() => panel.querySelector('button')!.click());
      expect(panel.textContent).toContain('+1.23%');
      expect([...panel.querySelectorAll('dd')].map(cell => cell.textContent)).toEqual(Array(panel.hasAttribute('data-coin-section') ? 6 : 4).fill('—'));
      expect(panel.textContent).not.toMatch(/unavailable|loading|error/i);
    }
    expect(fetch).toHaveBeenCalledTimes(1);
  } finally { view.close(); }
});

it('limits two ranked rows to one update per 150 ms through 50 stats frames', async () => {
  const reads: number[] = [];
  let revision = 0;
  live.call.mockImplementation(async () => {
    reads.push(Date.now());
    revision++;
    const batch = structuredClone(wire.v2Reads.responses.statsBatch.body);
    // Equal watermarks are duplicate projections, even if the figures differ.
    for (const [i, item] of batch.data.items.entries()) {
      item.watermark.projectionRevision = String(revision);
      Object.assign(item, { priceChangeBps24h: String((i ? -1 : 1) * revision * (revision % 2 ? 1 : -1)), changeBaselineQuality: 'complete' });
    }
    return batch;
  });
  function List() {
    const { rows } = useExploreRows('trending');
    return rows.map(row => <div key={row.poolAddress} data-pool={row.poolAddress}>{row.change24h}</div>);
  }
  const view = mount(<List />);
  try {
    await advance(10);
    const rows = [...view.element.children];
    expect(rows.map(row => row.getAttribute('data-pool'))).toEqual(wire.v2Reads.responses.rankingsTrending.body.data.snapshot.items.map(row => row.poolAddress));
    const changes = rows.map(() => [] as number[]);
    const observers = rows.map((row, i) => {
      const observer = new MutationObserver(() => changes[i].push(Date.now()));
      observer.observe(row, { subtree: true, characterData: true, childList: true });
      return observer;
    });
    reads.length = 0;
    for (let frame = 0; frame < 50; frame++) {
      live.event();
      await advance(20);
      expect([...view.element.children]).toEqual(rows);
    }
    expect(reads).toHaveLength(7);
    await advance(100);
    expect(reads).toHaveLength(8);
    expect(reads.slice(1).map((t, i) => t - reads[i])).toEqual(Array(7).fill(150));
    observers.forEach(observer => observer.disconnect());
    for (const times of changes) {
      expect(times).toHaveLength(8);
      for (let i = 1; i < times.length; i++) expect(times[i] - times[i - 1]).toBeGreaterThanOrEqual(150);
    }
  } finally { view.close(); }
});

it('keeps a large stats batch fallback within one second of a ranking frame', async () => {
  const originalRankings = live.rankings;
  const pools = Array.from({ length: 6 }, (_, index) => `0x${String(index + 1).padStart(40, '0')}`);
  live.rankings = {
    ...wire.v2Reads.responses.rankingsTrending.body,
    data: { snapshot: { ...wire.v2Reads.responses.rankingsTrending.body.data.snapshot, items: pools.map((poolAddress, rank) => ({ ...wire.v2Reads.responses.rankingsTrending.body.data.snapshot.items[rank % 2], poolAddress, rank: rank + 1 })) } },
  };
  const reads: number[] = [];
  live.call.mockImplementation(async () => {
    reads.push(Date.now());
    const batch = structuredClone(wire.v2Reads.responses.statsBatch.body);
    batch.data.items = pools.map((poolAddress, index) => ({ ...batch.data.items[index % batch.data.items.length], poolAddress }));
    return batch;
  });
  function List() {
    const { rows } = useExploreRows('trending');
    return <div data-count={pools.length}>{rows.map(row => <span key={row.poolAddress}>{row.mcap}</span>)}</div>;
  }
  const view = mount(<List />);
  try {
    await advance(10);
    reads.length = 0;
    live.event();
    await advance(999);
    expect(reads).toHaveLength(1);
    live.event();
    await advance(1);
    expect(reads.length).toBeGreaterThanOrEqual(2);
  } finally { view.close(); live.rankings = originalRankings; }
});
