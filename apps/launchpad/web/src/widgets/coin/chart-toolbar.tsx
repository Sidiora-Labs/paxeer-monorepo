'use client';
import './coin-market.css';
import { createContext, useContext } from 'react';
import { Info, SlidersHorizontal } from 'lucide-react';
import { AvatarStack, Button, DropdownMenu, humanErrorText, SegmentedControl, Tooltip } from '@/ui/primitives';
import type { ChartFreshness, ChartMode } from '@/widgets/trading/udf-datafeed';
import { cn } from '@/lib/utils';
import { dataAsOfTime } from '@/core/market/platform-metrics';
import { CHART_INTERVALS, type ChartInterval } from './use-chart-settings';

// A host with a shared trades session can compare candle progress to the pair's newest fill.
// An old candle on a quiet pair is not evidence of lag.
export const ChartTradeHeight = createContext<string | null | undefined>(undefined);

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
  /** The pool's envelope answered quality `stale`: the canonical source is behind, so the chart is not live. */
  stale?: boolean;
  /** The chain time that stale envelope stands at (the pool snapshot watermark's observedAt), shown as "Data as of". */
  staleSourceTime?: string | null;
  noTrades?: boolean;
  waitingForFirstTrade?: boolean;
  onRetry: () => void;
  className?: string;
}

/**
 * The source time to show as "Data as of": the chain time the pool's stale envelope stands at, only
 * while the service answers stale and that time is a valid instant. Null otherwise. The candle
 * watermark is not consulted: it stands at the newest trade, which is old for a quiet coin.
 */
export function chartDataAsOf(stale: boolean, staleSourceTime: string | null | undefined): string | null {
  if (!stale || !staleSourceTime || dataAsOfTime(staleSourceTime) === null) return null;
  return staleSourceTime;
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

export function ChartToolbar({ interval, onIntervalChange, mode, onModeChange, mcapDisabledReason, markers, onMarkersChange, markerActors, freshness, stale = false, staleSourceTime = null, noTrades, waitingForFirstTrade, onRetry, className }: ChartToolbarProps) {
  const primary = CHART_INTERVALS.filter(option => option.primary);
  const secondary = CHART_INTERVALS.filter(option => !option.primary);
  const activeSecondary = secondary.find(option => option.value === interval);
  const segments = [...primary, ...(activeSecondary ? [activeSecondary] : [])].map(option => ({ value: option.value, label: option.label, ariaLabel: option.description }));
  const mcapDisabled = mcapDisabledReason !== null;
  // Only the service says the data is not current: a stale pool envelope shows the chain time it stands at,
  // also while the feed waits for trades (the candle history was refused as late, so none arrived).
  const asOf = freshness.connectionStatus !== 'closed' ? chartDataAsOf(stale, staleSourceTime) : null;
  const syncing = freshness.connectionStatus === 'connecting' || freshness.connectionStatus === 'snapshotting' || freshness.connectionStatus === 'replaying';
  // "Waiting for trades" is for a coin with no trade yet on a current source.
  const waitingForTrades = asOf === null && (waitingForFirstTrade || (noTrades && syncing));
  const tradeHeight = useContext(ChartTradeHeight);
  const behind = tradeHeight != null && freshness.lastSourceHeight !== null &&
    BigInt(freshness.lastSourceHeight) < BigInt(tradeHeight);
  // A stream handshake can outlast the history read. Don't report a failure or claim
  // a live connection while the chart has no evidence of lag.
  const quiet = tradeHeight !== undefined && syncing && !stale && !behind && !freshness.lagReason && !waitingForTrades;
  const streamLive = freshness.connectionStatus === 'live';
  const live = !waitingForTrades && streamLive && asOf === null;
  // The retry follows the connection: offered while the stream is not live, unless the chart is closed or waits for a first trade.
  const canRetry = !quiet && !waitingForTrades && !streamLive && freshness.connectionStatus !== 'closed';

  // The disabled MCap explanation adds one more touch target beside the retry.
  const compactRetry = mcapDisabled && canRetry;

  return (
    <div data-chart-toolbar className={cn('coin-chart-toolbar relative flex min-h-11 min-w-0 flex-wrap items-center gap-x-3 gap-y-1 bg-canvas px-3 py-2 max-sm:gap-1 max-sm:px-1 max-sm:py-0 max-sm:[&_[role=radio]]:px-1', compactRetry && 'max-xs:gap-x-0 max-xs:px-0 max-xs:[&_[role=radio]]:px-0', className)}>
      <div data-chart-controls className="max-sm:contents flex min-w-0 max-w-full flex-wrap items-center gap-x-3 gap-y-1 whitespace-nowrap *:shrink-0">
        <div className="flex basis-full items-center justify-between gap-1 sm:contents">
          <SegmentedControl className="shrink-0" label="Candle interval" options={segments} value={interval} onChange={onIntervalChange} shape="sm" />
          {markers && markerActors.length > 0 ? <AvatarStack className="min-w-0 sm:order-last max-sm:[&>*:not(:last-child)]:min-w-0" items={markerActors.map(actor => ({ src: actor.avatarUrl, name: actor.name }))} size="xs" max={5} surface={1} label={`${markerActors.length} ${markerActors.length === 1 ? 'trader' : 'traders'} marked on the chart`} /> : null}
        </div>

        <div className="flex shrink-0 flex-nowrap items-center gap-1 max-xs:gap-0">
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
      </div>

      {/*
        On phones the controls share the outer flex lines. Intervals take the first line,
        leaving the status to fill the space beside the value toggle and options on the second.
      */}
      <div role="status" aria-live="polite" className="flex min-w-0 shrink! grow basis-[min-content] max-sm:basis-0 max-md:gap-1 max-md:whitespace-normal flex-nowrap items-center justify-end gap-2 whitespace-nowrap text-xs text-text-faint">
        {!quiet ? <span className={cn('inline-flex shrink-0 items-center gap-1.5 max-md:shrink max-md:gap-1 max-md:leading-tight', compactRetry && 'max-xs:leading-3', live && 'text-success')}>
          <span aria-hidden="true" className={cn('size-1.5 shrink-0 rounded-pill', live ? 'bg-success' : !waitingForTrades && freshness.connectionStatus === 'offline' ? 'bg-danger' : 'bg-text-faint')} />
          {waitingForTrades ? 'Waiting for trades' : asOf !== null ? (
            <span data-freshness-label className="text-text-muted">Data as of <time dateTime={asOf}>{dataAsOfTime(asOf)}</time></span>
          ) : (
            <span data-freshness-label>{freshnessLabel(freshness.connectionStatus)}</span>
          )}
        </span> : null}
        {freshness.lastSourceHeight !== null ? (
          <span className="hidden w-0 min-w-0 max-w-fit grow sm:flex sm:max-md:basis-1/4">
            <span data-numeric title={`Last update at block ${freshness.lastSourceHeight}`} className="hidden min-w-0 truncate tabular-nums xl:inline">Last update at block {freshness.lastSourceHeight}</span>
            <span data-numeric title={`Last update at block ${freshness.lastSourceHeight}`} className="hidden min-w-0 truncate tabular-nums sm:inline xl:hidden">Block {freshness.lastSourceHeight}</span>
          </span>
        ) : null}
        {!waitingForTrades && freshness.lagReason ? <span className="sr-only">{humanErrorText(freshness.lagReason, 'Live updates are paused')}</span> : null}
        {/* Not offered, the retry keeps its element but takes no room; offered, it keeps its full label. */}
        <Button variant="ghost" size="sm" onClick={onRetry} inert={!canRetry} aria-hidden={!canRetry} className={cn('max-w-none shrink-0 max-md:px-1 max-md:text-xs', compactRetry && 'max-xs:w-11 max-xs:px-0 max-xs:*:whitespace-normal', !canRetry && 'invisible hidden')}>Try again</Button>
      </div>
    </div>
  );
}
