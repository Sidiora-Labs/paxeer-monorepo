'use client';
import { launchpadGeometry } from '@/app/presentation-tokens';
import { Sparkline, UnavailableState } from '@/ui/primitives';
import { useSparkline } from '@/core/market/use-sparkline';
import { toUnsupported } from '@/core/market/unsupported';
import { cn } from '@/lib/utils';

export interface StreamSparklineProps {
  poolAddress: string;
  /**
   * `overlay`: 90x30 decorative mark on a thumbnail. `hero`: 460x120 chart scaled to its container.
   * `panel`: 290x80 line without axes for the live hero's side panel, narrowed to its container when that is smaller.
   */
  variant?: 'overlay' | 'hero' | 'panel';
  className?: string;
}

const sizes = { ...launchpadGeometry.streamSparkline, panel: { width: 290, height: 80 } };

/** 24 x 1h closes for the stream's pool through IF_CANDLES (shared useSparkline cache). */
export function StreamSparkline({ poolAddress, variant = 'overlay', className }: StreamSparklineProps) {
  const query = useSparkline(poolAddress);
  const { width, height } = sizes[variant];
  const decorative = variant === 'overlay';
  const sizing = variant === 'hero' ? 'h-auto w-full' : variant === 'panel' ? 'max-w-full' : undefined;

  if (query.isPending) return <Sparkline data={[]} width={width} height={height} loading className={cn(sizing, className)} />;
  if (query.isError && !query.data) {
    if (decorative) return null;
    const marker = toUnsupported('IF_CANDLES', query.error);
    return (
      <UnavailableState
        variant="inline"
        title="Price chart"
        operation="IF_CANDLES"
        status={marker?.status ?? null}
        message={marker?.message ?? query.error.message}
        error={query.error}
        onRetry={() => { void query.refetch(); }}
        className={className}
      />
    );
  }
  return (
    <span className={className}>
      {query.isError ? <span role="status" className="text-xs text-text-faint">Prices may be out of date</span> : null}
      <Sparkline
        data={query.data?.closes ?? []}
        width={width}
        height={height}
        label="24h price"
        decorative={decorative}
        className={cn(sizing, className)}
      />
    </span>
  );
}
