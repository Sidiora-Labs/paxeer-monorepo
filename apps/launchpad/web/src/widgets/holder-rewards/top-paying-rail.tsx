'use client';

import { displayCoinText } from '@/utils/coin-text';
import { cn } from '@/lib/utils';
import { CoinIdentity, holderRewardsCardClass, RankMark } from './holder-reward-coin-cell';
import { coinHref, mcapText, rewardsText, rewardsValueText, type HolderRewardRow } from './holder-rewards-presentation';

export const topPayingCount = 5;

export interface TopPayingRailProps {
  /** Rows already ordered by cumulative rewards, highest first. */
  rows: readonly HolderRewardRow[];
  loading?: boolean;
}

function TopPayingRow({ row: rawRow, rank }: { row: HolderRewardRow; rank: number }) {
  const row = { ...rawRow, name: displayCoinText(rawRow.name, rawRow.tokenAddress), symbol: displayCoinText(rawRow.symbol, rawRow.tokenAddress) };
  const mcap = row.mcapRaw === null ? null : mcapText(row.mcapRaw);
  return (
    <li className="group relative flex min-h-list-row min-w-0 items-center gap-3 rounded-xs px-2 py-1 transition-colors duration-fast hover:bg-surface-hover focus-within:bg-surface-hover">
      <RankMark rank={rank} className="w-8 shrink-0" />
      <CoinIdentity
        name={row.name}
        symbol={row.symbol}
        image={row.image}
        tokenAddress={row.tokenAddress}
        href={coinHref(row.poolAddress)}
        createdAt={row.pool.createdAt}
        links={row.links}
        strategyActive={row.pool.strategyActive}
        summary={`, ${rewardsText(row.pool.distributedRaw)} distributed to holders${mcap ? `, market cap ${mcap}` : ', market cap not available yet'}`}
        overlayClassName="after:rounded-xs"
        className="flex-1"
      />
      <dl className="flex shrink-0 flex-col items-end gap-0.5 text-sm">
        <div className="flex items-baseline justify-end gap-1.5">
          <dt className="text-text-muted max-sm:sr-only">Holder rewards</dt>
          <dd data-figure="rewards" data-numeric className="whitespace-nowrap text-md font-semibold tabular-nums text-success">{rewardsValueText(row.pool.distributedRaw)}</dd>
        </div>
        <div className="flex items-baseline justify-end gap-1.5">
          <dt className="text-text-muted max-sm:sr-only">Market cap</dt>
          <dd data-figure="mcap" data-numeric className={cn('whitespace-nowrap text-sm font-semibold tabular-nums', mcap ? 'text-text' : 'text-text-faint')}>
            {mcap ?? <span aria-label="Not available yet">{'\u2014'}</span>}
          </dd>
        </div>
      </dl>
    </li>
  );
}

/**
 * One card with a head row (name at the left, its one-line explanation at the right, a hairline under it) and
 * the five coins that paid their holders most, in rule-free rows.
 */
export default function TopPayingRail({ rows, loading = false }: TopPayingRailProps) {
  const top = rows.slice(0, topPayingCount);
  // With nothing paid yet the table below already shows the empty state; a second copy here only repeats it.
  if (!loading && top.length === 0) return null;
  return (
    <section aria-labelledby="top-paying-title" className={cn(holderRewardsCardClass, 'flex flex-col overflow-hidden')}>
      <div className="sl-hairline flex min-h-control-height-lg min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-0.5 px-4 py-2">
        <h2 id="top-paying-title" className="text-base font-semibold text-text">Top paying coins</h2>
        <p className="min-w-0 text-sm text-text-muted">The coins that have paid their holders the most USDL</p>
      </div>
      {loading && top.length === 0 ? (
        <ul aria-busy="true" aria-label="Loading top paying coins" className="flex flex-col p-2">
          <li aria-hidden="true" className="flex min-h-list-row items-center gap-3 px-2">
            <span className="sl-skeleton h-3 w-8" />
            <span className="sl-skeleton size-avatar-lg rounded-coin" />
            <span className="flex flex-1 flex-col gap-2"><span className="sl-skeleton h-3 w-32" /><span className="sl-skeleton h-3 w-20" /></span>
            <span className="sl-skeleton h-3 w-24" />
          </li>
        </ul>
      ) : (
        <ol className="flex flex-col p-2">
          {top.map((row, index) => <TopPayingRow key={row.poolAddress} row={row} rank={index + 1} />)}
        </ol>
      )}
    </section>
  );
}
