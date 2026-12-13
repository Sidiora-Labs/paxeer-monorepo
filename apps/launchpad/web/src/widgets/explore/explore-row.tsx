'use client';
import { surfaceSpacing } from '@/app/presentation-tokens';

import { displayCoinText } from '@/utils/coin-text';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { Check, Copy, Star } from 'lucide-react';
import { cn } from '@/lib/utils';
import { MarketReadNotice } from '@/core/market/read-notice';
import { useSparkline } from '@/core/market/use-sparkline';
import { AgeChip, ProgressBar, Sparkline } from '@/ui/primitives';
import type { ChangeWindow, StatValue } from '@/core/market/pool-stats-display';
import { StatChange, StatDash } from '@/ui/shared/stat-value';
import { formatCompactUsd, formatCount } from '@/utils/format';
import { columnSpecs, densityRowClass, useColumnOrder, type ColumnId, type ColumnVisibility, type Density, type OptionalColumn } from './column-settings';
import type { ExploreRow as ExploreRowData } from './use-explore-rows';
import { useVisible } from './use-visible';
import { CoinIdentity } from './coin-identity';

export const athUnavailableReason = 'All-time high is unavailable in this list';

/** The coin column stays put while the other columns scroll sideways under it. */
export const stickyCoinCell = 'sticky left-0 z-20 bg-surface-1 md:static md:z-auto md:bg-transparent';

export function visibleColumns(columns: ColumnVisibility): ColumnId[] {
  return columnSpecs.filter(spec => !(spec.id in columns) || columns[spec.id as OptionalColumn]).map(spec => spec.id);
}

function alignClass(align: 'left' | 'right' | 'center'): string {
  return align === 'right' ? 'text-right' : align === 'center' ? 'text-center' : 'text-left';
}

interface StarButtonProps {
  name: string;
  starred: boolean;
  onToggle: () => void;
  className?: string;
}

function StarButton({ name, starred, onToggle, className }: StarButtonProps) {
  return (
    <button
      type="button"
      aria-pressed={starred}
      aria-label={starred ? `Remove ${name} from watchlist` : `Add ${name} to watchlist`}
      onClick={event => { event.preventDefault(); event.stopPropagation(); onToggle(); }}
      className={cn(
        'relative z-10 inline-flex size-control-height-sm shrink-0 items-center justify-center rounded-sm transition-colors duration-fast hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-focus',
        starred ? 'text-accent' : 'text-text-faint hover:text-text',
        className,
      )}
    >
      <Star aria-hidden="true" className={cn('size-icon-sm', starred && 'fill-current')} />
    </button>
  );
}

/* The reference graph box: about 110 x 40 px. */
const graphSize = { width: 110, height: 40 } as const;

export interface GraphCellProps {
  closes: number[];
  startPrice?: number | null;
  /** The graph always spans 24 hours, independently of the sortable period. */
  change: StatValue<number>;
  loading?: boolean;
  label?: string;
}

/** The sparkline with a soft fill in the period's gain or loss colour; with no trades one flat muted line. */
export function GraphCell({ closes, startPrice, change, loading = false, label = '24h price' }: GraphCellProps) {
  if (loading) return <Sparkline data={[]} loading label={label} {...graphSize} />;
  const points = startPrice == null ? closes : [startPrice, ...closes];
  if (change.value !== null && (points.length < 2 || Math.sign(points[points.length - 1] - points[0]) !== Math.sign(change.value))) return null;
  if (points.length < 2) {
    return (
      <svg role="img" aria-label={`${label}, no trades yet`} style={graphSize} viewBox={`0 0 ${graphSize.width} ${graphSize.height}`} preserveAspectRatio="none" className="shrink-0 overflow-visible">
        <line x1={0} x2={graphSize.width} y1={graphSize.height / 2} y2={graphSize.height / 2} className="stroke-text-faint" style={{ strokeWidth: 'var(--sl-chart-stroke)' }} vectorEffect="non-scaling-stroke" />
      </svg>
    );
  }
  const direction = change.value === null || change.value === 0 ? 'auto' : change.value > 0 ? 'up' : 'down';
  return <Sparkline data={points} direction={direction} label={label} {...graphSize} />;
}

export interface AthCellProps {
  /** Share of the all-time-high market cap the coin is at now, 0-100; null while it is not tracked. */
  share: number | null;
  value: number | null;
}

/** How near the coin is to its all-time high (a short bar) and the figure; a dash when unavailable. */
export function AthCell({ share, value }: AthCellProps) {
  if (share === null || value === null) {
    return <StatDash subject="ATH" reason={athUnavailableReason} align="start" />;
  }
  return (
    <span className="inline-flex items-center gap-2">
      <ProgressBar value={share} size={4} label="share of all-time-high market cap" width={surfaceSpacing(10)} />
      <span data-numeric className="text-base font-semibold tabular-nums text-text">{formatCompactUsd(value)}</span>
    </span>
  );
}

function CopyAddress({ address, name }: { address: string; name: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(timer);
  }, [copied]);
  return (
    <button
      type="button"
      aria-label={copied ? `${name} address copied` : `Copy ${name} address`}
      title={copied ? 'Copied' : 'Copy address'}
      onClick={event => {
        event.preventDefault();
        event.stopPropagation();
        void navigator.clipboard?.writeText(address).then(() => setCopied(true), () => setCopied(false));
      }}
      className="relative z-10 hidden size-5 shrink-0 self-start items-center justify-center rounded-xs text-text-faint md:inline-flex transition-colors duration-fast hover:text-text focus-visible:outline-2 focus-visible:outline-focus"
    >
      {copied ? <Check aria-hidden="true" className="size-3.5" /> : <Copy aria-hidden="true" className="size-3.5" />}
    </button>
  );
}

interface CoinCellProps {
  row: ExploreRowData;
}

/**
 * One link over avatar, name and ticker (the touch target on a phone is the whole block, not the name's line), then the copy control.
 * The name is plain text of its own line height, so the two lines stay one centred block in the row.
 * Up to 834 px the cell keeps the block size the waiting rows reserve there (a touch target plus a ticker line).
 * Fixed width below xl so long names truncate and the table scrolls instead.
 */
function CoinCell({ row }: CoinCellProps) {
  const address = row.tokenAddress ?? row.poolAddress;
  row = { ...row, name: displayCoinText(row.name, address), symbol: displayCoinText(row.symbol, address) };
  return (
    <div className="flex max-sm:w-30 w-40 min-w-0 items-center gap-1 [@media(max-width:834px)]:min-h-[calc(var(--sl-touch-target-min)+var(--sl-leading-xs))] md:w-60 xl:w-auto xl:min-w-60">
      <Link prefetch={false}
        href={row.href}
        className="flex min-w-0 items-center text-text after:absolute after:inset-0 after:content-[''] focus-visible:outline-2 focus-visible:outline-focus"
      >
        <CoinIdentity image={row.image} name={row.name} symbol={row.symbol} stage={row.stage} avatarClassName="size-control-height-md text-xs"
          linesClassName="flex flex-col gap-0.5 md:gap-0" tickerHidden>
          <span data-coin-name="" title={row.name} className="block truncate text-base font-semibold text-text">
            <span className="sr-only">Rank {row.rank}, </span>
            {row.name}
            <span className="sr-only">{row.mcap === null ? ', no market cap yet' : `, market cap ${formatCompactUsd(row.mcapRaw, { raw: true, compact: true })}`}</span>
          </span>
        </CoinIdentity>
      </Link>
      <CopyAddress address={address} name={row.name} />
    </div>
  );
}

/** Why a period figure is a dash: only the 24h window serves volume, traders and trades. */
export function periodUnservedReason(subject: string, period: ChangeWindow): string {
  return `${period} ${subject} isn't served yet, only 24h`;
}

function PeriodCount({ value, subject, period, format }: { value: number | null; subject: string; period: ChangeWindow; format: (value: number | null) => string }) {
  if (period !== '24h') return <StatDash reason={periodUnservedReason(subject.toLowerCase(), period)} subject={`${subject} ${period}`} />;
  return <span data-numeric className={cn('text-base tabular-nums', value === null ? 'text-text-faint' : 'text-text')}>{format(value)}</span>;
}

export interface ExploreRowProps {
  row: ExploreRowData;
  columns: ColumnVisibility;
  density: Density;
  starred: boolean;
  onToggleStar: (poolAddress: string) => void;
  /** Statistics window of the period columns. */
  period?: ChangeWindow;
}

export function ExploreRow({ row, columns, density, starred, onToggleStar, period = '24h' }: ExploreRowProps) {
  const ref = useRef<HTMLTableRowElement | null>(null);
  const visible = useVisible(ref);
  const sparkline = useSparkline(visible && columns.graph ? row.poolAddress : null);
  const change = row.changes[period];
  const specs = useColumnOrder();

  const cells: Partial<Record<ColumnId, ReactNode>> = {
    coin: <CoinCell row={row} />,
    graph: sparkline.status === 'pending'
      ? <GraphCell closes={[]} change={row.changes['24h']} loading />
      : <span className="inline-flex items-center"><GraphCell closes={sparkline.data?.closes ?? []} startPrice={sparkline.data?.startPrice} change={row.changes['24h']} /><MarketReadNotice title="Price chart" failed={sparkline.isError} retained={sparkline.data !== undefined} error={sparkline.error} onRetry={() => { void sparkline.refetch(); }} /></span>,
    mcap: row.mcap === null
      ? <StatDash reason={row.mcapReason ?? 'No market cap yet'} subject="Market cap" />
      : <span data-numeric title={row.circulatingMcapRaw ? `Circulating market cap ${formatCompactUsd(row.circulatingMcapRaw, { raw: true, compact: true })}` : undefined} className="text-base font-semibold tabular-nums text-text">{formatCompactUsd(row.mcapRaw, { raw: true, compact: true })}</span>,
    change: <StatChange change={change} variant="text" size="md" decimals={1} className="font-semibold" />,
    ath: <AthCell share={null} value={null} />,
    age: <AgeChip iso={row.createdAtMs} className="text-sm text-text-muted" />,
    volume: <PeriodCount value={row.volume24h} subject="Volume" period={period} format={value => formatCompactUsd(value)} />,
    traders: <PeriodCount value={row.traders} subject="Traders" period={period} format={formatCount} />,
    txns: <PeriodCount value={row.txns} subject="Trades" period={period} format={formatCount} />,
    star: <StarButton name={displayCoinText(row.name, row.tokenAddress ?? row.poolAddress)} starred={starred} onToggle={() => onToggleStar(row.poolAddress)} />,
  };

  return (
    // WebKit ignores relative positioning on a table row for the stretched link.
    // A zero translation gives each desktop row its own containing block.
    <tr ref={ref} className={cn('relative md:[transform:translate(0)] border-b border-surface-3 transition-colors duration-fast last:border-b-0 hover:bg-surface-hover', densityRowClass[density])}>
      {specs.map(spec => {
        if (spec.id in columns && !columns[spec.id as OptionalColumn]) return null;
        return (
          <td
            key={spec.id}
            data-numeric={spec.align === 'right' || undefined}
            className={cn('px-3 align-middle whitespace-nowrap', alignClass(spec.align), spec.id === 'graph' && 'max-sm:pl-5', spec.align === 'right' && 'max-sm:px-2', spec.responsive, spec.id === 'coin' && stickyCoinCell)}
          >
            {cells[spec.id]}
          </td>
        );
      })}
    </tr>
  );
}
