'use client';
import { displayCoinText } from '@/utils/coin-text';
import { surfaceSpacing } from '@/app/presentation-tokens';
import { useQueries } from '@tanstack/react-query';
import { Chip, Skeleton } from '@/ui/primitives';
import { cn } from '@/lib/utils';
import { formatTokenAmount, formatUsdl, shortAddress, formatCompactUsd } from '@/utils/format';
import { queryKeys } from '@/core/query-keys';
import { marketCachePolicy } from '@/core/cache-policy';
import { useOperations } from '@/core/market/operations';
import { usePoolSnapshot } from '@/core/market/use-pool-snapshot';
import { resolvePoolSnapshot, type PoolSnapshot } from '@/core/market/pool-resolver';
import { bountiesContract, type Bounty, type BountyValuation, type ValuationContext } from './bounties-contract';

export type { BountyValuation, ValuationContext } from './bounties-contract';

function contextOf(snapshot: PoolSnapshot | undefined): ValuationContext {
  return { token: snapshot?.token ?? null, stats: snapshot?.stats ?? null };
}

export interface BountyValuations {
  valuationOf(bounty: Bounty): BountyValuation | null;
  contextOf(bounty: Bounty): ValuationContext;
  isPending: boolean;
}

/**
 * Valuations for a list of bounties. Rewards paid in a launched token are
 * valued through the linked pool's snapshot (shared cache key with
 * usePoolSnapshot, so cards and rails never request a pool twice).
 */
export function useBountyValuations(bounties: readonly Bounty[]): BountyValuations {
  const operations = useOperations();
  const pools = [...new Set(bounties.filter(bountiesContract.needsPoolValuation).map(bounty => (bounty.poolAddress as string).toLowerCase()))].sort();
  return useQueries({
    queries: pools.map(pool => ({
      queryKey: queryKeys.poolSnapshot(pool),
      queryFn: ({ signal }: { signal: AbortSignal }) => resolvePoolSnapshot(pool, { operations }, signal),
      ...marketCachePolicy.poolSnapshot,
    })),
    combine: results => {
      const snapshots = new Map<string, PoolSnapshot>();
      let isPending = false;
      pools.forEach((pool, index) => {
        const result = results[index];
        if (!result || result.status === 'pending') isPending = true;
        else if (result.status === 'success') snapshots.set(pool, result.data);
      });
      const context = (bounty: Bounty) => contextOf(bounty.poolAddress ? snapshots.get(bounty.poolAddress.toLowerCase()) : undefined);
      return { isPending, contextOf: context, valuationOf: (bounty: Bounty) => bountiesContract.usdlValue(bounty, context(bounty)) };
    },
  });
}

export interface BountyRewardProps {
  bounty: Bounty;
  /** Supply the pool context yourself (rails, tables); omitted, the component resolves the linked pool when it has to. */
  context?: ValuationContext;
  size?: 'md' | 'lg';
  /** `stacked`: the value over the escrowed amount as a muted line (list rows); `inline`: the value beside an amount chip. */
  layout?: 'inline' | 'stacked';
  className?: string;
}

/**
 * Market value plus the escrowed asset amount. USDL rewards and
 * service-reported values are exact; a launched-token reward valued through
 * the pool's supply valuation is marked approximate. Nothing is estimated
 * beyond that: without a real valuation path the value cell says so.
 */
export function BountyReward({ bounty, context, size = 'md', layout = 'inline', className }: BountyRewardProps) {
  const resolveSelf = context === undefined && bountiesContract.needsPoolValuation(bounty);
  const snapshot = usePoolSnapshot(resolveSelf ? bounty.poolAddress : null);
  const resolved: ValuationContext = context ?? contextOf(snapshot.data);
  const valuation = bountiesContract.usdlValue(bounty, resolved);
  const pending = valuation === null && resolveSelf && snapshot.isPending;
  const kind = bountiesContract.rewardAssetKind(bounty.assetAddress);
  const token = resolved.token && resolved.token.address.toLowerCase() === bounty.assetAddress.toLowerCase() ? resolved.token : null;
  const symbol = kind === 'usdl' ? 'USDL' : displayCoinText(token?.symbol, bounty.assetAddress);
  const amount = kind === 'usdl'
    ? formatUsdl(bounty.budgetRaw, { decimals: bountiesContract.usdlDecimals, compact: true })
    : token && token.decimals !== null ? formatTokenAmount(bounty.budgetRaw, token.decimals) : null;
  const amountText = amount !== null ? kind === 'usdl' ? amount : `${amount} ${symbol}` : symbol;

  if (layout === 'stacked') {
    return (
      <div data-reward-layout="stacked" className={cn('flex min-w-0 flex-col gap-0.5', className)}>
        {valuation ? (
          <span data-numeric className="text-md font-semibold tabular-nums text-success">
            {valuation.exact ? null : <span title="Estimated from the coin's market cap"><span aria-hidden="true">~</span><span className="sr-only">approximately </span></span>}
            {formatCompactUsd(valuation.usdlRaw, { raw: true, compact: true })}
          </span>
        ) : pending ? (
          <Skeleton width={surfaceSpacing(18)} height={surfaceSpacing(5)} label="Loading reward value" />
        ) : (
          <span className="text-xs text-text-faint">Value not available yet</span>
        )}
        <span data-numeric className="min-w-0 truncate text-xs tabular-nums text-text-muted" title={symbol}><span className="sr-only">Reward </span>{amountText}</span>
      </div>
    );
  }

  return (
    <div className={cn('flex flex-wrap items-center gap-2', className)}>
      {valuation ? (
        <span data-numeric className={cn('font-bold tabular-nums text-success', size === 'lg' ? 'text-xl' : 'text-lg')}>
          {valuation.exact ? null : <span title="Estimated from the coin's market cap"><span aria-hidden="true">~</span><span className="sr-only">approximately </span></span>}
          {formatCompactUsd(valuation.usdlRaw, { raw: true, compact: true })}
        </span>
      ) : pending ? (
        <Skeleton width={surfaceSpacing(18)} height={surfaceSpacing(size === 'lg' ? 7 : 6)} label="Loading reward value" />
      ) : (
        <span className="text-xs text-text-faint">Value not available yet</span>
      )}
      <Chip variant="token">
        <span className="sr-only">Reward </span>
        <span className="min-w-0 truncate" title={symbol}>{amountText}</span>
      </Chip>
    </div>
  );
}
