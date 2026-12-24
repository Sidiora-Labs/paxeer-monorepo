// @vitest-environment jsdom
/**
 * The coin page hands the pool snapshot's staleness to the chart: the envelope quality and the chain
 * time it stands at (the snapshot watermark's observedAt, the time the coin header shows). The market
 * frames around the chart are stubbed; only what the layout passes to TvChart is under test.
 * The layout reads the on-chain registry through React Query once pool detail misses, so it mounts
 * under a query client, and the registry reader is the stub below: no network is ever asked.
 */
import React, { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PoolRegistryReader, PoolSnapshot } from '@/core/market/pool-resolver';
import type { TvChartProps } from './tv-chart';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const pool = '0xce20da50f92d21d8bee497910c782e9aa25b6263';
const token = '0x1111111111111111111111111111111111111111';
let snapshot: PoolSnapshot | undefined;
const charts: TvChartProps[] = [];
// The registry fallback runs only after a pool detail miss; these snapshots never miss, so it must stay unasked.
const registry = vi.fn<PoolRegistryReader>(async () => null);

vi.mock('@/core/market/use-pool-snapshot', () => ({ usePoolSnapshot: () => ({ isPending: false, isError: false, data: snapshot, error: null, refetch: async () => {} }) }));
vi.mock('@/page-modules/token/market-session-context', () => ({
  useMarketLive: () => ({ session: { start: async () => {}, getStatsBase: () => undefined, getProjectionOverlays: () => [] }, state: { price: null, stats: null, stream: 'live', error: null, noTradesYet: false }, freshness: 'live', now: Date.now() }),
}));
vi.mock('./tv-chart', () => ({ default: (props: TvChartProps) => { charts.push(props); return <section aria-label="Price chart" />; } }));
vi.mock('./mobile-trade-drawer', () => ({ default: () => null }));
vi.mock('@/widgets/social/hot-callouts-panel', () => ({ HotCalloutsPanel: () => null }));
vi.mock('@/widgets/coin/token-header', () => ({ default: () => null }));
vi.mock('@/widgets/coin/freshness-notice', () => ({ default: () => null }));
vi.mock('@/widgets/coin/stats-audit-panel', () => ({ default: () => null }));
vi.mock('@/widgets/coin/pool-info-card', () => ({ default: () => null }));
vi.mock('@/widgets/coin/creator-card', () => ({ default: () => null }));
vi.mock('@/widgets/coin/mc-ath-card', () => ({ default: () => null }));
vi.mock('@/widgets/coin/creator-rewards-card', () => ({ default: () => null }));
vi.mock('@/widgets/holder-rewards/chain-revenue', () => ({ default: () => null }));
vi.mock('@/widgets/coin/coin-tabs', () => ({ default: () => null }));
vi.mock('@/features/metadata-media/viewer', () => ({ MetadataViewer: ({ tradePanel }: { tradePanel: React.ReactNode }) => <>{tradePanel}</> }));
vi.mock('./token-description', () => ({ default: () => null }));
vi.mock('./trade-panel', () => ({ default: () => null }));
vi.mock('./live-stream', () => ({ default: () => null }));

const { createRoot } = await import('react-dom/client');
const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query');
const { default: TokenMarketLayout } = await import('./token-market-layout');

afterEach(() => { document.body.innerHTML = ''; charts.length = 0; registry.mockClear(); });

function snapshotWith(quality: PoolSnapshot['quality'], envelopeObservedAt: string | null, statsObservedAt: string | null): PoolSnapshot {
  const watermark = (observedAt: string) => ({ observedAt, integrity: 'verified' }) as unknown as NonNullable<PoolSnapshot['watermark']>;
  return {
    pool: { chainId: '125', poolAddress: pool, tokenAddress: token },
    token: null, metadata: null,
    stats: statsObservedAt === null ? null : ({ watermark: watermark(statsObservedAt), holderCount: null } as unknown as NonNullable<PoolSnapshot['stats']>),
    creator: null, createdAt: null, generatedAt: '2026-10-12T16:00:00.000Z', resolvedBy: 'detail',
    unavailable: { stats: null, metadata: null, registry: null },
    quality, watermark: envelopeObservedAt === null ? null : watermark(envelopeObservedAt),
  };
}

async function renderChart(next: PoolSnapshot | undefined): Promise<TvChartProps> {
  snapshot = next;
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => root.render(<QueryClientProvider client={client}><TokenMarketLayout poolAddress={pool} registry={registry} /></QueryClientProvider>));
  const props = charts.at(-1);
  act(() => root.unmount());
  client.clear();
  expect(props).toBeDefined();
  expect(registry).not.toHaveBeenCalled();
  return props!;
}

async function coinPagePassesSnapshotStalenessToChart() {
  const sourceTime = '2026-10-12T15:00:00.000Z';
  // Stale envelope: the chart gets the quality and the chain time the envelope stands at.
  const stale = await renderChart(snapshotWith('stale', sourceTime, sourceTime));
  expect(stale.poolAddress).toBe(pool);
  expect(stale.stale).toBe(true);
  expect(stale.staleSourceTime).toBe(sourceTime);
  // The envelope watermark is the source time; the stats watermark stands in when the envelope has none.
  expect((await renderChart(snapshotWith('stale', sourceTime, '2026-10-12T14:00:00.000Z'))).staleSourceTime).toBe(sourceTime);
  expect((await renderChart(snapshotWith('stale', null, sourceTime))).staleSourceTime).toBe(sourceTime);
  // A stale envelope with no watermark at all: stale, no source time.
  const unknown = await renderChart(snapshotWith('stale', null, null));
  expect(unknown.stale).toBe(true);
  expect(unknown.staleSourceTime ?? null).toBeNull();
  // A current envelope never makes the chart stale.
  for (const quality of ['complete', 'partial', null, undefined] as const) {
    expect((await renderChart(snapshotWith(quality, sourceTime, sourceTime))).stale).toBe(false);
  }
  // No snapshot yet (it failed; the chart renders for the URL pool): not stale, no source time.
  const none = await renderChart(undefined);
  expect(none.stale).toBe(false);
  expect(none.staleSourceTime ?? null).toBeNull();
}

describe('coin page chart staleness', () => {
  it(coinPagePassesSnapshotStalenessToChart.name, coinPagePassesSnapshotStalenessToChart);
});
