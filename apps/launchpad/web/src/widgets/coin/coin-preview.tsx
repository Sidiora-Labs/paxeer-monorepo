'use client';

import type { CoinSeed } from '@/core/market/coin-navigation';
import { statsMarketCap, statsSpotPrice, formatSpotPrice, statsChange } from '@/core/market/pool-stats-display';
import { Avatar } from '@/ui/primitives';
import { StatChange } from '@/ui/shared/stat-value';
import { formatCompactUsd } from '@/utils/format';

/** A list projection is for display only. It is never a tradable pool snapshot. */
export function CoinPreview({ seed }: { seed: CoinSeed }) {
  const { name, symbol, image, stats } = seed;
  const cap = statsMarketCap(stats).value;
  const price = statsSpotPrice(stats).value;
  return (
    <header data-coin-header="seed" className="flex min-w-0 flex-col gap-3 p-3 lg:flex-row lg:flex-wrap lg:items-center lg:justify-between">
      <div className="flex min-w-0 items-center gap-3">
        <Avatar src={image} name={symbol} size="lg" shape="square" decorative />
        <div className="min-w-0">
          <h1 className="truncate text-md font-semibold text-text">{name}</h1>
          <span className="text-sm text-text-muted">{symbol}</span>
        </div>
      </div>
      <div className="flex min-w-0 flex-wrap items-end gap-3 tabular-nums">
        {cap !== null && <div className="flex flex-col">
          <span className="text-xs text-text-muted">Market cap</span>
          <span data-headline="mcap" className="text-lg font-bold text-text">{formatCompactUsd(cap, { raw: true, compact: true })}</span>
        </div>}
        {stats && <StatChange change={statsChange(stats, '24h')} variant="text" arrow size="sm" align="start" decimals={2} />}
        {price !== null && <div className="flex flex-col">
          <span className="text-xs text-text-muted">Price</span>
          <span className="text-base font-semibold text-text">{formatSpotPrice(price)}</span>
        </div>}
      </div>
    </header>
  );
}
