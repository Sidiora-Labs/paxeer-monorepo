'use client';
import { useCallback, useContext, useEffect, useRef, useState } from 'react';
import { QueryClientContext } from '@tanstack/react-query';
import type { Operations, V2ContractTypes } from '@kindle/sdk';
import { displayCoinText } from '@/utils/coin-text';
import { dataApiUrl, metadataApiUrl } from '@/core/sdk-config';
import { fetchStatsBatch, type PoolStats } from '@/core/market/use-stats-batch';
import { statsSpotPrice, statsMarketCap } from '@/core/market/pool-stats-display';
import { marketLimits } from '@/page-modules/token/market-session';
import { reportUserFacingError } from '@/core/user-facing-error';
import { useDebouncedValue } from '@/hooks/ui/use-debounced-value';
import type { TokenMetadata } from '@/widgets/home/types';

export interface TokenInfo {
  tokenAddress: string;
  poolAddress: string;
  name: string;
  symbol: string;
  logo: string | null;
  price: number | null;
  marketCap: number | null;
}

/**
 * Pools per picker page. One statistics batch serves at most
 * `marketLimits.rankingPage` (50) pools, so a page of 50 is read with three
 * requests: the pool list page, one statistics batch and one names batch.
 */
export const SWAP_PAGE_LIMIT = marketLimits.rankingPage;
/** Coins one server search asks for. */
export const SWAP_SEARCH_LIMIT = 10;
/** Quiet time after the last keystroke before the server is asked. */
export const SWAP_SEARCH_DEBOUNCE_MS = 300;
const NAMES_RESPONSE_BYTES = 1024 * 1024;
const ADDRESS = /^0x[0-9a-f]{40}$/;

/** Raw integer string scaled by `decimals` to a display number (read-only presentation). */
function scaledNumber(raw: string | null, decimals: number): number {
  if (raw === null || !/^(0|[1-9][0-9]*)$/.test(raw)) return 0;
  const padded = raw.padStart(decimals + 1, '0');
  return Number(`${padded.slice(0, -decimals)}.${padded.slice(-decimals)}`);
}

export type SwapStats = { price: number | null; marketCap: number | null };

export function swapStats(row: PoolStats | null | undefined): SwapStats {
  const spot = statsSpotPrice(row).value;
  const marketCap = statsMarketCap(row).value;
  return { price: spot === null ? null : Number(spot), marketCap: marketCap === null ? null : scaledNumber(marketCap, 6) };
}

export function swapTokenInfo(poolAddress: string, tokenAddress: string, meta: TokenMetadata | null, stats: SwapStats | null, served?: { name: string; symbol: string } | null): TokenInfo {
  return {
    tokenAddress,
    poolAddress,
    name: displayCoinText(meta?.name || served?.name, tokenAddress),
    symbol: displayCoinText(meta?.symbol || served?.symbol, tokenAddress),
    logo: meta?.images?.logo || null,
    price: stats?.price ?? null,
    marketCap: stats?.marketCap ?? null,
  };
}

/** Optional enrichment (prices, names): a failed read leaves the coin listed without it. */
export async function bestEffort<T>(read: () => Promise<T>, fallback: T, signal: AbortSignal): Promise<T> {
  try { return await read(); }
  catch (error) {
    if (signal.aborted) throw error;
    return fallback;
  }
}

// ── Names ───────────────────────────────────────────────────────

export class SwapNamesUnavailable extends Error {
  constructor(readonly status: number | null) {
    super('Coin names unavailable');
    this.name = 'SwapNamesUnavailable';
  }
}

async function boundedJson(response: Response): Promise<unknown> {
  if (!response.body) throw new SwapNamesUnavailable(response.status);
  const reader = response.body.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > NAMES_RESPONSE_BYTES) throw new SwapNamesUnavailable(response.status);
      parts.push(value);
    }
  } finally { await reader.cancel(); }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const part of parts) { bytes.set(part, offset); offset += part.length; }
  try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
  catch { throw new SwapNamesUnavailable(response.status); }
}

function checkedLogo(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 2048) return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password ? value : null;
  } catch { return null; }
}

function checkedName(value: unknown, token: string): TokenMetadata | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  if (typeof row.token_address !== 'string' || row.token_address.toLowerCase() !== token) return null;
  const text = (field: unknown) => typeof field === 'string' && field.length <= 256 ? field : null;
  const images = row.images && typeof row.images === 'object' && !Array.isArray(row.images) ? row.images as Record<string, unknown> : null;
  return { token_address: token, name: text(row.name), symbol: text(row.symbol), images: { logo: checkedLogo(images?.logo) } } as TokenMetadata;
}

/**
 * Names and logos of up to 100 tokens in ONE metadata batch request
 * (`GET /metadata/batch`). There is no per-token fallback: a batch that is not
 * served throws, and the rows show the short address instead.
 */
export async function fetchSwapNames(tokens: readonly string[], signal: AbortSignal): Promise<Record<string, TokenMetadata | null>> {
  const unique = [...new Set(tokens.map(token => token.toLowerCase()).filter(token => ADDRESS.test(token)))];
  if (unique.length === 0) return {};
  if (unique.length > 100) throw new RangeError('Names batch exceeds 100 tokens');
  const response = await fetch(metadataApiUrl(`/metadata/batch?addresses=${encodeURIComponent(unique.join(','))}`), { signal, credentials: 'omit', redirect: 'error' });
  if (!response.ok) throw new SwapNamesUnavailable(response.status);
  const value = await boundedJson(response);
  signal.throwIfAborted();
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new SwapNamesUnavailable(response.status);
  const rows = value as Record<string, unknown>;
  return Object.fromEntries(unique.map(token => [token, checkedName(rows[token], token)]));
}

/**
 * The names reader the picker shares between its pages and its searches. Each
 * page or search asks for its names once. A names batch the metadata service
 * does not serve (404) is not asked again while the picker lives: later pages
 * make no names request at all. Any other failure leaves that page's rows
 * without names; the next page asks again.
 */
export interface SwapNames {
  read(tokens: readonly string[], signal: AbortSignal): Promise<Record<string, TokenMetadata | null>>;
}

export function createSwapNames(fetchNames: typeof fetchSwapNames = fetchSwapNames): SwapNames {
  let served = true;
  return {
    async read(tokens, signal) {
      if (!served || tokens.length === 0) return {};
      try { return await fetchNames(tokens, signal); }
      catch (error) {
        if (signal.aborted) throw error;
        if (error instanceof SwapNamesUnavailable && error.status === 404) served = false;
        return {};
      }
    },
  };
}

// ── Pages ───────────────────────────────────────────────────────

export interface SwapTokenPage {
  tokens: TokenInfo[];
  nextCursor: string | null;
}

/**
 * One page of swappable coins: IF_POOL_LIST `GET /v2/pools?sort=new` (newest
 * first, the order the picker shows) for `SWAP_PAGE_LIMIT` pools, then, side by
 * side, IF_STATS_BATCH `POST /v2/pools/stats:batch` for prices and market caps
 * and one metadata batch for names. Three requests per page whatever the number
 * of pools the product has. Stats and names are enrichment: a pool whose stats
 * or name are not served is still listed.
 */
export async function loadSwapTokenPage(operations: Operations, cursor: string | null, signal: AbortSignal, names: SwapNames = createSwapNames()): Promise<SwapTokenPage> {
  const listed: V2ContractTypes['PoolListResponse'] = await operations.call('IF_POOL_LIST', { query: { sort: 'new', limit: SWAP_PAGE_LIMIT, ...(cursor ? { cursor } : {}) } }, { signal });
  if (listed.quality === 'quarantined' || listed.watermark?.integrity === 'quarantined') throw new Error('Pool list integrity quarantined');
  const pools = new Map<string, V2ContractTypes['Pool']>();
  for (const pool of listed.data.items.slice(0, SWAP_PAGE_LIMIT)) {
    const address = pool.poolAddress.toLowerCase();
    if (!pools.has(address)) pools.set(address, pool);
  }
  const nextCursor = listed.nextCursor && listed.nextCursor !== cursor ? listed.nextCursor : null;
  if (pools.size === 0) return { tokens: [], nextCursor };
  const tokens = [...pools.values()].map(pool => pool.tokenAddress.toLowerCase());
  const [batch, metaByToken] = await Promise.all([
    bestEffort(() => fetchStatsBatch(operations, [...pools.keys()], signal), null, signal),
    names.read(tokens, signal),
  ]);
  const stats = new Map((batch?.data.items ?? []).map(row => [row.poolAddress.toLowerCase(), swapStats(row)]));
  return {
    nextCursor,
    tokens: [...pools.entries()].map(([poolAddress, pool]) => {
      const tokenAddress = pool.tokenAddress.toLowerCase();
      return swapTokenInfo(poolAddress, tokenAddress, metaByToken[tokenAddress] ?? null, stats.get(poolAddress) ?? null);
    }),
  };
}

/** The first page of swappable coins (see `loadSwapTokenPage`). */
export async function loadSwapTokens(operations: Operations, signal: AbortSignal): Promise<TokenInfo[]> {
  return (await loadSwapTokenPage(operations, null, signal)).tokens;
}

/**
 * Coins matching a name or ticker, from the server: IF_SEARCH
 * `GET /v2/search?type=token` (the operation the product search uses for
 * coins), then the statistics and names of the hits, side by side.
 */
export async function searchSwapTokens(operations: Operations, query: string, signal: AbortSignal, names: SwapNames = createSwapNames()): Promise<TokenInfo[]> {
  const result: V2ContractTypes['SearchResponse'] = await operations.call('IF_SEARCH', { query: { q: query, type: 'token', limit: SWAP_SEARCH_LIMIT } }, { signal });
  if (result.quality === 'quarantined' || result.watermark?.integrity === 'quarantined') throw new Error('Search integrity quarantined');
  const hits = new Map<string, { token: string; label: string }>();
  for (const item of result.data.items.slice(0, SWAP_SEARCH_LIMIT)) {
    const pool = item.poolAddress?.toLowerCase();
    const token = item.tokenAddress?.toLowerCase();
    if (!pool || !token || !ADDRESS.test(pool) || !ADDRESS.test(token) || hits.has(pool)) continue;
    hits.set(pool, { token, label: typeof item.label === 'string' ? item.label : '' });
  }
  if (hits.size === 0) return [];
  const [batch, metaByToken] = await Promise.all([
    bestEffort(() => fetchStatsBatch(operations, [...hits.keys()], signal), null, signal),
    names.read([...hits.values()].map(hit => hit.token), signal),
  ]);
  const stats = new Map((batch?.data.items ?? []).map(row => [row.poolAddress.toLowerCase(), swapStats(row)]));
  return [...hits.entries()].map(([pool, hit]) => swapTokenInfo(pool, hit.token, metaByToken[hit.token] ?? null, stats.get(pool) ?? null, { name: hit.label, symbol: '' }));
}

// ── Hooks ───────────────────────────────────────────────────────

type ListState = {
  tokens: TokenInfo[];
  /** Cursor of the next page to read; also the page a failed read retries. */
  cursor: string | null;
  done: boolean;
  phase: 'first' | 'more' | 'idle';
  error: string | null;
};

const initialList: ListState = { tokens: [], cursor: null, done: false, phase: 'first', error: null };

/**
 * The picker's coin list, one page at a time. The first page loads on mount;
 * `loadMore` reads the next page (ignored while a page is on its way, after a
 * failure until `retry`, and at the end of the list); `retry` reads the page
 * that failed again and never the pages already held.
 */
export function useSwapTokenList(operations: Operations, names: SwapNames) {
  const cache = useContext(QueryClientContext);
  const origin = cache ? dataApiUrl('') : null;
  const [state, setState] = useState<ListState>(initialList);
  const latest = useRef(state);
  latest.current = state;
  const reading = useRef<AbortController | null>(null);

  const read = useCallback((cursor: string | null) => {
    if (reading.current) return;
    const controller = new AbortController();
    reading.current = controller;
    setState(current => ({ ...current, phase: cursor ? 'more' : 'first', error: null }));
    loadSwapTokenPage(operations, cursor, controller.signal, names)
      .then(page => {
        if (controller.signal.aborted) return;
        if (!cursor && page.tokens.length) cache?.setQueryData(['market', origin, 'swap', 'new'], page.tokens);
        setState(current => {
          const held = new Set(current.tokens.map(token => token.poolAddress));
          const added = page.tokens.filter(token => !held.has(token.poolAddress));
          return { tokens: [...current.tokens, ...added], cursor: page.nextCursor, done: !page.nextCursor, phase: 'idle', error: null };
        });
      })
      .catch(error => {
        if (controller.signal.aborted) return;
        setState(current => ({ ...current, phase: 'idle', error: reportUserFacingError(error, "Couldn't load coins, try again", 'swap tokens') }));
      })
      .finally(() => { if (reading.current === controller) reading.current = null; });
  }, [operations, names, cache, origin]);

  useEffect(() => {
    setState(initialList);
    read(null);
    return () => {
      reading.current?.abort();
      reading.current = null;
    };
  }, [read]);

  const loadMore = useCallback(() => {
    const current = latest.current;
    if (current.done || current.error || current.phase !== 'idle' || !current.cursor) return;
    read(current.cursor);
  }, [read]);

  const retry = useCallback(() => {
    const current = latest.current;
    if (current.done || current.phase !== 'idle') return;
    read(current.cursor);
  }, [read]);

  // The picker remounts on navigation. Keep its last first page visible
  // during that read and on an empty result, without reusing a stale cursor.
  const retained = !state.error && !state.tokens.length && !state.cursor
    ? cache?.getQueryData<TokenInfo[]>(['market', origin, 'swap', 'new'])
    : undefined;
  return {
    tokens: retained ?? state.tokens,
    loading: state.phase === 'first' && !retained,
    loadingMore: state.phase === 'more',
    hasMore: !state.done,
    error: state.error,
    loadMore,
    retry,
  };
}

/** Text the server is asked about: two to 80 characters that are not the start of an address. */
export function serverSearchText(input: string): string | null {
  const value = input.trim().normalize('NFKC');
  return value.length >= 2 && value.length <= 80 && !/^0x/i.test(value) ? value : null;
}

type SearchState = { query: string; attempt: number; status: 'loading' | 'ready' | 'error'; tokens: TokenInfo[] };

/**
 * Server matches for the picker's search text, asked once the text has been
 * still for `SWAP_SEARCH_DEBOUNCE_MS`. `idle` when the text is not searched on
 * the server (empty, one character, or an address).
 */
export function useSwapTokenSearch(search: (query: string, signal: AbortSignal) => Promise<TokenInfo[]>, input: string) {
  const wanted = serverSearchText(input);
  const settled = useDebouncedValue(wanted, SWAP_SEARCH_DEBOUNCE_MS);
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<SearchState | null>(null);

  useEffect(() => {
    if (!settled) return;
    const controller = new AbortController();
    setState({ query: settled, attempt, status: 'loading', tokens: [] });
    search(settled, controller.signal)
      .then(tokens => { if (!controller.signal.aborted) setState({ query: settled, attempt, status: 'ready', tokens }); })
      .catch(() => { if (!controller.signal.aborted) setState({ query: settled, attempt, status: 'error', tokens: [] }); });
    return () => controller.abort();
  }, [settled, search, attempt]);

  const retry = useCallback(() => setAttempt(value => value + 1), []);
  if (!wanted) return { status: 'idle' as const, tokens: [] as TokenInfo[], retry };
  const live = settled === wanted && state?.query === wanted && state.attempt === attempt ? state : null;
  return { status: live ? live.status : 'loading' as const, tokens: live?.tokens ?? [], retry };
}
