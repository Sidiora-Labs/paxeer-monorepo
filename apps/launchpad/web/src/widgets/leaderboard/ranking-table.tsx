import { profitDefinition } from '@/core/market/profit';
import './ranking-table.css';
import { Children, isValidElement, type ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { LeaderboardCard } from './leaderboard-parts';

export type StandingsSort = 'desc' | 'asc';

export interface RankingTableProps {
  label: string;
  children?: ReactNode;
  /** Replaces the rows (loading, empty, error); it sits inside the same card. */
  state?: ReactNode;
  /** desc: highest profit first (the server's order); asc: lowest first. */
  sort?: StandingsSort;
  /** Last rank that wins a prize; a marked line sits where the paid ranks end. */
  paidThrough?: number | null;
  className?: string;
}

function rankOf(node: ReactNode): number | null {
  if (!isValidElement<{ rank?: unknown }>(node)) return null;
  return typeof node.props.rank === 'number' ? node.props.rank : null;
}

function PaidLine() {
  return (
    <tr data-paid-line aria-hidden="true">
      <td colSpan={4} className="h-8 px-3">
        <div className="flex items-center gap-3 text-xs text-text-muted">
          <span className="h-[var(--sl-edge-width)] flex-1 bg-surface-3" />
          <span className="shrink-0">Prize ranks end here</span>
          <span className="h-[var(--sl-edge-width)] flex-1 bg-surface-3" />
        </div>
      </td>
    </tr>
  );
}

/**
 * Standings card (12px corners): a 32px sentence-case head row over its hairline,
 * rows without rules between them, and the paid-ranks line where prizes end.
 */
export function RankingTable({ label, children, state, sort = 'desc', paidThrough = null, className }: RankingTableProps) {
  const rows = Children.toArray(children);
  const body: ReactNode[] = [];
  rows.forEach((row, index) => {
    const previous = index > 0 ? rankOf(rows[index - 1]) : null;
    const current = rankOf(row);
    if (paidThrough !== null && previous !== null && current !== null && (previous <= paidThrough) !== (current <= paidThrough)) {
      body.push(<PaidLine key={`paid-${index}`} />);
    }
    body.push(row);
  });
  return (
    <LeaderboardCard radius="sm" frameClassName={className} className="relative overflow-x-auto">
      {/* The minimum width serves the rows only: a state panel takes the card's width, so nothing pans. */}
      <table className={cn('w-full table-fixed text-sm', !state && 'standings-table')}>
        <caption className="sr-only">{label}</caption>
        <thead className="text-xs font-normal text-text-muted">
          <tr className="sl-hairline h-8">
            <th scope="col" className="w-10 p-0 text-center font-normal">Rank</th>
            <th scope="col" className="pl-2 text-left font-normal">Trader</th>
            <th scope="col" title={label.startsWith('Top traders') ? profitDefinition : undefined} aria-sort={sort === 'desc' ? 'descending' : 'ascending'} className="w-28 pl-2 pr-3 text-right font-normal sm:w-36">Profit</th>
            <th scope="col" className="w-touch-target-min pr-2"><span className="sr-only">Follow</span></th>
          </tr>
        </thead>
        <tbody>{state ? <tr><td colSpan={4}>{state}</td></tr> : body}</tbody>
      </table>
    </LeaderboardCard>
  );
}
