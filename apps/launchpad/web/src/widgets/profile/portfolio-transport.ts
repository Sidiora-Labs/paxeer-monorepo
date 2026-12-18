'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { ConnectedL17Position, ConnectedPortfolioV3Response } from '@kindle/sdk-v2';
import { queryKeys } from '@/core/query-keys';
import { loadable, type Loadable } from '@/core/market/unsupported';
import { pnlApiUrl } from '@/core/sdk-config';
import { retryTransientOnly } from '@/core/transient-retry';
import { normalizeAddress, rawInteger, uint256Revision } from './account-disclosure';
import { AccountApiError, accountSession, isPortfolioPending, readPortfolio, requireAccountScope, type TrackedPortfolio } from './account-transport';
import { markValueRaw } from './mark-value';
import { usePortfolioEvents } from './use-portfolio-events';
import { usePrivateAccountQuery } from './use-private-account-query';

export type PortfolioWindow = '1D' | '1W' | '1M';
export const portfolioWindows: readonly PortfolioWindow[] = ['1D', '1W', '1M'];
interface WindowAmounts {
  opening: string;
  closing: string;
  spent: string;
  received: string;
  partial: boolean;
}

export interface ValueSample { windows?: Partial<Record<PortfolioWindow, WindowAmounts>>; time: string; pricedSubtotalUsdlRaw: string; completeValueUsdlRaw: string | null }
interface ValueHistory { wallet: string; items: ValueSample[] }
export type PortfolioPosition = ConnectedL17Position;

export const USDL_DECIMALS = 6;
const HOUR = 3_600_000;
const DAY = 86_400_000;

export interface HistoryInterval { from: string; to: string; interval: '1h' | '1d' }

/**
 * Canonical UTC bucket range per window: 1D = 24 hourly buckets ending at the
 * next full hour, 1W = 7 daily buckets, 1M = 30 daily buckets ending at the
 * next UTC midnight. Bounds use the millisecond ISO form the handler parses.
 */
export function windowInterval(window: PortfolioWindow, now: number = Date.now()): HistoryInterval {
  if (window === '1D') {
    const to = Math.floor(now / HOUR) * HOUR + HOUR;
    return { from: new Date(to - 24 * HOUR).toISOString(), to: new Date(to).toISOString(), interval: '1h' };
  }
  const to = Math.floor(now / DAY) * DAY + DAY;
  const days = window === '1W' ? 7 : 30;
  return { from: new Date(to - days * DAY).toISOString(), to: new Date(to).toISOString(), interval: '1d' };
}

export const publicPortfolioOperation = 'IF_CONNECTED_PUBLIC_PORTFOLIO_V3 GET /v3/wallets/{wallet}/portfolio';
export const privatePortfolioOperation = 'IF_CONNECTED_PORTFOLIO_V3 GET /v3/me/portfolio';
async function decodePublic<T>(response: Response): Promise<T> {
  if (!response.ok) {
    const body: unknown = await response.json().catch(() => null);
    const row = typeof body === 'object' && body !== null ? body as { code?: unknown; retryable?: unknown; retryAfterMs?: unknown } : {};
    const code = typeof row.code === 'string' ? row.code : `HTTP_${response.status}`;
    const retryAfterMs = typeof row.retryAfterMs === 'number' && Number.isFinite(row.retryAfterMs) && row.retryAfterMs >= 0 ? row.retryAfterMs : null;
    throw new AccountApiError(response.status, code, [], typeof row.retryable === 'boolean' ? row.retryable : null, retryAfterMs);
  }
  return response.json() as Promise<T>;
}

/** The chart is a public projection of transfers, even on an owner's profile. */
export async function readValueHistory(wallet: string, signal?: AbortSignal): Promise<ValueHistory> {
  const address = normalizeAddress(wallet);
  const value = await decodePublic<ValueHistory>(await fetch(pnlApiUrl(`/v3/wallets/${address}/portfolio/history`), { signal, cache: 'no-store', credentials: 'omit' }));
  if (value.wallet !== address || !Array.isArray(value.items)) throw new Error('Invalid portfolio history');
  for (const row of value.items) {
    if (!Number.isFinite(Date.parse(row.time))) throw new Error('Invalid history timestamp');
    rawInteger(row.pricedSubtotalUsdlRaw);
    if (row.completeValueUsdlRaw !== null) rawInteger(row.completeValueUsdlRaw);
  }
  for (const range of portfolioWindows) {
    const amounts = value.items.at(-1)?.windows?.[range];
    if (!amounts) continue;
    if (typeof amounts.partial !== 'boolean') throw new Error('Invalid profit coverage');
    for (const raw of [amounts.opening, amounts.closing, amounts.spent, amounts.received]) rawInteger(raw);
  }
  return value;
}

/** Public portfolio projection for any wallet (no session). Same shape as the private read. */
export async function readPublicPortfolio(wallet: string, cursor?: string, signal?: AbortSignal): Promise<TrackedPortfolio> {
  const address = normalizeAddress(wallet);
  const query = new URLSearchParams({ limit: '50' });
  if (cursor) query.set('cursor', cursor);
  const value = await decodePublic<ConnectedPortfolioV3Response>(await fetch(pnlApiUrl(`/v3/wallets/${address}/portfolio?${query}`), { signal, cache: 'no-store', credentials: 'omit' }));
  if (value.data.summary.wallet.toLowerCase() !== address || value.data.positions.length > 50 || value.data.positions.some(row => row.wallet.toLowerCase() !== address || row.chainId !== '125')) throw new Error('Portfolio ownership or page bound mismatch');
  uint256Revision(value.data.summary.watermark.projectionRevision);
  for (const row of value.data.positions) {
    normalizeAddress(row.tokenAddress);
    for (const amount of [row.balanceRaw, row.knownRemainingCostUsdlRaw]) rawInteger(amount);
    for (const amount of [row.remainingCostUsdlRaw, row.realizedPnlRaw, row.unrealizedPnlRaw]) if (amount !== null) rawInteger(amount, true);
  }
  return value;
}

/* ------------------------------------------------------------ pure math */

export interface SeriesPoint { time: string; valueRaw: bigint; complete: boolean }

/** Keep the last balance before the range as its opening value, even on quiet days. */
export function seriesPoints(items: readonly ValueSample[], range: PortfolioWindow): SeriesPoint[] {
  if (!items.length) return [];
  const days = range === '1D' ? 1 : range === '1W' ? 7 : 30;
  const start = Date.parse(items[items.length - 1].time) - days * DAY;
  const first = items.findIndex(row => Date.parse(row.time) >= start);
  const visible = items.slice(first);
  if (first > 0) visible.unshift({ ...items[first - 1], time: new Date(start).toISOString() });
  return visible.map(row => ({
    time: row.time, valueRaw: BigInt(row.completeValueUsdlRaw ?? row.pricedSubtotalUsdlRaw), complete: row.completeValueUsdlRaw !== null,
  }));
}

export type DeltaTone = 'gain' | 'loss' | 'flat';
/** Sales return capital but do not reduce the amount invested during the window. */
export function windowProfit({ opening, closing, spent, received, partial }: WindowAmounts) {
  const base = BigInt(opening) + BigInt(spent);
  const absRaw = BigInt(closing) + BigInt(received) - base;
  const tone: DeltaTone = absRaw > 0n ? 'gain' : absRaw < 0n ? 'loss' : 'flat';
  const pct = partial || base === 0n ? null : Number(absRaw * 100n) / Number(base);
  return { absRaw, pct, tone, partial };
}

export function isOpenPosition(position: PortfolioPosition): boolean {
  return BigInt(position.balanceRaw) > 0n;
}

export function splitPositions(positions: readonly PortfolioPosition[]): { open: PortfolioPosition[]; closed: PortfolioPosition[] } {
  const open: PortfolioPosition[] = [], closed: PortfolioPosition[] = [];
  for (const position of positions) (isOpenPosition(position) ? open : closed).push(position);
  return { open, closed };
}

export interface PartialSum { raw: bigint; partial: boolean; counted: number }

/** Sums the non-null unrealized figures; partial when any position lacks one or the page is not the whole book. */
export function sumUnrealized(positions: readonly PortfolioPosition[], morePages = false): PartialSum {
  let raw = 0n, counted = 0, partial = morePages;
  for (const position of positions) {
    if (!isOpenPosition(position)) continue;
    if (position.unrealizedPnlRaw === null) { partial = true; continue; }
    raw += BigInt(position.unrealizedPnlRaw); counted++;
  }
  return { raw, partial, counted };
}

/**
 * Current mark value in USDL raw: balance x price, where the frozen IF_PRICE
 * is reduced quote units per whole base token (mirrors l17 domain.go).
 */
export function positionValueRaw(position: PortfolioPosition): bigint | null {
  if (position.pricingQuality === 'stale') return null;
  return markValueRaw(BigInt(position.balanceRaw), position.markPrice);
}

export interface TopTrade { position: PortfolioPosition; realizedRaw: bigint }

/**
 * Closed positions (zero balance) of the served snapshot page ranked by their
 * served realized PnL, highest first. Positions whose realized figure is
 * withheld (realized basis partial or unknown) are not ranked.
 */
export function topTrades(positions: readonly PortfolioPosition[], limit = 5): TopTrade[] {
  return positions
    .filter(position => !isOpenPosition(position) && position.realizedPnlRaw !== null)
    .map(position => ({ position, realizedRaw: BigInt(position.realizedPnlRaw as string) }))
    .sort((a, b) => (a.realizedRaw === b.realizedRaw ? (a.position.tokenAddress < b.position.tokenAddress ? -1 : 1) : a.realizedRaw > b.realizedRaw ? -1 : 1))
    .slice(0, limit);
}

/* --------------------------------------------------------- honest states */

export type PortfolioIssueKind = 'signed-out' | 'reauth' | 'no-snapshot' | 'stale-snapshot';
export interface PortfolioIssue { kind: PortfolioIssueKind; title: string; body: string }

function failureOf(state: Loadable<unknown>): { status: number | null; code: string | null } | null {
  if (state.state === 'unsupported') return { status: state.status, code: state.message };
  if (state.state !== 'error') return null;
  const carrier = state.error as { status?: unknown; code?: unknown };
  return { status: typeof carrier.status === 'number' ? carrier.status : null, code: typeof carrier.code === 'string' ? carrier.code : null };
}

/**
 * Maps the production pnl-tracker answers onto the states a portfolio widget
 * shows instead of a generic failure:
 *  - 404 NOT_FOUND: no snapshot exists for the wallet. Snapshots are built
 *    only after the owner signs in (l16 enrollment), so a visitor sees that,
 *    and the owner sees that theirs is being built.
 *  - 409 REVISION_MISMATCH: the latest snapshot is past its 24 h expiry.
 *  - 403 (owner): the sign-in proof is older than 15 minutes.
 *  - 401 (owner): no usable session.
 * Anything else returns null and keeps the widget's ordinary error path.
 */
export function portfolioIssue(state: Loadable<unknown>, owner: boolean): PortfolioIssue | null {
  const failure = failureOf(state);
  if (!failure) return null;
  if (owner && failure.status === 401) return { kind: 'signed-out', title: 'Sign in to see your positions', body: 'Sign in with this wallet to load your portfolio.' };
  if (owner && failure.status === 403) return { kind: 'reauth', title: 'Sign in again to see your portfolio', body: 'For your security, sign in again to load your positions.' };
  if (owner && failure.status === 503 && failure.code === 'HTTP_503') {
    return { kind: 'no-snapshot', title: 'Your portfolio is being prepared', body: 'Your positions will appear here when ready.' };
  }
  if (failure.status === 404 && failure.code === 'NOT_FOUND') {
    return owner
      ? { kind: 'no-snapshot', title: 'Your portfolio is being built', body: "We're loading your positions. Check back in a minute." }
      : { kind: 'no-snapshot', title: 'No portfolio yet', body: 'Positions show up after this wallet signs in once.' };
  }
  if (failure.status === 409 && failure.code === 'REVISION_MISMATCH') {
    return owner
      ? { kind: 'stale-snapshot', title: 'Updating your portfolio', body: "We're refreshing your positions. Check back in a minute." }
      : { kind: 'stale-snapshot', title: 'Portfolio out of date', body: 'It refreshes the next time this wallet signs in.' };
  }
  return null;
}

/* ---------------------------------------------------------------- hooks */

export interface PortfolioRead { loadable: Loadable<TrackedPortfolio>; source: 'private' | 'public'; owner: boolean; refetch(): void }

/**
 * Private portfolio for the signed-in owner, public projection for everyone
 * else. `isOwner` may be supplied by the page; otherwise it follows the session.
 */
export function usePortfolio(wallet: string, isOwner?: boolean): PortfolioRead {
  const address = wallet.toLowerCase();
  const privateQuery = usePrivateAccountQuery('portfolio', () => readPortfolio(), [''], wallet);
  const owner = isOwner ?? privateQuery.owner;
  const preparing = owner && privateQuery.owner && !!privateQuery.data && isPortfolioPending(privateQuery.data);
  const refresh = privateQuery.refetch;
  const epoch = privateQuery.session?.epoch;
  useEffect(() => {
    if (!preparing) return;
    // One retry per pending period. A second pending response does not
    // restart the timer. Subsequent updates come from portfolio events.
    const timer = setTimeout(() => void refresh({ cancelRefetch: false }), 1000);
    return () => clearTimeout(timer);
  }, [address, epoch, preparing, refresh]);
  const publicQuery = useQuery({
    queryKey: queryKeys.publicPortfolio(address, null),
    queryFn: ({ signal }) => readPublicPortfolio(address, undefined, signal),
    enabled: !owner && /^0x[0-9a-f]{40}$/.test(address),
    ...retryTransientOnly,
    staleTime: 0, retry: false, refetchOnWindowFocus: false, refetchOnReconnect: false,
  });
  const publicData = usePortfolioEvents(!owner && /^0x[0-9a-f]{40}$/.test(address) ? address : undefined,
    undefined, publicQuery.data, publicQuery.refetch);
  if (owner) {
    const refetch = () => { void privateQuery.refetch(); };
    // The page says this is the owner's view but no session for this wallet is installed: that is a sign-in prompt, not a load.
    if (!privateQuery.owner) return { loadable: { state: 'error', error: new AccountApiError(401, 'AUTH_REQUIRED'), retry: refetch }, source: 'private', owner: true, refetch };
    return { loadable: loadable({ status: privateQuery.status, data: privateQuery.data, error: privateQuery.error, refetch: privateQuery.refetch }, privatePortfolioOperation), source: 'private', owner: true, refetch };
  }
  return { loadable: loadable({ ...publicQuery, data: publicData }, publicPortfolioOperation), source: 'public', owner: false, refetch: () => { void publicQuery.refetch(); } };
}

/** Read once for all ranges. Follow committed portfolio updates without polling. */
export function useValueHistory(wallet: string, owner: boolean, book: TrackedPortfolio | null): Loadable<ValueHistory> {
  const address = wallet.toLowerCase();
  const enabled = !owner || accountSession()?.session.wallet.toLowerCase() === address;
  const { status, data, error, refetch } = useQuery({
    queryKey: ['portfolio-value-series', address],
    queryFn: ({ signal }) => readValueHistory(address, signal),
    enabled, retry: false, staleTime: 0,
  });
  const watermark = book?.data.summary.watermark;
  const version = watermark ? `${watermark.projectionRevision}:${watermark.blockHash}` : null;
  const last = useRef({ address, version });
  useEffect(() => {
    const previous = last.current;
    last.current = { address, version };
    if (enabled && version && previous.address === address && previous.version && previous.version !== version) void refetch();
  }, [address, enabled, version, refetch]);
  const retry = () => { void refetch(); };
  if (!enabled) return { state: 'error', error: new AccountApiError(401, 'AUTH_REQUIRED'), retry };
  if (status === 'error') return { state: 'error', error, retry };
  return status === 'pending' ? { state: 'loading' } : { state: 'ready', data };
}

export interface PositionPages { positions: PortfolioPosition[]; hasMore: boolean; loadingMore: boolean; moreError: Error | null; loadMore(): void }

/**
 * Accumulates further portfolio pages behind the first (cached) page using
 * the same read the first page used; the accumulation resets whenever the
 * first page's snapshot changes.
 */
export function usePositionPages(first: TrackedPortfolio | null, wallet: string, owner: boolean, allPages = false): PositionPages {
  const client = useQueryClient();
  const snapshot = first?.data.summary.snapshotId ?? null;
  const account = accountSession();
  const key = `${wallet.toLowerCase()}:${owner}:${owner ? `${account?.session.sessionId}:${account?.epoch}` : ''}:${snapshot}:${first?.data.next ?? ''}`;
  const current = useRef(key);
  current.current = key;
  const flight = useRef<object | null>(null);
  const [extra, setExtra] = useState<{ key: string; pages: TrackedPortfolio[] }>({ key, pages: [] });
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState<Error | null>(null);
  useEffect(() => {
    current.current = key;
    setExtra({ key, pages: [] }); setMoreError(null); setLoadingMore(false); flight.current = null;
    return () => { current.current = ''; flight.current = null; };
  }, [key]);
  const pages = useMemo(() => (first ? [first, ...(extra.key === key ? extra.pages : [])] : []), [first, extra, key]);
  const next = pages.length ? pages[pages.length - 1].data.next : undefined;
  const loadMore = useCallback(() => {
    if (!next || flight.current || !first) return;
    const request = {};
    flight.current = request;
    setLoadingMore(true); setMoreError(null);
    void client.fetchQuery({
      queryKey: owner
        ? ['private-account', account?.session.sessionId, wallet.toLowerCase(), '125', String(account?.epoch), 'portfolio-page', snapshot, next]
        : queryKeys.publicPortfolio(wallet.toLowerCase(), next),
      queryFn: ({ signal }) => {
        if (owner) { requireAccountScope(wallet); return readPortfolio(next); }
        return readPublicPortfolio(wallet, next, signal);
      },
      staleTime: Infinity,
      retry: false,
    }).then(page => {
      if (current.current !== key || flight.current !== request) return;
      if (page.data.summary.snapshotId !== first.data.summary.snapshotId ||
          (page.data.next && pages.some(previous => previous.data.next === page.data.next))) {
        throw new Error('Your positions changed. Refresh to see more');
      }
      setExtra(previous => ({ key, pages: previous.key === key ? [...previous.pages, page] : [page] }));
    }).catch((error: unknown) => {
      if (current.current === key && flight.current === request) setMoreError(error instanceof Error ? error : new Error("Couldn't load more positions"));
    }).finally(() => {
      if (current.current === key && flight.current === request) { flight.current = null; setLoadingMore(false); }
    });
  }, [next, first, owner, wallet, key, account, client, snapshot, pages]);
  useEffect(() => {
    if (allPages && next && !loadingMore && !moreError) loadMore();
  }, [allPages, next, loadingMore, moreError, loadMore]);
  return { positions: useMemo(() => pages.flatMap(page => page.data.positions), [pages]), hasMore: !!next, loadingMore, moreError, loadMore };
}
