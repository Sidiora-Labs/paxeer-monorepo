'use client';
import { displayCoinText } from '@/utils/coin-text';
import { useCallback, useEffect, useMemo, useRef, useState, type RefCallback } from 'react';
import type { UseQueryResult } from '@tanstack/react-query';
import { useRankings, type RankingCategory, type RankingsResponse } from '@/core/market/use-rankings';
import { useStatsBatch, statsByPool, type PoolStats } from '@/core/market/use-stats-batch';
import { usePoolListings, type PoolListing, type PoolListSort } from '@/core/market/pool-listings';
import { countNumber } from '@/core/market/market-units';
import { statsChanges, statsCirculatingMarketCap, statsMarketCap, statsShare, statsSpotPrice, type ChangeWindow, type StatValue } from '@/core/market/pool-stats-display';
import { loadable, type Loadable } from '@/core/market/unsupported';
import { useTokenMetadataBatch } from '@/hooks/market/use-token-metadata';
import type { TokenMetadata } from '@/widgets/home/types';
import { appendRankingPage, marketLimits } from '@/page-modules/token/market-session';
import { usdlNumber } from '@/page-modules/token/market-presentation';
import { poolPath } from '@/core/app-foundation/navigation';
import type { Stage } from '@/ui/primitives';
import { projectStats, type StatsProjectionFill, type StatsProjectionTrade } from '@/core/market/live-fill';
import { useTradePreviewLists, type Preview } from '@/page-modules/token/trade-preview';

export interface ExploreRow {
  poolAddress: string;
  tokenAddress: string | null;
  rank: number;
  name: string;
  symbol: string;
  image: string | null;
  href: string;
  /** Market cap in raw USDL (6 decimals): PoolStats.totalSupplyValuationUsdlRaw (price x total supply). */
  mcapRaw: string | null;
  mcap: number | null;
  /** Why the market cap is a dash (no trade yet, unverified supply, no stats); null with a value. */
  mcapReason: string | null;
  /** Secondary valuation: PoolStats.circulatingMarketCapUsdlRaw (price x circulating supply), raw USDL. */
  circulatingMcapRaw: string | null;
  volume24hRaw: string | null;
  volume24h: number | null;
  createdAtMs: number | null;
  ageMs: number | null;
  /** PoolStats.txCount24h, else buys24h + sells24h. */
  txns: number | null;
  /** Unique 24h traders (PoolStats.uniqueTraders24h). */
  traders: number | null;
  holders: number | null;
  /** Spot price in exact decimal USDL per whole token (PoolStats.spotPriceWad); null before the first trade. */
  price: string | null;
  priceReason: string | null;
  /** Window changes in percent, only on a complete baseline (the sortable values). */
  change5m: number | null;
  change1h: number | null;
  change6h: number | null;
  change24h: number | null;
  /** Every window's value or the reason it is a dash ('insufficient_history', unavailable, not served). */
  changes: Record<ChangeWindow, StatValue<number>>;
  /** Holder concentration in percent of total supply (top10HolderShareBps / creatorHoldingShareBps). */
  top10Share: number | null;
  devShare: number | null;
  sharesReason: string | null;
  stage: Stage | null;
  creator: string | null;
  description: string | null;
}

const dayMs = 86_400_000;

function finite(value: string | number | null | undefined): number | null {
  if (value === null || value === undefined || value === '') return null;
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : null;
}

/** The only stage the served data can prove: a pool created less than a day ago. */
export function stageFor(ageMs: number | null): Stage | null {
  return ageMs !== null && ageMs < dayMs ? 'new' : null;
}

export interface RowSources {
  poolAddress: string;
  rank: number;
  stats: PoolStats | null;
  /** Registry facts from IF_POOL_LIST / IF_POOL_DETAIL (token, creation time). */
  listing?: PoolListing | null;
  metadata: TokenMetadata | null;
  now: number;
}

/** Join one pool's ranking entry with its v2 stats, v2 listing and metadata. */
export function buildExploreRow({ poolAddress, rank, stats, listing = null, metadata, now }: RowSources): ExploreRow {
  const pool = poolAddress.toLowerCase();
  const tokenAddress = listing?.tokenAddress ?? metadata?.token_address?.toLowerCase() ?? null;
  const mcap = statsMarketCap(stats);
  const volume24hRaw = stats?.volume24hRaw ?? null;
  const createdAtMs = listing?.createdAtMs ?? (metadata?.created_at ? metadata.created_at : null);
  const ageMs = createdAtMs === null ? null : Math.max(0, now - createdAtMs);
  const buys = countNumber(stats?.buys24h), sells = countNumber(stats?.sells24h);
  const txns = countNumber(stats?.txCount24h) ?? (buys !== null && sells !== null ? buys + sells : null);
  const changes = statsChanges(stats);
  const price = statsSpotPrice(stats);
  const top10 = statsShare(stats, 'top10'), dev = statsShare(stats, 'creator');
  const name = displayCoinText(metadata?.name, tokenAddress ?? pool);
  const symbol = displayCoinText(metadata?.symbol, tokenAddress ?? pool);
  return {
    poolAddress: pool,
    tokenAddress,
    rank,
    name,
    symbol,
    image: metadata?.images?.logo ?? null,
    href: poolPath(125, pool),
    mcapRaw: mcap.value,
    mcap: mcap.value === null ? null : usdlNumber(mcap.value),
    mcapReason: mcap.reason,
    circulatingMcapRaw: statsCirculatingMarketCap(stats).value,
    volume24hRaw,
    volume24h: volume24hRaw === null ? null : usdlNumber(volume24hRaw),
    createdAtMs,
    ageMs,
    txns,
    traders: countNumber(stats?.uniqueTraders24h),
    holders: finite(stats?.holderCount),
    price: price.value,
    priceReason: price.reason,
    change5m: changes['5m'].value,
    change1h: changes['1h'].value,
    change6h: changes['6h'].value,
    change24h: changes['24h'].value,
    changes,
    top10Share: top10.value,
    devShare: dev.value,
    sharesReason: top10.reason ?? dev.reason,
    stage: stageFor(ageMs),
    creator: metadata?.creator ?? null,
    description: metadata?.description ?? null,
  };
}

function chunk(pools: readonly string[], start: number): string[] {
  return pools.slice(start, start + marketLimits.rankingPage);
}

function previewFill(preview: Preview, token: string, decimals: number): StatsProjectionFill {
  const row: StatsProjectionTrade = {
    position: preview.position,
    side: preview.side,
    tokenAmountRaw: preview.tokenAmountRaw,
    usdlAmountRaw: preview.usdlAmountRaw,
    feeRaw: undefined,
  };
  return {
    row,
    price: { baseAsset: { address: token, decimals, chainId: '125', currencyCode: null, kind: 'erc20' } },
    spotWad: BigInt(preview.priceWad),
    bypassWatermark: true,
  };
}

function streamOrder(a: Pick<Preview, 'sequence' | 'ordinal'>, b: Pick<Preview, 'sequence' | 'ordinal'>): number {
  const sequence = BigInt(a.sequence) - BigInt(b.sequence);
  if (sequence !== 0n) return sequence < 0n ? -1 : 1;
  const ordinal = BigInt(a.ordinal) - BigInt(b.ordinal);
  return ordinal < 0n ? -1 : ordinal > 0n ? 1 : 0;
}

export function previewAlreadyCounted(
  preview: Preview,
  upper: PoolStats['sourceUpperPosition'],
  earlyTrades: readonly Preview[] = [],
): boolean {
  const height = BigInt(preview.position.height) - BigInt(upper.height);
  if (height < 0n) return true;
  if (height > 0n) return false;
  if (preview.globalIndex !== '') return BigInt(preview.globalIndex) <= BigInt(upper.logIndex);
  if (preview.position.transactionHash.toLowerCase() === upper.transactionHash.toLowerCase()) return true;
  const upperEarly = earlyTrades.find(item => item.position.transactionHash.toLowerCase() === upper.transactionHash.toLowerCase());
  return upperEarly === undefined || streamOrder(preview, upperEarly) <= 0;
}

export interface ExploreRowsState {
  rows: ExploreRow[];
  snapshot: RankingsResponse | null;
  ranking: Loadable<RankingsResponse>;
  /** The first page is still loading and nothing has rendered yet. */
  loading: boolean;
  hasMore: boolean;
  loadingMore: boolean;
  moreError: Error | null;
  loadMore(): void;
  retryMore(): void;
  reload(): void;
  retrySources(): void;
  stats: Loadable<ReadonlyMap<string, PoolStats>>;
  /** Pool registry facts (token, creation time): IF_POOL_LIST / IF_POOL_DETAIL. */
  listings: Loadable<Record<string, PoolListing>>;
  metadata: Loadable<Record<string, TokenMetadata | null>>;
  enrichmentPending: boolean;
  /** Root element containing only this list's rendered pool rows. */
  visiblePoolRootRef: RefCallback<HTMLElement>;
}

const visiblePoolLimit = 12;

/** Tracks rendered ranking rows and publishes a stable, top-to-bottom subset. */
function useVisiblePoolSubset(pools: readonly string[], enabled: boolean): { visible: string[]; visiblePoolRootRef: RefCallback<HTMLElement> } {
  const [visible, setVisible] = useState<string[]>([]);
  const [root, setRoot] = useState<HTMLElement | null>(null);
  const visiblePoolRootRef = useCallback<RefCallback<HTMLElement>>(node => setRoot(node), []);
  const poolsRef = useRef(pools);
  poolsRef.current = pools;
  // Reordering ranking rows should update the published order through poolsRef
  // without rebuilding the observer or restarting its debounce timer.
  const poolsIdentity = useMemo(() => [...pools].sort().join(','), [pools]);
  useEffect(() => {
    if (!enabled || poolsRef.current.length <= 14 || !root || typeof IntersectionObserver === 'undefined') {
      setVisible([]);
      return;
    }
    let disposed = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const observed = new Set<Element>();
    const intersecting = new Set<string>();
    const publish = () => {
      timer = null;
      if (disposed || document.hidden) return;
      const next = poolsRef.current.filter(pool => intersecting.has(pool)).slice(0, visiblePoolLimit);
      setVisible(current => {
        const nextSet = new Set(next);
        // Keep an existing subscription while it still covers every visible row.
        if (next.every(pool => current.includes(pool))) return current;
        if (current.length === next.length && current.every(pool => nextSet.has(pool))) return current;
        return next;
      });
    };
    const schedule = () => {
      if (timer !== null) clearTimeout(timer);
      timer = setTimeout(publish, 1000);
    };
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        const pool = (entry.target as HTMLElement).dataset.pool?.toLowerCase();
        if (!pool) continue;
        if (entry.isIntersecting) intersecting.add(pool);
        else intersecting.delete(pool);
      }
      schedule();
    });
    const observeRows = () => {
      for (const node of root.querySelectorAll<HTMLElement>('[data-pool]')) {
        const pool = node.dataset.pool?.toLowerCase();
        if (pool && poolsRef.current.includes(pool) && !observed.has(node)) { observed.add(node); observer.observe(node); }
      }
    };
    observeRows();
    const mutations = new MutationObserver(observeRows);
    mutations.observe(root, { childList: true, subtree: true });
    const onVisibility = () => { if (!document.hidden) { observeRows(); schedule(); } };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      disposed = true;
      if (timer !== null) clearTimeout(timer);
      mutations.disconnect(); observer.disconnect(); observed.clear();
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [poolsIdentity, enabled, root]);
  return { visible, visiblePoolRootRef };
}

function mergeLoadable<A, B>(a: Loadable<A>, b: Loadable<B> | null, merge: (x: A, y: B | null) => A): Loadable<A> {
  if (b === null) return a;
  if (a.state !== 'ready') return a;
  if (b.state === 'ready') return { state: 'ready', data: merge(a.data, b.data) };
  return b.state === 'loading' ? a : b;
}

const listSorts: ReadonlySet<string> = new Set<PoolListSort>(['new', 'volume', 'trending']);

/**
 * Ranking snapshot pages for one category (IF_RANKINGS, appended with
 * appendRankingPage) enriched with IF_STATS_BATCH (two fixed 50-pool
 * chunks, the snapshot cap is 100), the pool listings (IF_POOL_LIST for the
 * categories it orders, IF_POOL_DETAIL otherwise; session-cached) and the
 * metadata batch. Every source keeps its own Loadable so a 503 on one never
 * blanks the others.
 */
export function useExploreRows(category: RankingCategory, enabled = true): ExploreRowsState {
  const [cursor, setCursor] = useState<string | null>(null);
  const [accumulated, setSnapshot] = useState<RankingsResponse | null>(null);
  const [conflict, setConflict] = useState<Error | null>(null);
  const snapshotRef = useRef<RankingsResponse | null>(null);
  const query = useRankings(category, cursor, undefined, enabled);
  // A dehydrated first page can render on the server. Effects only run in the browser.
  const snapshot = cursor === null && query.data?.data.snapshot.category === category
    ? query.data
    : accumulated;

  useEffect(() => {
    setCursor(null); setSnapshot(null); setConflict(null); snapshotRef.current = null;
  }, [category]);

  useEffect(() => {
    if (!query.data || query.data.data.snapshot.category !== category) return;
    try {
      const next = appendRankingPage(cursor === null ? null : snapshotRef.current, query.data);
      snapshotRef.current = next; setSnapshot(next); setConflict(null);
    } catch (error) {
      setConflict(error instanceof Error ? error : new Error(String(error)));
    }
  }, [query.data, query.dataUpdatedAt, cursor, category]);

  const pools = useMemo(() => snapshot?.data.snapshot.items.map(item => item.poolAddress.toLowerCase()) ?? [], [snapshot]);
  const { visible: visiblePools, visiblePoolRootRef } = useVisiblePoolSubset(pools, enabled);
  const first = useMemo(() => chunk(pools, 0), [pools]);
  const second = useMemo(() => chunk(pools, marketLimits.rankingPage), [pools]);
  const firstVisible = useMemo(() => visiblePools.filter(pool => first.includes(pool)), [visiblePools, first]);
  const secondVisible = useMemo(() => firstVisible.length === 0 ? visiblePools.filter(pool => second.includes(pool)) : [], [firstVisible.length, visiblePools, second]);
  const statsA = useStatsBatch(first, firstVisible);
  const statsB = useStatsBatch(second, secondVisible);
  const listings = usePoolListings(pools, listSorts.has(category) ? category as PoolListSort : undefined);
  // Query keys include the complete pool/token set. Keep successful per-address
  // enrichment available while a changed key is pending, then only apply it to
  // pools still present in the current ranking.
  const listingCache = useRef(new Map<string, PoolListing>());
  const metadataCache = useRef(new Map<string, TokenMetadata | null>());
  if (listings.data) {
    for (const [pool, listing] of Object.entries(listings.data)) listingCache.current.set(pool.toLowerCase(), listing);
  }
  const tokens = useMemo(() => pools.map(pool => listings.data?.[pool]?.tokenAddress ?? listingCache.current.get(pool)?.tokenAddress ?? null).filter((value): value is string => value !== null), [pools, listings.data]);
  const metadata = useTokenMetadataBatch(tokens);
  if (metadata.data) {
    for (const [token, value] of Object.entries(metadata.data)) metadataCache.current.set(token.toLowerCase(), value);
  }

  const byPool = useMemo(() => {
    const map = new Map(statsByPool(statsA.data));
    for (const [address, row] of statsByPool(statsB.data)) map.set(address, row);
    return map as ReadonlyMap<string, PoolStats>;
  }, [statsA.data, statsB.data]);

  const previewRows = useTradePreviewLists(pools, enabled);
  const projectedByPool = useMemo(() => {
    let projected: Map<string, PoolStats> | undefined;
    for (const [pool, previews] of previewRows) {
      const served = byPool.get(pool);
      if (!served || previews.length === 0) continue;
      const listing = listings.data?.[pool] ?? listingCache.current.get(pool);
      const token = listing?.tokenAddress;
      const tokenKey = token?.toLowerCase();
      const decimals = tokenKey ? metadata.data?.[tokenKey]?.decimals ?? metadataCache.current.get(tokenKey)?.decimals : undefined;
      const tokenDecimals = typeof decimals === 'number' ? decimals : null;
      if (!token || tokenDecimals === null || !Number.isInteger(tokenDecimals) || tokenDecimals < 0 || tokenDecimals > 77) continue;
      let next = projected?.get(pool) ?? served;
      const ordered = [...previews].sort((a, b) => {
        const height = BigInt(a.position.height) - BigInt(b.position.height);
        return height === 0n ? streamOrder(a, b) : height < 0n ? -1 : 1;
      });
      for (const preview of ordered) {
        if (!previewAlreadyCounted(preview, next.sourceUpperPosition, previews)) next = projectStats(next, previewFill(preview, token, tokenDecimals));
      }
      if (next !== served) {
        projected ??= new Map(byPool);
        projected.set(pool, next);
      }
    }
    return (projected ?? byPool) as ReadonlyMap<string, PoolStats>;
  }, [byPool, previewRows, listings.data, metadata.data]);

  const rows = useMemo(() => {
    const now = Date.now();
    const omissions = listings.omissions ?? {};
    return (snapshot?.data.snapshot.items ?? []).map(item => {
      const pool = item.poolAddress.toLowerCase();
      const listing = listings.data?.[pool] ?? (omissions[pool] ? null : listingCache.current.get(pool) ?? null);
      const token = listing?.tokenAddress ?? null;
      const tokenKey = token?.toLowerCase() ?? null;
      const tokenMetadata = tokenKey
        ? metadata.data?.[tokenKey] ?? metadataCache.current.get(tokenKey) ?? null
        : null;
      return buildExploreRow({ poolAddress: pool, rank: item.rank, stats: projectedByPool.get(pool) ?? null, listing, metadata: tokenMetadata, now });
    });
  }, [snapshot, projectedByPool, listings.data, listings.omissions, metadata.data]);

  const loadMore = useCallback(() => {
    const next = snapshotRef.current?.nextCursor ?? null;
    if (next !== null && !query.isFetching) setCursor(next);
  }, [query.isFetching]);
  const reload = useCallback(() => {
    setCursor(null); setConflict(null);
    if (cursor === null) void query.refetch();
  }, [cursor, query]);
  const retryMore = useCallback(() => { void query.refetch(); }, [query]);

  const firstPageFailed = cursor === null && query.status === 'error';
  const ranking: Loadable<RankingsResponse> = conflict
    ? { state: 'error', error: conflict, retry: reload }
    : snapshot && !firstPageFailed
      ? { state: 'ready', data: snapshot }
      : loadable(query, 'IF_RANKINGS');
  const moreError = cursor !== null && query.status === 'error' ? (query.error instanceof Error ? query.error : new Error(String(query.error))) : null;

  const statsLoadable = pools.length === 0
    ? { state: 'ready' as const, data: byPool }
    : mergeLoadable(loadable(statsA as UseQueryResult<unknown>, 'IF_STATS_BATCH') as Loadable<unknown> as Loadable<ReadonlyMap<string, PoolStats>>, second.length > 0 ? loadable(statsB as UseQueryResult<unknown>, 'IF_STATS_BATCH') as Loadable<unknown> as Loadable<ReadonlyMap<string, PoolStats>> : null, () => byPool);
  const statsReady: Loadable<ReadonlyMap<string, PoolStats>> = statsLoadable.state === 'ready' ? { state: 'ready', data: byPool } : statsLoadable;

  return {
    rows,
    snapshot,
    ranking,
    loading: snapshot === null && conflict === null && query.status !== 'error',
    hasMore: snapshot !== null && snapshot.nextCursor !== null && conflict === null,
    loadingMore: cursor !== null && query.isFetching,
    moreError,
    loadMore,
    retryMore,
    reload,
    retrySources() {
      if (first.length) void statsA.refetch();
      if (second.length) void statsB.refetch();
      if (pools.length) void listings.refetch();
      if (tokens.length) void metadata.refetch();
    },
    stats: statsReady,
    listings: pools.length === 0 ? { state: 'ready', data: {} } : loadable(listings, 'IF_POOL_DETAIL'),
    metadata: tokens.length === 0 ? { state: 'ready', data: {} } : loadable(metadata, 'LEGACY_METADATA_BATCH'),
    enrichmentPending: pools.length > 0 && (statsA.isPending || (second.length > 0 && statsB.isPending) || listings.isPending || (tokens.length > 0 && metadata.isPending)),
    visiblePoolRootRef,
  };
}
