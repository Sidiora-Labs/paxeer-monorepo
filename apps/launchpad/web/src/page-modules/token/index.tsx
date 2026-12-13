'use client';
import { PendingPool, PendingSnapshot, seedFor, consumeSeed, prepareChart } from '@/core/market/coin-navigation';
import { use, useEffect, useMemo, useState } from 'react';
import { dehydrate, HydrationBoundary, QueryClient } from '@tanstack/react-query';
import type { PoolSnapshot } from '@/core/market/pool-resolver';
import { poolListing, poolSpotPrice } from '@/core/market/pool-listings';
import { dataApiUrl } from '@/core/sdk-config';
import { queryKeys } from '@/core/query-keys';
import type { HoldersPage } from '@/core/market/holders-reader';
import type { InitialPoolStreams } from '@/core/clients/livestream-api';
import type { InitialChainRevenue } from '@/widgets/holder-rewards/chain-revenue-reader';
import TokenMarketLayout from '@/widgets/trading/token-market-layout';
import { snapshotError, type CoinSnapshotFailure } from './snapshot-failure';

export type { CoinSnapshotFailure } from './snapshot-failure';
// Overlap the client chunk with the server snapshot on direct visits.
if (typeof window !== 'undefined') prepareChart();
export interface CoinInitialSnapshot {
  data: PoolSnapshot | null;
  failure: CoinSnapshotFailure | null;
  updatedAt: number;
  holders?: { origin: string; data: HoldersPage | null; failure: CoinSnapshotFailure | null };
  streams?: InitialPoolStreams;
  revenue?: InitialChainRevenue;
}
interface TokenModuleProps { poolAddress: string; initialSnapshot?: CoinInitialSnapshot; pending?: Promise<CoinInitialSnapshot>; }

/** Coin page module; the layout resolves the pool or token address through usePoolSnapshot. */
export default function TokenModule({ poolAddress, initialSnapshot, pending }: TokenModuleProps) {
  const [seed] = useState(() => seedFor(poolAddress));
  const [answer, setAnswer] = useState<CoinInitialSnapshot>();
  useEffect(() => {
    if (!seed || !pending) return;
    consumeSeed(seed);
    let active = true;
    void pending.then(value => { if (active) setAnswer(value); }, () => {
      if (active) setAnswer({ data: null, failure: null, updatedAt: Date.now() });
    });
    return () => { active = false; };
  }, [pending, seed]);
  // Direct visits still suspend for the server snapshot. List visits keep the
  // same mounted chart while the streamed data reaches the hydration boundary.
  if (pending) initialSnapshot = seed ? answer : use(pending);
  const state = useMemo(() => {
    if (!initialSnapshot) return undefined;
    const cache = new QueryClient();
    const queryKey = queryKeys.poolSnapshot(poolAddress);
    if (initialSnapshot.data) {
      cache.setQueryData(queryKey, initialSnapshot.data, { updatedAt: initialSnapshot.updatedAt });
      const { reserves } = initialSnapshot.data;
      if (reserves) {
        const listing = poolListing(reserves.pool);
        const detail = { ...listing, spotPrice: poolSpotPrice(reserves.pool, reserves.decimals) };
        const origin = dataApiUrl('');
        cache.setQueryData(queryKeys.poolListing(origin, listing.poolAddress), listing, { updatedAt: initialSnapshot.updatedAt });
        cache.setQueryData(queryKeys.poolDetailListings(origin, [listing.poolAddress]), {
          listings: { [listing.poolAddress]: detail }, omissions: {},
        }, { updatedAt: initialSnapshot.updatedAt });
      }
      const metadata = initialSnapshot.data.metadata;
      if (metadata) cache.setQueryData(['metadata-v2', 125, initialSnapshot.data.pool.tokenAddress], metadata, { updatedAt: initialSnapshot.updatedAt });
    } else if (initialSnapshot.failure) {
      cache.getQueryCache().build(cache, { queryKey }).setState({
        status: 'error', error: snapshotError(initialSnapshot.failure, poolAddress), errorUpdatedAt: initialSnapshot.updatedAt, fetchStatus: 'idle',
      });
    }
    const holders = initialSnapshot.holders;
    if (holders && initialSnapshot.data) {
      const key = queryKeys.holders(holders.origin, initialSnapshot.data.pool.poolAddress, null);
      if (holders.data) cache.setQueryData(key, holders.data, { updatedAt: initialSnapshot.updatedAt });
      else if (holders.failure) cache.getQueryCache().build(cache, { queryKey: key }).setState({
        status: 'error', error: snapshotError(holders.failure, poolAddress), errorUpdatedAt: initialSnapshot.updatedAt, fetchStatus: 'idle',
      });
    }
    return dehydrate(cache, { shouldDehydrateQuery: () => true });
  }, [poolAddress, initialSnapshot]);
  return (
    <PendingPool.Provider value={pending && !initialSnapshot ? poolAddress : null}>
      <PendingSnapshot.Provider value={pending}>
      <HydrationBoundary state={state}>
        <TokenMarketLayout seed={seed} poolAddress={poolAddress} initialStreams={initialSnapshot?.streams} initialRevenue={initialSnapshot?.revenue} />
      </HydrationBoundary>
      </PendingSnapshot.Provider>
    </PendingPool.Provider>
  );
}
