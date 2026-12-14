'use client';
import type { ReactNode } from 'react';
import { AgeChip, KeyValueRow, ShortAddress, UnavailableState } from '@/ui/primitives';
import { usePoolSnapshot } from '@/core/market/use-pool-snapshot';
import { safeExternalDestination } from '@/core/app-foundation/navigation';
import { formatCompactUsd } from '@/utils/format';
import { formatSpotPrice, statsSpotPrice, statsCirculatingMarketCap, statsMarketCap } from '@/core/market/pool-stats-display';
import type { PoolStats } from '@/core/market/use-stats-batch';

function explorerAddress(address: string): string | null {
  return safeExternalDestination(`https://paxscan.paxeer.app/address/${address}`);
}

const rowClass = 'min-h-8 py-0.5';

/** The coin header's market cap: price x total supply (PoolStats.totalSupplyValuationUsdlRaw). */
function marketCapRow(stats: PoolStats): string | null {
  const value = statsMarketCap(stats).value;
  return value === null ? null : formatCompactUsd(value, { raw: true, compact: true });
}

/** Secondary valuation: price x circulating supply (PoolStats.circulatingMarketCapUsdlRaw), the coins outside the pool. */
function circulatingRow(stats: PoolStats): string | null {
  const value = statsCirculatingMarketCap(stats).value;
  return value === null ? null : formatCompactUsd(value, { raw: true, compact: true });
}

/** Label over value at the top of the section: a 12 px muted label, a semibold tabular value. */
function PoolPair({ label, value, loading }: { label: string; value: string | null; loading: boolean }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <dt className="text-xs text-text-muted">{label}</dt>
      <dd data-numeric aria-busy={(loading && value === null) || undefined} className={`whitespace-nowrap text-base font-semibold tabular-nums ${value === null ? 'text-text-faint' : 'text-text'}`}>
        {loading && value === null ? <span aria-hidden="true" className="sl-skeleton inline-block h-4 w-14 align-middle" /> : value ?? <span aria-label="No data">—</span>}
      </dd>
    </div>
  );
}

/**
 * Pool information, a section of the side card: quote asset (chip at the title), the market cap and on-pool USDL
 * liquidity as label-over-value pairs, then rows (circulating market cap, indicative TVL when served, identity),
 * then `children` (the market cap to all-time high bar). Values come from IF_POOL_STATS only.
 */
export default function PoolInfoCard({ poolAddress, liveStats, children }: { poolAddress: string; liveStats?: PoolStats | null; children?: ReactNode }) {
  const snapshot = usePoolSnapshot(poolAddress);
  const data = snapshot.data ?? null;
  const stats = liveStats ?? data?.stats ?? null;
  const loading = snapshot.isPending;
  const unavailable = data?.unavailable.stats ?? null;
  return (
    <section data-coin-section="pool" aria-labelledby="pool-info-title" className="flex min-w-0 flex-col gap-3 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="pool-info-title" className="text-base font-semibold text-text">Pool information</h2>
        <span className="rounded-pill bg-surface-2 px-2 py-0.5 text-xs text-text-muted">Paired with <span className="font-bold text-text">USDL</span></span>
      </div>
      <dl data-pool-pairs className="grid grid-cols-2 gap-3">
        <PoolPair label="Market cap" loading={loading} value={stats ? marketCapRow(stats) : null} />
        <PoolPair label="Total liquidity" loading={loading} value={stats ? formatCompactUsd(stats.realUsdlBalanceRaw, { raw: true, compact: true }) : null} />
      </dl>
      <dl data-pool-rows className="flex flex-col">
        {stats ? <KeyValueRow className={rowClass} label="Price" value={formatSpotPrice(statsSpotPrice(stats).value)} /> : null}
        {stats ? <KeyValueRow className={rowClass} label="Circulating market cap" value={circulatingRow(stats)} /> : null}
        {stats?.indicativeTvlUsdlRaw ? <KeyValueRow className={rowClass} label="Total value locked" value={formatCompactUsd(stats.indicativeTvlUsdlRaw, { raw: true, compact: true })} /> : null}
        <KeyValueRow className={rowClass} label="Pool" loading={loading} value={data ? <ShortAddress address={data.pool.poolAddress} explorerHref={explorerAddress(data.pool.poolAddress)} className="text-text" /> : null} />
        <KeyValueRow className={rowClass} label="Coin" loading={loading} value={data ? <ShortAddress address={data.pool.tokenAddress} explorerHref={explorerAddress(data.pool.tokenAddress)} className="text-text" /> : null} />
        {data?.createdAt || loading ? <KeyValueRow className={rowClass} label="Created" loading={loading} value={data?.createdAt ? <AgeChip iso={data.createdAt} compact={false} className="text-text" /> : null} /> : null}
      </dl>
      {children}
      {stats ? (
        <p data-market-cap-note className="text-xs text-text-faint">
          Market cap values the total supply at the current price. Circulating market cap counts only the coins outside the pool.
        </p>
      ) : null}
      {snapshot.isError
        ? <UnavailableState variant="chip" wrap title="Pool information" plural="auto" operation="IF_POOL_STATS" status={null} onRetry={() => { void snapshot.refetch(); }} className="self-start" />
        : !loading && !stats && unavailable ? <UnavailableState variant="inline" title="Liquidity" operation={unavailable.operation} status={unavailable.status} notServed={unavailable.notServed} className="text-xs" /> : null}
    </section>
  );
}
