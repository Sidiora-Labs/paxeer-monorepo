'use client';
import './coin-market.css';
import { useEffect, useState } from 'react';
import { Info, SlidersHorizontal } from 'lucide-react';
import { AvatarStack, Button, DropdownMenu, humanErrorText, SegmentedControl, Tooltip } from '@/ui/primitives';
import type { ChartFreshness, ChartMode } from '@/widgets/trading/udf-datafeed';
import { cn } from '@/lib/utils';
import { dataAsOfTime } from '@/core/market/platform-metrics';
import { CHART_INTERVALS, type ChartInterval } from './use-chart-settings';

export interface ChartMarkerActor { wallet: string; name: string; avatarUrl: string | null }

export interface ChartToolbarProps {
  interval: ChartInterval;
  onIntervalChange: (interval: ChartInterval) => void;
  mode: ChartMode;
  onModeChange: (mode: ChartMode) => void;
  /** Set when market cap cannot be charted; the toggle is disabled and the reason is shown. */
  mcapDisabledReason: string | null;
  markers: boolean;
  onMarkersChange: (enabled: boolean) => void;
  markerActors: readonly ChartMarkerActor[];
  freshness: ChartFreshness;
  /** The candle envelope answered quality `stale`: its source is behind, so the chart is not live. */
  stale?: boolean;
  noTrades?: boolean;
  waitingForFirstTrade?: boolean;
  onRetry: () => void;
  className?: string;
}

/** Oldest candle source time (watermark.observedAt) the toolbar still calls live. */
export const CHART_FRESHNESS_BOUND_MS = 120_000;

/**
 * The source time to show as "Data as of" when the chart data is not current: a stale envelope, or a
 * candle watermark older than CHART_FRESHNESS_BOUND_MS. Null while the data is current or its source
 * time is unknown.
 */
export function chartDataAsOf(freshness: Pick<ChartFreshness, 'sourceObservedAt'>, stale: boolean, now: number): string | null {
  const iso = freshness.sourceObservedAt;
  if (!iso || dataAsOfTime(iso) === null) return null;
  return stale || now - Date.parse(iso) > CHART_FRESHNESS_BOUND_MS ? iso : null;
}

/** Re-render while live so an aging watermark stops reading as live without a new update. */
function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(timer);
  }, [active]);
  return now;
}

export function freshnessLabel(status: ChartFreshness['connectionStatus']): string {
  switch (status) {
    case 'live': return 'Live';
    case 'offline': return 'Updates paused';
    case 'connecting':
    case 'snapshotting':
    case 'replaying': return 'Syncing...';
    case 'closed': return 'Chart closed';
    default: return 'May be out of date';
  }
}

export function ChartToolbar({ interval, onIntervalChange, mode, onModeChange, mcapDisabledReason, markers, onMarkersChange, markerActors, freshness, stale = false, noTrades, waitingForFirstTrade, onRetry, className }: ChartToolbarProps) {
  const primary = CHART_INTERVALS.filter(option => option.primary);
  const secondary = CHART_INTERVALS.filter(option => !option.primary);
  const activeSecondary = secondary.find(option => option.value === interval);
  const segments = [...primary, ...(activeSecondary ? [activeSecondary] : [])].map(option => ({ value: option.value, label: option.label, ariaLabel: option.description }));
  const mcapDisabled = mcapDisabledReason !== null;
  const connected = !waitingForFirstTrade && freshness.connectionStatus === 'live';
  const now = useNow(connected);
  const waitingForTrades = waitingForFirstTrade || (noTrades && (freshness.connectionStatus === 'connecting' || freshness.connectionStatus === 'snapshotting' || freshness.connectionStatus === 'replaying'));
  // "Live" rests on the age of the data, not only on the connection: old or stale data shows its source time.
  const asOf = !waitingForTrades && freshness.connectionStatus !== 'closed' ? chartDataAsOf(freshness, stale, now) : null;
  const live = connected && asOf === null;
  const canRetry = !waitingForTrades && !connected && freshness.connectionStatus !== 'closed';
  const block = freshness.lastSourceHeight !== null ? `Last update at block ${freshness.lastSourceHeight}` : null;

  return (
    <div data-chart-toolbar className={cn('coin-chart-toolbar relative flex min-h-11 min-w-0 flex-nowrap items-center gap-3 overflow-x-auto whitespace-nowrap bg-canvas px-3 py-2', className)}>
      <div className="flex shrink-0 flex-nowrap items-center gap-1">
        <SegmentedControl label="Candle interval" options={segments} value={interval} onChange={onIntervalChange} shape="sm" />
      </div>

      <div className="flex shrink-0 flex-nowrap items-center gap-1">
        <SegmentedControl<ChartMode>
          label="Chart value"
          options={[{ value: 'price', label: 'Price' }, { value: 'mcap', label: 'MCap', disabled: mcapDisabled }]}
          value={mode}
          onChange={onModeChange}
          shape="sm"
        />
        {mcapDisabled ? (
          <Tooltip content={mcapDisabledReason}>
            <span tabIndex={0} role="img" aria-label={`Market cap not available yet: ${mcapDisabledReason}`} className="inline-flex size-control-height-sm items-center justify-center rounded-sm text-text-faint hover:text-text">
              <Info aria-hidden="true" className="size-icon-sm" />
            </span>
          </Tooltip>
        ) : null}
      </div>

      <DropdownMenu
        label="Chart options"
        trigger={<SlidersHorizontal aria-hidden="true" className="size-icon-md" />}
        size="sm"
        align="end"
        className="shrink-0"
        items={[
          ...secondary.map(option => ({ id: option.value, group: 'More intervals', label: `${option.label} (${option.description})`, selected: option.value === interval, onSelect: () => onIntervalChange(option.value) })),
          { id: 'markers', group: 'Trade markers', label: markers ? 'Hide trade markers' : 'Show trade markers', selected: markers, onSelect: () => onMarkersChange(!markers) },
          { id: 'currency', group: 'Currency', label: 'USDL', selected: true },
        ]}
      />
      {markers && markerActors.length > 0 ? <AvatarStack items={markerActors.map(actor => ({ src: actor.avatarUrl, name: actor.name }))} size="xs" max={5} surface={1} label={`${markerActors.length} ${markerActors.length === 1 ? 'trader' : 'traders'} marked on the chart`} /> : null}

      <div role="status" aria-live="polite" className="ml-auto flex min-w-0 items-center gap-2 text-xs text-text-faint">
        <span className={cn('inline-flex shrink-0 items-center gap-1.5', live && 'text-success')}>
          <span aria-hidden="true" className={cn('size-1.5 rounded-pill', live ? 'bg-success' : !waitingForTrades && freshness.connectionStatus === 'offline' ? 'bg-danger' : 'bg-text-faint')} />
          {waitingForTrades ? 'Waiting for trades' : asOf !== null ? (
            <span data-freshness-label className="text-text-muted">Data as of <time dateTime={asOf}>{dataAsOfTime(asOf)}</time></span>
          ) : (
            <span data-freshness-label>{freshnessLabel(freshness.connectionStatus)}</span>
          )}
        </span>
        {block !== null ? <span data-numeric title={block} className="hidden min-w-0 truncate tabular-nums sm:block">{block}</span> : null}
        {!waitingForTrades && freshness.lagReason ? <span className="sr-only">{humanErrorText(freshness.lagReason, 'Live updates are paused')}</span> : null}
        <Button variant="ghost" size="sm" className={cn('shrink-0', !canRetry && 'invisible')} onClick={onRetry} inert={!canRetry} aria-hidden={!canRetry}>Try again</Button>
      </div>
    </div>
  );
}
