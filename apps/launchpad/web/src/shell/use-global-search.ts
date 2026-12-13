'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRanking } from '@/hooks/market/use-ranking';
import { useTokenStatsBatch } from '@/hooks/market/use-token-stats';
import { useTokenMetadataBatch } from '@/hooks/market/use-token-metadata';
import { normalizeAddress } from '@/core/app-foundation/navigation';
import { normalizedSearch, searchAll, type SearchEntity, type SearchOutcome, type UserSearch } from '@/core/app-foundation/search-client';
import { marketCapRaw, statsChange } from '@/core/market/pool-stats-display';
import { leaderboardLimit, useLeaderboard } from '@/core/market/use-leaderboard';
import { useWalletIdentities } from '@/core/market/use-wallet-identities';


const RECENT_KEY = 'sidiora_recent_viewed';
const MAX_RECENT = 6;

export type SearchResult = SearchEntity;

export interface HotCoin {
  poolAddress: string;
  tokenAddress?: string;
  name?: string;
  symbol?: string;
  logo?: string | null;
  marketCap?: string;
  /** Percent change over 24 hours, only on a complete baseline. */
  change24h?: number | null;
  /** Creation time in milliseconds, when the coin's metadata carries it. */
  createdAt?: number | null;
}

export interface RecentItem {
  tokenAddress?: string;
  address: string;
  name: string;
  symbol: string;
  logo: string | null;
  marketCap: string;
  ts: number;
}

// ── Recent storage helpers ────────────────────────────────────────────────────

let recentMemory: RecentItem[] = [];
let persistenceConsent = false;
export function setSearchPersistenceConsent(consent: boolean, privateMode = false) {
  persistenceConsent = consent && !privateMode && !(typeof navigator !== 'undefined' && (navigator as Navigator & { globalPrivacyControl?: boolean }).globalPrivacyControl);
  if (!persistenceConsent) { recentMemory = []; try { localStorage.removeItem(RECENT_KEY); } catch {} }
}
function checkedRecent(value: unknown): RecentItem[] {
  if (!Array.isArray(value) || value.length > MAX_RECENT) throw new TypeError('Invalid recent searches');
  const identities = new Set<string>();
  return value.map(item => {
    if (!item || typeof item !== 'object' || Array.isArray(item) || Object.keys(item).some(key => !['address', 'tokenAddress', 'name', 'symbol', 'logo', 'marketCap', 'ts'].includes(key))) throw new TypeError('Invalid recent search');
    const row = item as RecentItem;
    const address = normalizeAddress(row.address);
    if (identities.has(address) || !['name', 'symbol', 'marketCap'].every(key => typeof (row as unknown as Record<string, unknown>)[key] === 'string' && ((row as unknown as Record<string, string>)[key]).length <= 256) || row.logo !== null && (typeof row.logo !== 'string' || row.logo.length > 2048) || !Number.isSafeInteger(row.ts) || row.ts < 0 || row.ts > Date.now()) throw new TypeError('Invalid recent search');
    if (row.tokenAddress !== undefined && (typeof row.tokenAddress !== 'string' || !/^0x[0-9a-fA-F]{40}$/.test(row.tokenAddress))) throw new TypeError('Invalid recent coin address');
    identities.add(address);
    return { address, tokenAddress: row.tokenAddress?.toLowerCase(), name: row.name, symbol: row.symbol, logo: null, marketCap: row.marketCap, ts: row.ts };
  });
}
export function loadRecent(): RecentItem[] {
  if (!persistenceConsent) return recentMemory.map(item => ({ ...item }));
  try {
    const text = localStorage.getItem(RECENT_KEY);
    if (text === null) return recentMemory.map(item => ({ ...item }));
    if (new TextEncoder().encode(text).length > 8192) throw new TypeError('Recent storage too large');
    recentMemory = checkedRecent(JSON.parse(text));
    return recentMemory.map(item => ({ ...item }));
  } catch { clearRecentStorage(); return []; }
}
export function saveRecent(items: RecentItem[]) {
  recentMemory = checkedRecent(items.slice(0, MAX_RECENT));
  if (persistenceConsent) { try { localStorage.setItem(RECENT_KEY, JSON.stringify(recentMemory)); } catch {} }
}
export function addToRecent(item: RecentItem) {
  const address = normalizeAddress(item.address);
  const existing = loadRecent().filter(row => row.address !== address);
  saveRecent([{ ...item, address, ts: Date.now() }, ...existing]);
}
export function clearRecentStorage() {
  recentMemory = [];
  try { localStorage.removeItem(RECENT_KEY); } catch {}
}

// ── Hot coins (shares trending cache with BentoHero/TrendingStrip) ───────────

/**
 * Trending coins for the idle search views. With `newestWhenEmpty`, a trending
 * ranking that loads empty gives way to the newest coins, as on the home panel
 * (widgets/explore/trending-or-newest); `showingNewest` says which list it is.
 */
export function useHotCoins(
  limit = 8,
  { newestWhenEmpty = false, enabled = true }: { newestWhenEmpty?: boolean; enabled?: boolean } = {},
): { coins: HotCoin[]; loading: boolean; showingNewest: boolean } {
  const trending = useRanking('trending', limit, 0, { enabled });
  const needsNewest = enabled && newestWhenEmpty && trending.isSuccess && (trending.data?.items.length ?? 0) === 0;
  const newest = useRanking('new', limit, 0, { enabled: needsNewest });
  const showingNewest = needsNewest && newest.isSuccess && (newest.data?.items.length ?? 0) > 0;
  const source = showingNewest ? newest.data : trending.data;

  const items = useMemo(() => enabled ? source?.items ?? [] : [], [enabled, source]);
  const pools = useMemo(
    () => items.map((i) => i.poolAddress.toLowerCase()),
    [items],
  );

  const statsBatch = useTokenStatsBatch(pools);

  const tokenAddrs = useMemo(() => {
    if (!statsBatch.data) return [];
    return [...new Set(
      Object.values(statsBatch.data)
        .map((s) => s?.tokenAddress?.toLowerCase())
        .filter((a): a is string => !!a),
    )];
  }, [statsBatch.data]);

  const { data: metaByToken = {} } = useTokenMetadataBatch(tokenAddrs);

  const coins = useMemo<HotCoin[]>(() => {
    return items.map((item) => {
      const stat = statsBatch.data?.[item.poolAddress];
      const tokenAddr = (stat?.tokenAddress || '').toLowerCase();
      const meta = metaByToken[tokenAddr];
      return {
        poolAddress: item.poolAddress,
        tokenAddress: tokenAddr,
        name: meta?.name || '',
        symbol: meta?.symbol || '',
        logo: meta?.images?.logo || null,
        // Raw USDL (6 decimals) for MoneyValue: the verified total-supply valuation of the v2 stats row.
        marketCap: marketCapRaw(stat) ?? '0',
        change24h: statsChange(stat, '24h').value,
        createdAt: meta?.created_at ?? null,
      };
    });
  }, [items, statsBatch.data, metaByToken]);

  return { coins, loading: trending.isLoading || (needsNewest && newest.isLoading), showingNewest };
}

// ── Top traders (the leaderboard screen's IF_LEADERBOARDS trader read) ───────

export interface TopTrader {
  wallet: string;
  rank: number;
  label: string | null;
  avatarUrl: string | null;
  /** Signed raw USDL profit, or null while it is not tracked. */
  profitRaw: string | null;
}

export type TopTraders =
  | { state: 'loading' }
  | { state: 'ready'; traders: TopTrader[] }
  | { state: 'unavailable' };

/**
 * The leaderboard's 24-hour trader ranking (same query key as the leaderboard
 * screen's default period, so the two share one cached read), first `limit` rows.
 * Mount it only where the list shows: the read starts with the hook.
 */
export function useTopTraders(limit = 10): TopTraders {
  const board = useLeaderboard('trader', '24h', leaderboardLimit);
  const entries = useMemo(
    () => (board.state === 'ready' ? board.data.data.snapshot.entries.slice(0, limit) : []),
    [board, limit],
  );
  const { identities } = useWalletIdentities(entries.map((entry) => entry.wallet));
  return useMemo<TopTraders>(() => {
    if (board.state === 'loading') return { state: 'loading' };
    if (board.state !== 'ready') return { state: 'unavailable' };
    return {
      state: 'ready',
      traders: entries.map((entry) => {
        const wallet = entry.wallet.toLowerCase();
        const identity = identities[wallet];
        return {
          wallet,
          rank: entry.rank,
          label: identity?.displayName ?? null,
          avatarUrl: identity?.avatarUrl ?? null,
          profitRaw: entry.quality === 'unavailable' ? null : entry.metricSigned ?? entry.metricRaw,
        };
      }),
    };
  }, [board.state, entries, identities]);
}

// ── Search results (debounced; coins and users resolved together) ────────────

const noUsers: UserSearch = { state: 'ready', items: [] };
type SearchState = { query: string; coins: SearchEntity[]; users: UserSearch; isLoading: boolean; error: Error | null };
export function useSearchResults(query: string) {
  const [state, setState] = useState<SearchState>({ query: '', coins: [], users: noUsers, isLoading: false, error: null });
  const [retry, setRetry] = useState(0);
  // Keep successful hits in this view only. Never persist queries or cache misses.
  const cache = useRef(new Map<string, { value: SearchOutcome; at: number }>());
  useEffect(() => {
    const clear = () => cache.current.clear();
    window.addEventListener('kindle:private-state-cleared', clear);
    return () => window.removeEventListener('kindle:private-state-cleared', clear);
  }, []);
  useEffect(() => {
    const empty = { query, coins: [], users: noUsers, isLoading: false, error: null };
    let normalized: string;
    try { normalized = normalizedSearch(query); }
    catch (error) {
      setState({ ...empty, error: error instanceof Error ? error : new Error('Invalid query') });
      return;
    }
    if (normalized.length < 2) { setState(empty); return; }
    const hit = cache.current.get(normalized);
    if (hit && Date.now() - hit.at < 30_000) {
      setState({ ...empty, ...hit.value });
      return;
    }
    const controller = new AbortController();
    const { signal } = controller;
    const publish = (value: SearchOutcome) => {
      if (signal.aborted) return;
      setState({ ...empty, ...value });
      if (value.coins.length || (value.users.state === 'ready' && value.users.items.length)) {
        const entries = cache.current;
        entries.delete(normalized);
        if (entries.size >= 20) entries.delete(entries.keys().next().value!);
        entries.set(normalized, { value, at: Date.now() });
      }
    };
    setState({ ...empty, isLoading: true });
    const timer = setTimeout(() => {
      void searchAll(normalized, signal).then(({ coins, users, enrich }) => {
        publish({ coins, users });
        if (signal.aborted || !coins.length) return;
        // Optional display fields can never invalidate an already checked search hit.
        void enrich().then(updated => publish({ coins: updated, users }), () => {});
      }, error => {
        if (!signal.aborted) setState({ ...empty, error: error instanceof Error ? error : new Error('Search unavailable') });
      });
    }, 50);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [query, retry]);
  const live = state.query === query;
  return { coins: live ? state.coins : [], users: live ? state.users : noUsers, isLoading: live ? state.isLoading : query.trim().length >= 2,
    error: live ? state.error : null, refetch: () => setRetry(n => n + 1) };
}

// ── Recent viewed state ───────────────────────────────────────────────────────

export function useRecentViewed() {
  const [recent, setRecent] = useState<RecentItem[]>([]);

  useEffect(() => {
    const reset = () => { clearRecentStorage(); setRecent([]); };
    const storage = (event: StorageEvent) => { if (event.key === RECENT_KEY || event.key === null) setRecent(loadRecent()); };
    setRecent(loadRecent());
    window.addEventListener('kindle:private-state-cleared', reset);
    window.addEventListener('storage', storage);
    return () => { window.removeEventListener('kindle:private-state-cleared', reset); window.removeEventListener('storage', storage); };
  }, []);

  const refresh = useCallback(() => setRecent(loadRecent()), []);
  const clear = useCallback(() => { clearRecentStorage(); setRecent([]); }, []);
  const push = useCallback((item: RecentItem) => {
    addToRecent(item);
    setRecent(loadRecent());
  }, []);

  return { recent, refresh, clear, push };
}
