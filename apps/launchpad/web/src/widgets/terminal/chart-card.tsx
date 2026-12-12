'use client';
import { launchpadGeometry, surfaceSpacing } from '@/app/presentation-tokens';
import { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { useOptionalTerminalLive } from './live-context';
import TvChart from '@/widgets/trading/tv-chart';
import { Maximize2, Minimize2 } from 'lucide-react';
import PremiumErrorBoundary from '@/ui/common/error-boundary';
import { IconButton, Skeleton } from '@/ui/primitives';
import { cn } from '@/lib/utils';
import { usePoolSnapshot } from '@/core/market/use-pool-snapshot';
import { ChartTradeHeight } from '@/widgets/coin/chart-toolbar';
import { CHART_MAX_HEIGHT } from '@/widgets/coin/use-chart-settings';

export default function TerminalChartCard({ poolAddress }: { poolAddress: string }) {
  const cardRef = useRef<HTMLElement>(null);
  const snapshot = usePoolSnapshot(poolAddress);

  const [fullscreen, setFullscreen] = useState(false);
  const [viewportHeight, setViewportHeight] = useState<number | null>(null);
  const pool = snapshot.data?.pool.poolAddress ?? poolAddress;
  const live = useOptionalTerminalLive(pool);
  const symbol = snapshot.data?.metadata?.displaySymbol ?? snapshot.data?.token?.symbol;

  useEffect(() => {
    const sync = () => {
      const active = document.fullscreenElement !== null && document.fullscreenElement === cardRef.current;
      setFullscreen(active);
      setViewportHeight(active ? window.innerHeight : null);
    };
    document.addEventListener('fullscreenchange', sync);
    window.addEventListener('resize', sync);
    return () => { document.removeEventListener('fullscreenchange', sync); window.removeEventListener('resize', sync); };
  }, []);

  const toggleFullscreen = useCallback(() => {
    const card = cardRef.current;
    if (!card) return;
    if (document.fullscreenElement === card) void document.exitFullscreen().catch(() => undefined);
    else if (typeof card.requestFullscreen === 'function') void card.requestFullscreen().catch(() => undefined);
  }, []);

  const height = fullscreen && viewportHeight !== null ? Math.min(CHART_MAX_HEIGHT, Math.max(0, viewportHeight - launchpadGeometry.chart.fullscreenChrome)) : undefined;

  return (
    <section ref={cardRef} aria-label="Chart" className={cn('relative flex min-w-0 shrink-0 flex-col overflow-hidden bg-canvas', fullscreen && 'h-screen w-screen rounded-none')}>
      <div className="min-w-0 flex-1 [&_[data-chart-toolbar]]:pr-16">
        <PremiumErrorBoundary area="Terminal chart">
          <Suspense fallback={<Skeleton variant="block" height={surfaceSpacing(95)} label="price chart" />}>
            {pool ? (
              <ChartTradeHeight.Provider value={live?.state.rows[0]?.position.height ?? snapshot.data?.stats?.sourceUpperPosition?.height ?? null}>
                <TvChart
                  market={live?.session}
                  poolAddress={pool}
                  symbol={symbol}
                  height={height}
                  stale={snapshot.data?.quality === 'stale'}
                  staleSourceTime={snapshot.data?.watermark?.observedAt ?? snapshot.data?.stats?.watermark.observedAt}
                />
              </ChartTradeHeight.Provider>
            ) : snapshot.isPending ? (
              <Skeleton variant="block" height={surfaceSpacing(95)} label="price chart" />
            ) : (
              <p role="status" className="p-4 text-sm text-text-muted">The chart can&apos;t load yet. Try again in a moment.</p>
            )}
          </Suspense>
        </PremiumErrorBoundary>
      </div>
      <div className="absolute right-3 top-2">
        <IconButton
          label={fullscreen ? 'Exit fullscreen chart' : 'Fullscreen chart'}
          pressed={fullscreen}
          icon={fullscreen ? <Minimize2 /> : <Maximize2 />}
          size="sm"
          className="size-6"
          onClick={toggleFullscreen}
        />
      </div>
    </section>
  );
}
