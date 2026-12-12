import { HttpError, type Operations, type V2ContractTypes } from '@kindle/sdk';
import { marketAddress } from '@/page-modules/token/market-session';
import { toUnsupported, type Unsupported } from './unsupported';
import { userFacingMessage } from '@/core/user-facing-error';
import type { PoolStats } from './use-stats-batch';
import { parseAbi, type Address } from 'viem';
import { CORE_DEPLOYMENT } from '@/core/network/deployment';
import { getPaxeerRpcUrl } from '@/core/rpc';
import { getPublicClient } from '@/core/wallet-sdk/client';

export type { PoolStats };
export type Token = V2ContractTypes['Token'];
export type MetadataGetData = V2ContractTypes['MetadataGetData'];
export type SearchResult = V2ContractTypes['SearchResult'];

export interface PoolIdentity { chainId: '125'; poolAddress: string; tokenAddress: string }

export interface PoolSnapshot {
  pool: PoolIdentity;
  token: Token | null;
  metadata: MetadataGetData | null;
  metadataError?: string;
  stats: PoolStats | null;
  /** Pool creator and creation time from the IF_POOL_DETAIL registry row; null when the detail is not served. */
  creator: string | null;
  createdAt: string | null;
  generatedAt: string;
  /** Quality of the envelope the stats came from (`stale` while the canonical source is behind); null without stats. */
  quality?: PoolDetailResponse['quality'] | null;
  /** Source watermark of that envelope; its observedAt is the chain time the stats stand at. */
  watermark?: V2ContractTypes['Watermark'] | null;
  resolvedBy: 'detail' | 'search';
  /** `registry` is the IF_POOL_DETAIL marker when the detail (creator, creation time) is not served; null when it is. */
  unavailable: { stats: Unsupported | null; metadata: Unsupported | null; registry: Unsupported | null };
}

/** A pool as the on-chain registry records it (`getPoolMetadata`). */
export interface PoolRegistryEntry { poolAddress: string; tokenAddress: string; creator: string; createdBlock: string }
/** Reads the registry entry of `pool`; null when the registry has no such pool. */
export type PoolRegistryReader = (pool: string, signal?: AbortSignal) => Promise<PoolRegistryEntry | null>;

/**
 * The resolver reads v2 routes through `operations`. `registry`, when given, is asked only after
 * pool detail and search both miss, to tell a coin the indexer has not reached from no coin.
 */
export interface ResolverDeps { operations: Operations; registry?: PoolRegistryReader; onChartPool?: (pool: string) => void }

export class PoolNotFoundError extends Error {
  readonly code = 'POOL_NOT_FOUND';
  readonly status = 404;
  constructor(readonly address: string) { super(`No pool or token on chain 125 at ${address}`); }
}

/** Detail and search miss, but the on-chain registry knows the pool: it exists and is not indexed yet. */
export class PoolIndexingError extends Error {
  readonly code = 'POOL_INDEXING';
  constructor(readonly entry: PoolRegistryEntry) {
    super(`Pool ${entry.poolAddress} on chain 125 is not indexed yet`);
    this.name = 'PoolIndexingError';
  }
}

const registryAbi = parseAbi(['function getPoolMetadata(address pool) view returns ((address creator,address token,address optical,uint256 nftId,uint256 createdAt,uint256 createdBlock))']);
const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000';

/** The chain-backed registry reader: `getPoolMetadata` on the deployment's pool registry. An unknown pool reads as zeros. */
export const readPoolRegistry: PoolRegistryReader = async (pool, signal) => {
  const candidate = address(pool);
  if (!candidate) return null;
  const entry = await getPublicClient(getPaxeerRpcUrl(), signal).readContract({ address: CORE_DEPLOYMENT.poolRegistry as Address, abi: registryAbi, functionName: 'getPoolMetadata', args: [candidate as Address] });
  const token = address(entry.token), creator = address(entry.creator);
  if (!token || !creator || token === ZERO_ADDRESS || creator === ZERO_ADDRESS) return null;
  return { poolAddress: candidate, tokenAddress: token, creator, createdBlock: entry.createdBlock.toString() };
};

/** The registry entry for an address detail and search both missed; a failed read counts as a miss. */
export async function registryFallback(pool: string, registry: PoolRegistryReader, signal?: AbortSignal): Promise<PoolRegistryEntry | null> {
  try { return await registry(marketAddress(pool), signal); }
  catch (error) {
    if (signal?.aborted) throw error;
    return null;
  }
}

export class PoolUnavailableError extends Error {
  readonly code = 'CAPABILITY_UNAVAILABLE';
  constructor(readonly operation: string, readonly status: number | null) {
    super('This coin is not available yet');
    this.name = 'PoolUnavailableError';
  }
}

const address = (value: unknown): string | null => typeof value === 'string' && /^0x[0-9a-fA-F]{40}$/.test(value) ? value.toLowerCase() : null;

type PoolDetailResponse = V2ContractTypes['PoolDetailResponse'];

/**
 * IF_POOL_DETAIL `GET /v2/pools/{p}` (core/api/internal/rest/pool_reads.go
 * poolDetail) as the pool-input probe, with the guards of useMarketDetail.
 * `value` is null with `unavailable` set when the address is not a served
 * pool: 404 NOT_FOUND (no registry row, or a token address), or a not-served
 * status (503 DEPENDENCY_UNAVAILABLE before the stats projection exists, 501
 * / bare 404 where the route is not deployed). Any other failure surfaces.
 */
export async function fetchPoolDetail(poolAddress: string, deps: Pick<ResolverDeps, 'operations'>, signal?: AbortSignal): Promise<{ value: PoolDetailResponse | null; unavailable: Unsupported | null }> {
  const pool = marketAddress(poolAddress);
  let response: PoolDetailResponse;
  try {
    response = await deps.operations.call('IF_POOL_DETAIL', { path: { poolAddress: pool } }, { signal });
  } catch (error) {
    const marker = toUnsupported('IF_POOL_DETAIL', error);
    if (marker) return { value: null, unavailable: error instanceof HttpError ? { ...marker, message: error.code } : marker };
    throw error;
  }
  const { pool: row, token, stats } = response.data;
  if (response.quality === 'quarantined' || response.watermark?.integrity === 'quarantined' || stats.watermark.integrity === 'quarantined') throw new Error('Pool integrity quarantined');
  if (row.chainId !== '125' || marketAddress(row.poolAddress) !== pool || marketAddress(stats.poolAddress) !== pool || marketAddress(row.tokenAddress) !== marketAddress(token.address)) throw new Error('Pool identity disagreement');
  return { value: response, unavailable: null };
}

async function searchHit(input: string, type: 'pool' | 'token', deps: ResolverDeps, signal?: AbortSignal): Promise<SearchResult | null> {
  const response = await deps.operations.call('IF_SEARCH', { query: { q: input, type, limit: 10 } }, { signal });
  if (response.quality === 'quarantined') throw new Error('Search integrity quarantined');
  for (const item of response.data.items) {
    if (item.kind !== type) continue;
    if (type === 'token' && address(item.tokenAddress) === input && address(item.poolAddress)) return item;
    if (type === 'pool' && address(item.poolAddress) === input && address(item.tokenAddress)) return item;
  }
  return null;
}

export interface ResolvedIdentity { identity: PoolIdentity; detail: PoolDetailResponse | null; resolvedBy: 'detail' | 'search'; detailUnavailable: Unsupported | null }

/**
 * Resolve a `/coin/[address]` input, which may be a pool or a token address,
 * to its pool identity using served v2 routes only. Chart requests check
 * aliases first so history can start with detail. Other callers use IF_POOL_DETAIL first
 * (pool input), then IF_SEARCH by token and by pool. A pool whose detail is
 * not served yet (503 before its stats projection exists) still resolves
 * through search, with the detail marked unavailable.
 */
export async function resolvePoolIdentity(input: string, deps: ResolverDeps, signal?: AbortSignal): Promise<ResolvedIdentity> {
  const candidate = marketAddress(input);
  // A coin URL may be a token alias. Resolve it before issuing pool-only reads.
  const alias = deps.onChartPool
    ? await optional('IF_SEARCH', () => searchHit(candidate, 'token', deps, signal)).catch(error => {
        // A search outage must not break direct pool links. Preserve the
        // original error if direct detail also misses.
        if (signal?.aborted) throw error;
        return { value: null, unavailable: null, error };
      })
    : null;
  if (alias?.value) {
    const pool = address(alias.value.poolAddress) as string;
    deps.onChartPool?.(pool);
    const resolved = await fetchPoolDetail(pool, deps, signal);
    if (resolved.value && marketAddress(resolved.value.data.pool.tokenAddress) !== candidate) throw new Error('Pool identity disagreement');
    return { identity: { chainId: '125', poolAddress: pool, tokenAddress: candidate }, detail: resolved.value, resolvedBy: 'search', detailUnavailable: resolved.unavailable };
  }
  const needsConfirmation = alias && (alias.unavailable || 'error' in alias);
  if (!needsConfirmation) deps.onChartPool?.(candidate);
  const direct = await fetchPoolDetail(candidate, deps, signal);
  const detail = direct.value;
  if (needsConfirmation && detail) deps.onChartPool?.(candidate);
  if (detail) return { identity: { chainId: '125', poolAddress: candidate, tokenAddress: marketAddress(detail.data.pool.tokenAddress) }, detail, resolvedBy: 'detail', detailUnavailable: null };
  if (alias && 'error' in alias) throw alias.error;
  const byToken = alias ?? await optional('IF_SEARCH', () => searchHit(candidate, 'token', deps, signal));
  if (byToken.value) {
    const pool = address(byToken.value.poolAddress) as string;
    const resolved = await fetchPoolDetail(pool, deps, signal);
    if (resolved.value && marketAddress(resolved.value.data.pool.tokenAddress) !== candidate) throw new Error('Pool identity disagreement');
    return { identity: { chainId: '125', poolAddress: pool, tokenAddress: candidate }, detail: resolved.value, resolvedBy: 'search', detailUnavailable: resolved.unavailable };
  }
  const byPool = await optional('IF_SEARCH', () => searchHit(candidate, 'pool', deps, signal));
  if (alias?.unavailable && byPool.value) deps.onChartPool?.(candidate);
  if (byPool.value) return { identity: { chainId: '125', poolAddress: candidate, tokenAddress: address(byPool.value.tokenAddress) as string }, detail: null, resolvedBy: 'search', detailUnavailable: direct.unavailable };
  const unavailable = direct.unavailable?.status !== 404 ? direct.unavailable : byToken.unavailable ?? byPool.unavailable;
  if (unavailable) throw new PoolUnavailableError(unavailable.operation, unavailable.status);
  const onChain = deps.registry ? await registryFallback(candidate, deps.registry, signal) : null;
  if (onChain) throw new PoolIndexingError(onChain);
  throw new PoolNotFoundError(candidate);
}

async function optional<T>(operation: string, load: () => Promise<T>): Promise<{ value: T | null; unavailable: Unsupported | null }> {
  try { return { value: await load(), unavailable: null }; }
  catch (error) {
    const marker = toUnsupported(operation, error);
    if (marker) return { value: null, unavailable: marker };
    throw error;
  }
}

async function optionalMetadata(token: string, deps: ResolverDeps, signal?: AbortSignal) {
  let response: V2ContractTypes['MetadataGetResponse'];
  try {
    response = await deps.operations.call('IF_METADATA_GET', { path: { tokenAddress: token } }, { signal });
  } catch (error) {
    if (signal?.aborted) throw error;
    const unavailable = toUnsupported('IF_METADATA_GET', error);
    return { value: null, unavailable, error: unavailable ? undefined : userFacingMessage(error) };
  }
  if (response.quality === 'quarantined' || response.watermark?.integrity === 'quarantined' || marketAddress(response.data.token.address) !== token) throw new Error('Metadata identity disagreement or integrity quarantine');
  return { value: response, unavailable: null };
}

/**
 * Full snapshot for the coin page from served v2 routes: identity and registry
 * facts (IF_POOL_DETAIL), stats (from the detail, else IF_STATS), metadata
 * (IF_METADATA_GET, else the detail token).
 */
export async function resolvePoolSnapshot(input: string, deps: ResolverDeps, signal?: AbortSignal, onIdentity?: (pool: string, detail: PoolDetailResponse | null) => void): Promise<PoolSnapshot> {
  const resolved = await resolvePoolIdentity(input, deps, signal);
  const { poolAddress: pool, tokenAddress: token } = resolved.identity;
  onIdentity?.(pool, resolved.detail);
  const detail = resolved.detail;
  const [stats, metadata] = await Promise.all([
    detail
      ? Promise.resolve({ value: { data: { stats: detail.data.stats }, generatedAt: detail.generatedAt, quality: detail.quality, watermark: detail.watermark }, unavailable: null })
      : optional('IF_STATS', async () => {
        const response = await deps.operations.call('IF_STATS', { path: { poolAddress: pool } }, { signal });
        if (response.quality === 'quarantined' || response.watermark?.integrity === 'quarantined' || response.data.stats.watermark.integrity === 'quarantined') throw new Error('Statistics integrity quarantined');
        if (marketAddress(response.data.stats.poolAddress) !== pool) throw new Error('Statistics identity disagreement');
        return response;
      }),
    optionalMetadata(token, deps, signal),
  ]);
  const registry = detail?.data.pool;
  return {
    pool: resolved.identity,
    token: metadata.value?.data.token ?? detail?.data.token ?? null,
    metadata: metadata.value?.data ?? null,
    ...(metadata.error ? { metadataError: metadata.error } : {}),
    stats: (stats.value?.data.stats as PoolStats | undefined) ?? null,
    creator: registry ? marketAddress(registry.creator) : null,
    createdAt: registry?.createdAt ?? null,
    generatedAt: stats.value?.generatedAt ?? metadata.value?.generatedAt ?? new Date().toISOString(),
    quality: stats.value?.quality ?? null,
    watermark: stats.value?.watermark ?? null,
    resolvedBy: resolved.resolvedBy,
    unavailable: { stats: stats.unavailable, metadata: metadata.unavailable, registry: resolved.detailUnavailable },
  };
}
