'use client';

/**
 * Desktop token list card: header row (Tokens, Manage tokens), a sortable table header and rows
 * of 56 (32 icon, name and symbol, price, 24h, balance, value). Six rows, then "Show more".
 * Below 1024 the price and 24h columns hide. A whole row opens the token page.
 */

import { useMemo, useRef, useState, type ReactNode } from 'react';
import { Popover } from '@/components/ui/overlay';
import { PortfolioTokenLogo } from './PortfolioTokenLogo';
import { maskFigure } from '@/components/ui/kit-styles';
import { SvgIcon } from '@/components/ui/SvgIcon';
import { cn } from '@/lib/cn';
import { ManageTokensSheet } from './ManageTokensSheet';
import { GhostPill, SkeletonRows } from './states';
import type { TokenRowModel } from './tokenRows';
import { cellFigure } from './figures';
import { useViewOverlay } from './shellBridge';
import { fill, usePortfolioWords } from './words';

export type SortKey = 'value' | 'amount' | 'price' | 'change';

const VISIBLE_ROWS = 6;
export const MANAGE_TOKENS_POPOVER = 'portfolio-manage-tokens';

function sortRows(
  rows: readonly TokenRowModel[],
  key: SortKey,
  descending: boolean
): TokenRowModel[] {
  const pick = (row: TokenRowModel) =>
    key === 'value'
      ? row.valueUsd
      : key === 'amount'
        ? row.amountNumber
        : key === 'price'
          ? row.priceUsd
          : row.changePercent;
  return [...rows].sort((a, b) => {
    const x = pick(a);
    const y = pick(b);
    if (x === null && y === null) return 0;
    if (x === null) return 1;
    if (y === null) return -1;
    return descending ? y - x : x - y;
  });
}

export function sortTokenRows(rows: readonly TokenRowModel[], key: SortKey, descending: boolean) {
  return sortRows(rows, key, descending);
}

const HIDE_NARROW = 'max-lg:hidden';

export function TokenTable({
  rows,
  masked,
  filterActive,
  onOpen,
  region,
}: {
  rows: readonly TokenRowModel[];
  masked: boolean;
  filterActive: boolean;
  onOpen: (row: TokenRowModel) => void;
  /** Replaces the table body: a loading, empty or unavailable region state. */
  region?: ReactNode;
}) {
  const w = usePortfolioWords();
  const [sort, setSort] = useState<{ key: SortKey; descending: boolean }>({
    key: 'value',
    descending: true,
  });
  const [expanded, setExpanded] = useState(false);
  const manage = useViewOverlay(MANAGE_TOKENS_POPOVER);
  const manageAnchor = useRef<HTMLDivElement>(null);
  const sorted = useMemo(() => sortRows(rows, sort.key, sort.descending), [rows, sort]);
  const shown = expanded ? sorted : sorted.slice(0, VISIBLE_ROWS);

  const header = (key: SortKey | null, label: string, className?: string) => {
    const active = key !== null && sort.key === key;
    return (
      <th
        scope="col"
        aria-sort={active ? (sort.descending ? 'descending' : 'ascending') : undefined}
        className={cn(
          'h-control-sm whitespace-nowrap px-3 text-end font-normal first:ps-4 first:text-start last:pe-4',
          className
        )}
      >
        {key === null ? (
          <span className="text-caption text-pax-secondary">{label}</span>
        ) : (
          <button
            type="button"
            aria-label={fill(w.sortBy, { column: label })}
            onClick={() =>
              setSort((current) =>
                current.key === key
                  ? { key, descending: !current.descending }
                  : { key, descending: true }
              )
            }
            className={cn(
              'inline-flex h-control-sm items-center gap-1 rounded-control px-1 text-caption outline-none',
              'hover:text-pax-primary focus-visible:shadow-focus',
              active ? 'text-pax-primary' : 'text-pax-secondary'
            )}
          >
            {label}
            {active && (
              <SvgIcon
                name="chevron-down"
                className={cn('size-icon-xs', !sort.descending && 'rotate-180')}
              />
            )}
          </button>
        )}
      </th>
    );
  };

  return (
    <section aria-label={w.tokens} className="rounded-card bg-pax-card py-4">
      <div className="flex h-control-sm items-center justify-between px-4">
        <h2 className="text-title font-semibold text-pax-strong">{w.tokens}</h2>
        <div ref={manageAnchor} className="relative">
          <GhostPill
            onClick={manage.open}
            aria-haspopup="dialog"
            aria-expanded={manage.isOpen}
            leading={<SvgIcon name="sliders" className="size-icon-md" />}
          >
            {w.manageTokens}
            {filterActive && (
              <span
                className="size-dot rounded-full bg-pax-fill"
                role="img"
                aria-label={w.filterActive}
              />
            )}
          </GhostPill>
        </div>
        <Popover
          open={manage.isOpen}
          onClose={manage.close}
          anchor={manageAnchor}
          width={320}
          label={w.manageTokens}
          align="end"
        >
          <ManageTokensSheet />
        </Popover>
      </div>
      {region ? (
        // A region state keeps at least the loading rows' height, so the cards below do not move when it settles.
        <div className="grid">
          <div aria-hidden="true" className="invisible [grid-area:1/1]">
            <SkeletonRows count={4} icon={32} />
          </div>
          <div className="[grid-area:1/1]">{region}</div>
        </div>
      ) : (
        <>
          <table className="mt-2 w-full table-fixed [border-collapse:collapse] tabular-nums">
            <thead>
              <tr>
                {header(null, w.colName)}
                {header('price', w.colPrice, cn('w-amount-cell', HIDE_NARROW))}
                {header(
                  rows.some((row) => row.changePercent !== null) ? 'change' : null,
                  w.colChange,
                  cn('w-row px-2', HIDE_NARROW)
                )}
                {header('amount', w.colBalance, 'w-amount-cell')}
                {header('value', w.colValue, 'w-amount-cell')}
              </tr>
            </thead>
            <tbody>
              {shown.map((row) => (
                <tr
                  key={row.id || row.name}
                  data-token-id={row.id}
                  className="group relative h-row transition-colors duration-fast hover:bg-pax-state-hover"
                >
                  <td className="ps-4">
                    <button
                      type="button"
                      onClick={() => onOpen(row)}
                      className={cn(
                        'flex w-full min-w-0 items-center gap-3 text-start outline-none',
                        // The whole row is the target.
                        "after:absolute after:inset-0 after:content-[''] focus-visible:after:shadow-focus-inset"
                      )}
                    >
                      <PortfolioTokenLogo
                        symbol={row.symbol}
                        token={row.token}
                        size={40}
                        className="size-icon-32"
                      />
                      <span className="min-w-0">
                        <span className="block truncate text-subhead font-medium text-pax-primary">
                          {row.name}
                        </span>
                        <span className="block truncate text-footnote text-pax-secondary">
                          {row.symbol}
                        </span>
                      </span>
                    </button>
                  </td>
                  <td
                    className={cn(
                      'whitespace-nowrap px-3 text-end text-subhead text-pax-primary',
                      HIDE_NARROW
                    )}
                  >
                    {row.unitPrice ?? <span className="text-pax-tertiary">—</span>}
                  </td>
                  <td
                    className={cn(
                      'px-2 text-end text-subhead tabular-nums',
                      HIDE_NARROW,
                      row.changePercent === null || row.changePercent === 0
                        ? 'text-pax-secondary'
                        : row.changePercent > 0
                          ? 'text-pax-success'
                          : 'text-pax-danger'
                    )}
                  >
                    {row.changePercent === null
                      ? '—'
                      : `${row.changePercent > 0 ? '+' : row.changePercent < 0 ? '−' : ''}${Math.abs(row.changePercent).toFixed(1)}%`}
                  </td>
                  <td className="whitespace-nowrap px-3 text-end text-subhead text-pax-primary">
                    <span
                      className={
                        row.amountNumber === null
                          ? 'whitespace-normal text-pax-secondary'
                          : undefined
                      }
                    >
                      {masked ? maskFigure('row') : cellFigure(row.amount, row.amountNumber)}
                    </span>
                  </td>
                  <td className="whitespace-nowrap pe-4 text-end text-subhead font-medium text-pax-strong">
                    {row.valueLoading ? (
                      <span
                        data-region-state="loading"
                        aria-hidden="true"
                        className="ms-auto block h-5 w-16 animate-pulse rounded-full bg-pax-container-high"
                      />
                    ) : masked ? (
                      maskFigure('row')
                    ) : row.value ? (
                      cellFigure(row.value, row.valueUsd, row.value.replace(/[\d.,\s].*$/, ''))
                    ) : (
                      <span className="text-pax-tertiary">—</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {sorted.length > VISIBLE_ROWS && (
            <div className="mt-2 flex justify-center">
              <GhostPill aria-expanded={expanded} onClick={() => setExpanded((open) => !open)}>
                {expanded ? w.showLess : w.showMore}
              </GhostPill>
            </div>
          )}
        </>
      )}
    </section>
  );
}
