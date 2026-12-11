'use client';
import { AgeChip, KeyValueRow, ShortAddress, UnavailableState } from '@/ui/primitives';
import { usePoolSnapshot } from '@/core/market/use-pool-snapshot';
import { safeExternalDestination } from '@/core/app-foundation/navigation';
import { formatCompactUsd } from '@/utils/format';
import { statsCirculatingMarketCap, statsMarketCap } from '@/core/market/pool-stats-display';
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

/**
 * Pool information: quote asset (header chip), on-pool USDL liquidity, both valuations, indicative TVL when
 * served, and identity. Compact rows; one note on the valuations and one footnote at most. Values come from IF_POOL_STATS only.
 */
export default function PoolInfoCard({ poolAddress, liveStats }: { poolAddress: string; liveStats?: PoolStats | null }) {
  const snapshot = usePoolSnapshot(poolAddress);
  const data = snapshot.data ?? null;
  const stats = liveStats ?? data?.stats ?? null;
  const loading = snapshot.isPending;
  const unavailable = data?.unavailable.stats ?? null;
  return (
    <section aria-labelledby="pool-info-title" className="flex flex-col gap-2 rounded-md bg-surface-1 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="pool-info-title" className="text-sm font-semibold text-text">Pool information</h2>
        <span className="rounded-pill bg-surface-2 px-2 py-0.5 text-xs text-text-muted">Paired with <span className="font-bold text-text">USDL</span></span>
      </div>
      <dl className="flex flex-col rounded-sm bg-surface-2 px-3 py-1">
        <KeyValueRow className={rowClass} label="Total liquidity" loading={loading} value={stats ? formatCompactUsd(stats.realUsdlBalanceRaw, { raw: true, compact: true }) : null} />
        {stats ? <KeyValueRow className={rowClass} label="Market cap" value={marketCapRow(stats)} /> : null}
        {stats ? <KeyValueRow className={rowClass} label="Circulating market cap" value={circulatingRow(stats)} /> : null}
        {stats?.indicativeTvlUsdlRaw ? <KeyValueRow className={rowClass} label="Total value locked" value={formatCompactUsd(stats.indicativeTvlUsdlRaw, { raw: true, compact: true })} /> : null}
        <KeyValueRow className={rowClass} label="Pool" loading={loading} value={data ? <ShortAddress address={data.pool.poolAddress} explorerHref={explorerAddress(data.pool.poolAddress)} className="text-text" /> : null} />
        <KeyValueRow className={rowClass} label="Coin" loading={loading} value={data ? <ShortAddress address={data.pool.tokenAddress} explorerHref={explorerAddress(data.pool.tokenAddress)} className="text-text" /> : null} />
        {data?.createdAt || loading ? <KeyValueRow className={rowClass} label="Created" loading={loading} value={data?.createdAt ? <AgeChip iso={data.createdAt} compact={false} className="text-text" /> : null} /> : null}
      </dl>
      {stats ? (
        <p data-market-cap-note className="px-1 text-xs text-text-faint">
          Market cap values the total supply at the current price. Circulating market cap counts only the coins outside the pool.
        </p>
      ) : null}
      {snapshot.isError
        ? <UnavailableState variant="chip" wrap title="Pool information" plural="auto" operation="IF_POOL_STATS" status={null} onRetry={() => { void snapshot.refetch(); }} className="self-start" />
        : !loading && !stats && unavailable ? <UnavailableState variant="inline" title="Liquidity" operation={unavailable.operation} status={unavailable.status} notServed={unavailable.notServed} className="text-xs" /> : null}
    </section>
  );
}
