'use client';

import type { ReactNode } from 'react';
import {
  ArrowDown,
  ArrowLeftRight,
  ArrowUp,
  BarChart3,
  ChevronRight,
  Coins,
  Cpu,
  ExternalLink,
  Globe,
  Rocket,
  Route,
} from 'lucide-react';
import { EmptyState, IconDisc, Notice, RegionState, Skeleton, TokenLogo } from '@/components/ui';
import { cn } from '@/lib/cn';
import { formatCompactUsd, formatPrice } from '@/lib/format';
import type { SurfaceId } from '@/surfaces/routes';
import { appLeavesWallet, type DiscoverApp } from './discoverApps';
import { browserConfigured } from '@/widgets/browser/openInBrowser';
import type { DiscoverRow } from './discoverRows';
import {
  changeText,
  DISCOVER_TOKEN_WORDING,
  updatedClock,
  type DiscoverSort,
  type DiscoverTokens,
  type DiscoverViewRow,
  type SortDirection,
} from './discoverTokens';
import { GroupRow, HAIRLINE_BELOW, ROW_HAIRLINE, ROW_HAIRLINE_FIRST, RowGroup } from './RowGroup';

const DEFAULT_ICON = '/wallet/default_icon.webp';

/* ------------------------------------------------------------------ token rows */

/** The 24h change in tone: up in the success colour, down in the danger colour, "—" when unknown. */
export function ChangeLine({ change }: { change: number | null }) {
  const value = changeText(change);
  if (!value) return <span className="text-pax-tertiary">—</span>;
  return (
    <span
      data-sign={value.sign}
      className={cn(
        'tabular-nums',
        value.sign === 'up'
          ? 'text-pax-success'
          : value.sign === 'down'
            ? 'text-pax-danger'
            : 'text-pax-secondary'
      )}
    >
      {value.text}
    </span>
  );
}

export function rowLabel(row: DiscoverViewRow, withRank = true): string {
  const change = changeText(row.priceChange24h);
  const price = row.price === null ? '—' : formatPrice(row.price);
  return `${withRank ? `${row.position}. ` : ''}${row.name}, ${row.symbol}, price ${price}, ${
    change ? change.text : '—'
  } in 24 hours`;
}

function rowSub(row: DiscoverViewRow): string {
  return row.marketCap && row.marketCap > 0 ? formatCompactUsd(row.marketCap) : row.symbol;
}

/** A ranked token opens Swap; a token known only to the explorer opens its explorer page. */
export type OpenDiscoverRow = (row: DiscoverRow) => void;

/** One ranked token: rank, logo, name over market cap, price over the 24h change. A row of 56 in a group. */
export function TokenRankingRow({
  row,
  onOpen,
  rank = true,
  metric = 'price',
}: {
  row: DiscoverViewRow;
  onOpen: OpenDiscoverRow;
  rank?: boolean;
  metric?: DiscoverSort;
}) {
  const amount =
    metric === 'marketCap' ? row.marketCap : metric === 'volume' ? row.volume24h : row.price;
  const primary =
    amount === null
      ? '—'
      : metric === 'marketCap' || metric === 'volume'
        ? formatCompactUsd(amount)
        : formatPrice(amount);
  const top = row.source === 'ranking' && row.position <= 3;
  return (
    <GroupRow
      data-label={rowLabel(row, rank)}
      data-source={row.source}
      label={rowLabel(row, rank)}
      onClick={() => onOpen(row)}
      media={
        <span className="flex items-center gap-3">
          {rank && (
            <span
              className={cn(
                'w-6 shrink-0 text-center text-footnote tabular-nums',
                top ? 'font-semibold text-pax-primary' : 'text-pax-tertiary'
              )}
            >
              {row.position}
            </span>
          )}
          <TokenLogo symbol={row.symbol} src={row.logoUrl || DEFAULT_ICON} size={40} />
        </span>
      }
      title={row.name}
      titleClassName="font-semibold"
      sub={rank ? rowSub(row) : row.symbol}
      trailing={
        <span className="shrink-0 text-right">
          <span className="block whitespace-nowrap text-body font-semibold tabular-nums text-pax-primary">
            {metric === 'change' ? <ChangeLine change={row.priceChange24h} /> : primary}
          </span>
          <span className="block text-footnote">
            {metric === 'change' ? (
              row.price === null ? (
                '—'
              ) : (
                formatPrice(row.price)
              )
            ) : (
              <ChangeLine change={row.priceChange24h} />
            )}
          </span>
        </span>
      }
    />
  );
}

/** Ranking-row skeleton: rank, logo, two lines at the start, two at the end. */
export function TokenRowSkeleton({ rank = true }: { rank?: boolean }) {
  return (
    <div aria-hidden="true" className="flex min-h-row items-center gap-3 px-gutter">
      {rank && (
        <span className="inline-flex w-6 shrink-0 justify-center">
          <Skeleton className="w-4" tone="card" />
        </span>
      )}
      <Skeleton className="size-icon-40 shrink-0" tone="card" />
      <span className="flex min-w-0 flex-1 flex-col gap-2">
        <Skeleton className="w-28" tone="card" />
        <Skeleton className="w-16" tone="card" />
      </span>
      <span className="flex shrink-0 flex-col items-end gap-2">
        <Skeleton className="w-16" tone="card" />
        <Skeleton className="w-10" tone="card" />
      </span>
    </div>
  );
}

/* ------------------------------------------------------------------ desktop table */

const TABLE_COLUMNS: readonly {
  key: DiscoverSort | 'token';
  label: string;
  sort?: DiscoverSort;
  end?: boolean;
}[] = [
  { key: 'rank', label: '#', sort: 'rank' },
  { key: 'token', label: 'Token', sort: 'name' },
  { key: 'price', label: 'Price', sort: 'price', end: true },
  { key: 'change', label: '24h', sort: 'change', end: true },
  { key: 'volume', label: 'Volume', sort: 'volume', end: true },
];

const TABLE_GRID =
  'grid grid-cols-[var(--size-icon-40)_minmax(0,1fr)_var(--size-card-token)_var(--size-card-small)_var(--size-card-token)] items-center gap-4';

/**
 * Rankings table of the desktop: rank, token, price, 24h, volume in rows of 56. With `onSort` the header cells
 * sort the rows (a second press flips the direction).
 */
export function RankingTable({
  rows,
  onOpen,
  sort,
  direction = 'desc',
  onSort,
  sortable,
}: {
  rows: readonly DiscoverViewRow[];
  onOpen: OpenDiscoverRow;
  sort?: DiscoverSort;
  direction?: SortDirection;
  onSort?: (sort: DiscoverSort) => void;
  /** Sorts offered (others are plain header text). */
  sortable?: readonly DiscoverSort[];
}) {
  const ascending = sort === 'rank' ? direction === 'desc' : direction === 'asc';
  const Arrow = ascending ? ArrowUp : ArrowDown;
  return (
    <div
      role="table"
      aria-label="Token rankings"
      className="overflow-hidden rounded-card bg-pax-card"
    >
      <div role="rowgroup">
        <div
          role="row"
          className={cn(
            TABLE_GRID,
            HAIRLINE_BELOW,
            'min-h-control-lg px-gutter text-footnote text-pax-secondary'
          )}
        >
          {TABLE_COLUMNS.map((column) => {
            const canSort =
              !!onSort && !!column.sort && (!sortable || sortable.includes(column.sort));
            const active = canSort && sort === column.sort;
            return (
              <span
                key={column.key}
                role="columnheader"
                aria-sort={active ? (ascending ? 'ascending' : 'descending') : undefined}
                className={cn(column.end && 'text-right')}
              >
                {canSort ? (
                  <button
                    type="button"
                    onClick={() => onSort?.(column.sort as DiscoverSort)}
                    className={cn(
                      'inline-flex min-h-hit items-center gap-1 rounded-control outline-none',
                      'desktop:hover:text-pax-primary kbd:focus-visible:shadow-focus',
                      active && 'font-semibold text-pax-primary'
                    )}
                  >
                    {column.label}
                    {active && <Arrow aria-hidden="true" className="size-icon-xs" />}
                  </button>
                ) : (
                  column.label
                )}
              </span>
            );
          })}
        </div>
      </div>
      <div role="rowgroup">
        {rows.map((row) => (
          <div
            key={row.key}
            role="row"
            tabIndex={0}
            data-label={rowLabel(row)}
            data-source={row.source}
            aria-label={rowLabel(row)}
            onClick={() => onOpen(row)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                onOpen(row);
              }
            }}
            className={cn(
              TABLE_GRID,
              'min-h-row cursor-pointer px-gutter outline-none',
              ROW_HAIRLINE_FIRST,
              'transition-colors duration-fast hover:bg-pax-state-hover active:bg-pax-state-pressed kbd:focus-visible:shadow-focus-inset'
            )}
          >
            <span role="cell" className="text-footnote tabular-nums text-pax-tertiary">
              {row.position}
            </span>
            <span role="cell" className="flex min-w-0 items-center gap-3">
              <TokenLogo symbol={row.symbol} src={row.logoUrl || DEFAULT_ICON} size={40} />
              <span className="min-w-0">
                <span className="block truncate text-body font-semibold text-pax-primary">
                  {row.name}
                </span>
                <span className="block truncate text-footnote text-pax-secondary">
                  {row.symbol}
                </span>
              </span>
            </span>
            <span
              role="cell"
              className="truncate text-right text-body tabular-nums text-pax-primary"
            >
              {row.price === null ? '—' : formatPrice(row.price)}
            </span>
            <span role="cell" className="text-right text-body">
              <ChangeLine change={row.priceChange24h} />
            </span>
            <span
              role="cell"
              className="truncate text-right text-body tabular-nums text-pax-secondary"
            >
              {row.volume24h && row.volume24h > 0 ? formatCompactUsd(row.volume24h) : '—'}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ the read's states */

/**
 * The ranked list with every state of the read: skeleton, empty, failed (with or without rows), offline.
 * Shared by the Discover root and the rankings page. On the desktop (`table`) the rows are the rankings table.
 */
export function RankedTokenList({
  tokens,
  count,
  online,
  onOpen,
  categoryEmpty = false,
  order,
  metric = 'price',
  table,
  className,
}: {
  tokens: DiscoverTokens;
  /** Rows shown (Discover shows 10 of a request for 20). */
  count: number;
  online: boolean;
  onOpen: OpenDiscoverRow;
  /** A category other than the default: the empty title names the list. */
  categoryEmpty?: boolean;
  /** Line above explorer-source rows. */
  note?: string;
  /** Client-side order of the fetched rows (rankings page sorts). */
  order?: (rows: readonly DiscoverViewRow[]) => DiscoverViewRow[];
  metric?: DiscoverSort;
  /** Draws the rows as the desktop table (the caller passes the sorted page of rows). */
  table?: (rows: readonly DiscoverViewRow[]) => ReactNode;
  className?: string;
}) {
  const all = order ? order(tokens.rows) : tokens.rows;
  const rows = all.slice(0, count);
  const failure = !online || tokens.status === 'failed' || tokens.stale;
  const errorBox = failure ? (
    <div className="pb-3">
      <Notice
        tone="warning"
        stale
        title={online ? DISCOVER_TOKEN_WORDING.stale : DISCOVER_TOKEN_WORDING.offline}
        action={
          online && !tokens.fetching
            ? { label: DISCOVER_TOKEN_WORDING.retry, onClick: tokens.refetch }
            : undefined
        }
      />
    </div>
  ) : null;

  if (rows.length === 0 && tokens.status === 'loading' && online) {
    return (
      <div data-state="loading" aria-busy="true" className={className}>
        <div className="overflow-hidden rounded-card bg-pax-card">
          {Array.from({ length: Math.min(count, 10) }, (_, index) => (
            <TokenRowSkeleton key={index} />
          ))}
        </div>
      </div>
    );
  }
  if (rows.length === 0 && failure) {
    return (
      <div data-state="failed" className={className}>
        <div className="rounded-card bg-pax-card">
          <RegionState
            kind="unavailable"
            source={online ? DISCOVER_TOKEN_WORDING.source : DISCOVER_TOKEN_WORDING.offline}
            onRetry={online ? tokens.refetch : undefined}
            retryLabel={DISCOVER_TOKEN_WORDING.retry}
            retrying={tokens.fetching}
          >
            {DISCOVER_TOKEN_WORDING.unavailable}
          </RegionState>
        </div>
      </div>
    );
  }
  if (rows.length === 0) {
    return (
      <div data-state="empty" className={className}>
        <EmptyState
          icon="chart"
          title={categoryEmpty ? DISCOVER_TOKEN_WORDING.empty : 'No tokens to show'}
          subtitle="Rankings appear when pools trade."
          className="[&_button]:h-button"
          action={{ label: DISCOVER_TOKEN_WORDING.refresh, onClick: tokens.refetch }}
        />
      </div>
    );
  }
  return (
    <div data-state="rows" className={className}>
      {errorBox}
      {tokens.source === 'explorer' && (
        <p className="pb-2 text-footnote text-pax-secondary">{DISCOVER_TOKEN_WORDING.fallback}</p>
      )}
      {table ? (
        table(rows)
      ) : (
        <RowGroup label="Token rankings">
          {rows.map((row) => (
            <TokenRankingRow key={row.key} row={row} onOpen={onOpen} metric={metric} />
          ))}
        </RowGroup>
      )}
      {failure && tokens.updatedAt && (
        <p className="mt-2 text-center text-footnote text-pax-tertiary">
          Last updated {updatedClock(tokens.updatedAt)}
        </p>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ apps */

const SURFACE_GLYPH: Record<SurfaceId, typeof Coins> = {
  exchange: ArrowLeftRight,
  bridge: Route,
  launchpad: Rocket,
  fees: Coins,
  'web-data': Globe,
  inference: Cpu,
};

/** App icon: artwork (radius 12 at 48, round at 40) or a tinted disc with the surface glyph. */
export function AppIcon({ app, size }: { app: DiscoverApp; size: 40 | 48 }) {
  if (app.art) {
    return (
      <span
        aria-hidden="true"
        className={cn(
          'inline-flex shrink-0 items-center justify-center overflow-hidden bg-pax-token-fallback',
          size === 48 ? 'size-icon-48 rounded-control' : 'size-icon-40 rounded-full'
        )}
      >
        <img src={app.art} alt="" className="size-full object-contain" />
      </span>
    );
  }
  const Glyph = app.surface ? SURFACE_GLYPH[app.surface] : BarChart3;
  return (
    <IconDisc size={40} className={size === 48 ? 'size-icon-48 rounded-control' : undefined}>
      <Glyph />
    </IconDisc>
  );
}

/** Opens each app through the caller’s navigation action. */
export function AppTarget({
  app,
  onOpen,
  className,
  label,
  children,
}: {
  app: DiscoverApp;
  onOpen: (app: DiscoverApp) => void;
  className: string;
  label?: string;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={() => onOpen(app)}
      className={className}
      data-discover-app={app.id}
    >
      {children}
    </button>
  );
}

const APP_ROW = cn(
  'flex min-h-row-tall w-full items-center gap-3 pl-gutter text-left outline-none transition-colors duration-fast',
  'active:bg-pax-state-pressed desktop:hover:bg-pax-state-hover kbd:focus-visible:shadow-focus-inset'
);

/** Apps row of a row group (72): icon, title over the line, chevron or the leaves-the-wallet glyph. */
export function AppRow({ app, onOpen }: { app: DiscoverApp; onOpen: (app: DiscoverApp) => void }) {
  return (
    <li className="group/row">
      <AppTarget app={app} onOpen={onOpen} className={APP_ROW}>
        <AppIcon app={app} size={40} />
        <span
          className={cn(
            'flex min-h-row-tall min-w-0 flex-1 items-center gap-3 self-stretch pr-gutter',
            ROW_HAIRLINE
          )}
        >
          <span className="min-w-0 flex-1">
            <span className="block truncate text-body font-semibold text-pax-primary">
              {app.title}
            </span>
            <span className="block truncate text-footnote text-pax-secondary">{app.sub}</span>
          </span>
          {appLeavesWallet(app, browserConfigured()) ? (
            <ExternalLink aria-hidden="true" className="size-chevron shrink-0 text-pax-tertiary" />
          ) : (
            <ChevronRight aria-hidden="true" className="size-chevron shrink-0 text-pax-tertiary" />
          )}
        </span>
      </AppTarget>
    </li>
  );
}

/** App card of the desktop grid (card recipe): icon 48, title, line, about; the whole card is the target. */
export function AppCard({ app, onOpen }: { app: DiscoverApp; onOpen: (app: DiscoverApp) => void }) {
  // The card surface sits on a wrapper: the global control rule repaints any non-kit button that carries a
  // `bg-pax-*` class with the control fill, which made the button-backed cards greyer than the link-backed ones.
  return (
    <div className="flex w-full rounded-card bg-pax-card">
      <AppTarget
        app={app}
        onOpen={onOpen}
        className={cn(
          'flex min-h-card-app w-full items-center gap-4 rounded-card px-gutter py-5 text-left outline-none',
          'transition-colors duration-fast hover:bg-pax-state-hover active:bg-pax-state-pressed kbd:focus-visible:shadow-focus'
        )}
      >
        <AppIcon app={app} size={48} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-body font-semibold text-pax-primary">
            {app.title}
          </span>
          <span className="block truncate text-footnote text-pax-secondary">{app.sub}</span>
        </span>
        {appLeavesWallet(app, browserConfigured()) ? (
          <ExternalLink aria-hidden="true" className="size-chevron shrink-0 text-pax-tertiary" />
        ) : (
          <ChevronRight aria-hidden="true" className="size-chevron shrink-0 text-pax-tertiary" />
        )}
      </AppTarget>
    </div>
  );
}
