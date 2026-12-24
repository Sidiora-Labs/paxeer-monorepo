'use client';
import './coin-market.css';
import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { SearchX, Users } from 'lucide-react';
import { Avatar, CountPill, EmptyState, ErrorState, LoadMore, NoticeBar, Skeleton, SortHeader, UnavailableState, type SortDirection } from '@/ui/primitives';
import { usePoolSnapshot } from '@/core/market/use-pool-snapshot';
import type { PoolStats } from '@/core/market/pool-resolver';
import { useHolders, type HoldersPage } from '@/core/market/use-holders';
import { useWalletIdentities } from '@/core/market/use-wallet-identities';
import { formatShare, statsShare, statsSpotPrice } from '@/core/market/pool-stats-display';
import { StatDash } from '@/ui/shared/stat-value';
import { formatPercent, formatTokenAmount, rawToDecimalString, shortAddress, formatCompactUsd } from '@/utils/format';
import HoldersFilters, { type HolderSearch } from './holders-filters';
import { userFacingMessage } from '@/core/user-facing-error';
import { projectHolderPages } from '@/core/market/holders-early';
import type { Preview } from '@/page-modules/token/trade-preview';

export interface HolderRow {
  wallet: string;
  balanceRaw: string;
  /** Percent of total supply (0-100); null when no source can state it. */
  supplyPercent: number | null;
  /** Position in raw USDL (6 decimals); null without a verified balance scale and a price. */
  positionUsdlRaw: bigint | null;
}

type SortKey = 'held' | 'supply';
const defaultSort: { key: SortKey; direction: SortDirection } = { key: 'held', direction: 'desc' };
export const HolderStatsContext = createContext<PoolStats | null>(null);

export function holderValuationPrice(stats: PoolStats | null, livePrice: number | null): number | null {
  const spot = statsSpotPrice(stats).value;
  if (spot !== null) return Number(spot);
  return livePrice !== null && Number.isFinite(livePrice) ? livePrice : null;
}

function ratioPercent(numerator: string, denominator: string): number | null {
  if (!/^(0|[1-9][0-9]*)$/.test(numerator) || !/^[1-9][0-9]*$/.test(denominator)) return null;
  const scaled = (BigInt(numerator) * 1000000n) / BigInt(denominator);
  return Number(scaled) / 10000;
}

export function buildHolderRows(pages: readonly HoldersPage[], token: { decimals: number | null; decimalsQuality: 'verified' | 'unavailable'; totalSupplyRaw: string | null; supplyQuality: 'verified' | 'partial' | 'unavailable' } | null, price: number | null): HolderRow[] {
  const decimals = token?.decimalsQuality === 'verified' && token.decimals !== null ? token.decimals : null;
  const supply = token?.supplyQuality === 'verified' && token.totalSupplyRaw && /^[1-9][0-9]*$/.test(token.totalSupplyRaw) ? token.totalSupplyRaw : null;
  const byWallet = new Map<string, HolderRow>();
  const legacy = new Map<string, { balance: string; pctOfSupply: string }>();
  for (const page of pages) for (const [wallet, share] of Object.entries(page.legacyShare ?? {})) legacy.set(wallet.toLowerCase(), share);
  const position = (balanceRaw: string): bigint | null => {
    if (decimals === null || price === null || !Number.isFinite(price)) return null;
    const human = Number(rawToDecimalString(balanceRaw, decimals));
    if (!Number.isFinite(human)) return null;
    const usdl = human * price;
    return Number.isFinite(usdl) && usdl < 9e15 ? BigInt(Math.round(usdl * 1000000)) : null;
  };
  const supplyShare = (wallet: string, balanceRaw: string, share: { numerator: string; denominator: string } | null): number | null => {
    if (share) { const value = ratioPercent(share.numerator, share.denominator); if (value !== null) return value; return null; }
    const legacyRow = legacy.get(wallet);
    if (legacyRow && /^-?\d+$/.test(legacyRow.pctOfSupply)) return Number(legacyRow.pctOfSupply) / 100;
    if (supply && /^(0|[1-9][0-9]*)$/.test(balanceRaw)) return ratioPercent(balanceRaw, supply);
    return null;
  };
  for (const page of pages) for (const entry of page.rows) {
    const wallet = entry.wallet.toLowerCase();
    byWallet.set(wallet, { wallet, balanceRaw: entry.balanceRaw, supplyPercent: supplyShare(wallet, entry.balanceRaw, entry.share), positionUsdlRaw: position(entry.balanceRaw) });
  }
  if (byWallet.size === 0) for (const [wallet, share] of legacy) if (/^(0|[1-9][0-9]*)$/.test(share.balance)) byWallet.set(wallet, { wallet, balanceRaw: share.balance, supplyPercent: supplyShare(wallet, share.balance, null), positionUsdlRaw: position(share.balance) });
  return [...byWallet.values()];
}

export function sortHolderRows(rows: readonly HolderRow[], key: SortKey, direction: SortDirection): HolderRow[] {
  const sign = direction === 'asc' ? 1 : -1;
  return [...rows].sort((a, b) => {
    if (key === 'held') { const x = BigInt(a.balanceRaw), y = BigInt(b.balanceRaw); return x === y ? a.wallet.localeCompare(b.wallet) : (x > y ? 1 : -1) * sign; }
    const x = a.supplyPercent ?? -1, y = b.supplyPercent ?? -1;
    return x === y ? a.wallet.localeCompare(b.wallet) : (x - y) * sign;
  });
}

/** Each holder's place by balance (largest first, ties by address), independent of how the table is sorted or filtered. */
export function holderRanks(rows: readonly HolderRow[]): Map<string, number> {
  return new Map(sortHolderRows(rows, 'held', 'desc').map((row, index) => [row.wallet, index + 1]));
}

export function matchesHolderSearch(row: HolderRow, displayName: string | null, query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  const hex = needle.startsWith('0x') ? needle : `0x${needle}`;
  if (row.wallet.startsWith(hex)) return true;
  return displayName !== null && displayName.toLowerCase().includes(needle);
}

export function reconcileHolderFirstPage(pages: Record<string, HoldersPage>, firstPage: HoldersPage): { pages: Record<string, HoldersPage>; resetCursor: boolean; canonical: HoldersPage['canonical'] } {
  const previous = pages.first;
  if (previous?.response && !firstPage.response) return { pages, resetCursor: false, canonical: firstPage.canonical };
  const sameSnapshot = previous && previous.response?.revision === firstPage.response?.revision && previous.response?.data === firstPage.response?.data && previous.nextCursor === firstPage.nextCursor && previous.legacyShare === firstPage.legacyShare;
  return { pages: sameSnapshot ? { ...pages, first: firstPage } : { first: firstPage }, resetCursor: !sameSnapshot, canonical: firstPage.canonical };
}

/** Holder concentration chip over the table (PoolStats.top10HolderShareBps / creatorHoldingShareBps), or its dash with the reason. */
function ShareChip({ label, spoken, share }: { label: string; spoken: string; share: { value: number | null; reason: string | null } }) {
  return (
    <span data-share-chip={label} className="inline-flex min-h-7 items-center gap-1 rounded-xs bg-surface-2 px-2 text-sm text-text-muted">
      <span aria-hidden="true">{label}</span>
      {share.value === null
        ? <StatDash reason={share.reason ?? 'Not available yet'} subject={spoken} align="start" />
        : <span data-numeric className="font-semibold tabular-nums text-text-muted"><span className="sr-only">{spoken} </span>{formatShare(share.value)}</span>}
    </span>
  );
}

function previewKey(preview: Preview): string {
  return `${preview.position.transactionHash.toLowerCase()}:${preview.ordinal}`;
}

function previewCaughtUp(preview: Preview, pages: readonly HoldersPage[]): boolean {
  const answered = pages.filter(page => page.response?.watermark?.height && /^(0|[1-9][0-9]*)$/.test(page.response.watermark.height));
  return answered.length > 0 && answered.every(page => BigInt(page.response!.watermark!.height) >= BigInt(preview.position.height));
}

function HoldersBody({ pool, price, previews = [], earlyEnabled = false, onProjectedCount }: { pool: string; price: number | null; previews?: readonly Preview[]; earlyEnabled?: boolean; onProjectedCount?: (count: number | null) => void }) {
  const snapshot = usePoolSnapshot(pool);
  const liveStats = useContext(HolderStatsContext);
  const [cursor, setCursor] = useState<string | null>(null);
  const [pages, setPages] = useState<Record<string, HoldersPage>>({});
  const [sort, setSort] = useState(defaultSort);
  const [search, setSearch] = useState<HolderSearch>({ query: '', filter: 'all' });
  const missingAt = useRef(new Map<string, number>());
  const [retainedPreviews, setRetainedPreviews] = useState<Preview[]>([]);
  const [retentionVersion, setRetentionVersion] = useState(0);
  // The page already read holders alongside pool detail. The first stream
  // snapshot can repeat that same revision, including when holders returned 404.
  const liveRevision = liveStats?.watermark.projectionRevision;
  const detailRevision = snapshot.data?.stats?.watermark.projectionRevision;
  const first = useHolders(pool, null, liveRevision === detailRevision ? undefined : liveRevision, liveRevision === detailRevision ? undefined : liveStats?.watermark.height);
  const holders = useHolders(pool, cursor);
  useEffect(() => { setCursor(null); setPages({}); setSort(defaultSort); setSearch({ query: '', filter: 'all' }); }, [pool]);
  useEffect(() => {
    if (!earlyEnabled) {
      missingAt.current.clear();
      setRetainedPreviews(current => current.length === 0 ? current : []);
      return;
    }
    const now = Date.now();
    const next = new Map(retainedPreviews.map(preview => [previewKey(preview), preview]));
    const seen = new Set<string>();
    let stateChanged = false;
    let timingChanged = false;
    for (const preview of previews) {
      const key = previewKey(preview);
      seen.add(key);
      if (next.get(key) !== preview) stateChanged = true;
      next.set(key, preview);
      missingAt.current.delete(key);
    }
    for (const key of next.keys()) {
      if (!seen.has(key) && !missingAt.current.has(key)) {
        missingAt.current.set(key, now);
        timingChanged = true;
      }
    }
    const values = [...next.values()];
    if (stateChanged || values.length !== retainedPreviews.length) setRetainedPreviews(values);
    if (timingChanged) setRetentionVersion(version => version + 1);
  }, [earlyEnabled, previews, retainedPreviews]);
  useEffect(() => {
    const due = [...missingAt.current.values()].reduce<number | null>((soonest, at) => soonest === null || at + 30_000 < soonest ? at + 30_000 : soonest, null);
    if (due === null) return;
    const timer = setTimeout(() => {
      const now = Date.now();
      const values = retainedPreviews.filter(preview => {
        const at = missingAt.current.get(previewKey(preview));
        if (at !== undefined && now - at >= 30_000) {
          missingAt.current.delete(previewKey(preview));
          return false;
        }
        return true;
      });
      if (values.length !== retainedPreviews.length) setRetainedPreviews(values);
      else setRetentionVersion(version => version + 1);
    }, Math.max(0, due - Date.now()));
    return () => clearTimeout(timer);
  }, [retainedPreviews, retentionVersion]);
  const pageKey = cursor ?? 'first';
  const firstPage = first.state === 'ready' ? first.data : null;
  const readyPage = holders.state === 'ready' ? holders.data : null;
  const firstPageChange = useMemo(() => firstPage ? reconcileHolderFirstPage(pages, firstPage) : null, [pages, firstPage]);
  useEffect(() => {
    if (firstPageChange && pages.first !== firstPage && firstPageChange.pages !== pages) {
      setPages(firstPageChange.pages);
      if (firstPageChange.resetCursor) setCursor(null);
      return;
    }
    if (pageKey !== 'first' && readyPage && pages[pageKey] !== readyPage) setPages(current => {
      const next: Record<string, HoldersPage> = {};
      let key: string | null = 'first';
      while (key !== null && key !== pageKey && current[key] && !next[key]) {
        const page: HoldersPage = current[key]!;
        next[key] = page;
        key = page.nextCursor;
      }
      if (key !== pageKey) return current;
      next[pageKey] = readyPage;
      return next;
    });
  }, [firstPage, firstPageChange, readyPage, pageKey, pages]);
  const loaded = useMemo(() => {
    const chain: HoldersPage[] = [];
    const visited = new Set<string>();
    let key: string | null = 'first';
    while (key !== null && pages[key] && !visited.has(key)) {
      visited.add(key);
      const page: HoldersPage = pages[key]!;
      chain.push(page);
      key = page.nextCursor;
    }
    if (firstPage && firstPageChange?.resetCursor) return [firstPage];
    if (chain.length === 0 && firstPage) chain.push(firstPage);
    return chain;
  }, [pages, firstPage, firstPageChange]);
  const token = snapshot.data?.token ?? null;
  const stats = liveStats ?? snapshot.data?.stats ?? null;
  const livePrice = holderValuationPrice(stats, price);
  const top10 = stats ? statsShare(stats, 'top10') : null;
  const devShare = stats ? statsShare(stats, 'creator') : null;
  const creator = snapshot.data?.creator?.toLowerCase() ?? null;
  const activePreviews = useMemo(() => retainedPreviews.filter(preview => !previewCaughtUp(preview, loaded)), [retainedPreviews, loaded]);
  const projected = useMemo(() => earlyEnabled ? projectHolderPages(loaded, activePreviews, pool) : { pages: loaded, added: 0, removed: 0 }, [activePreviews, earlyEnabled, loaded, pool]);
  const projectedPages = projected.pages;
  const rows = useMemo(() => buildHolderRows(projectedPages, token, livePrice), [projectedPages, token, livePrice]);
  const ranks = useMemo(() => holderRanks(rows), [rows]);
  const identities = useWalletIdentities(rows.map(row => row.wallet));
  const visible = useMemo(() => sortHolderRows(rows.filter(row => matchesHolderSearch(row, identities.identities[row.wallet]?.displayName ?? null, search.query)), sort.key, sort.direction), [rows, identities.identities, search.query, sort]);
  const last = loaded[loaded.length - 1] ?? null;
  const canonical = firstPageChange?.canonical ?? last?.canonical;
  const hasMore = last?.nextCursor !== null && last?.nextCursor !== undefined && loaded.length > 0;
  const decimals = token?.decimalsQuality === 'verified' ? token.decimals : null;
  const coverage = last?.response?.data.coverage ?? null;
  const total = stats?.holderCount !== null && stats?.holderCount !== undefined ? Number(stats.holderCount) : null;
  const whole = coverage === 'complete' && !hasMore;
  const earlyVisible = earlyEnabled && whole && retainedPreviews.length > 0;
  const servedCount = total !== null && Number.isSafeInteger(total) ? total : whole ? rows.length : null;
  const count = earlyVisible ? rows.length : servedCount;
  useLayoutEffect(() => { onProjectedCount?.(earlyVisible ? rows.length : null); }, [onProjectedCount, rows.length, earlyVisible]);

  function cycle(key: SortKey) {
    setSort(current => {
      if (current.key !== key) return { key, direction: 'desc' };
      if (current.direction === 'desc') return { key, direction: 'asc' };
      return defaultSort;
    });
  }

  if (holders.state === 'loading' && loaded.length === 0) return <Skeleton variant="rows" rows={6} label="holders" />;
  if (holders.state === 'unsupported' && loaded.length === 0) return <UnavailableState title="Holders" plural operation={holders.operation} status={holders.status} notServed={holders.notServed} message="Holders can't load right now. Check back soon." />;
  if (holders.state === 'error' && loaded.length === 0) return <ErrorState title="Holders can't load right now" message={userFacingMessage(holders.error)} onRetry={holders.retry} />;

  return <div className="flex flex-col gap-3">
    {/* The count is on the Holders tab; the heading stays for assistive technology. */}
    <h3 className="sr-only">Holders {count !== null ? <CountPill count={count} label="holders" /> : null}</h3>
    <HoldersFilters value={search} onChange={setSearch} chips={<>
      {top10 ? <ShareChip label="Top 10" spoken="Top 10 holders hold" share={top10} /> : null}
      {devShare ? <ShareChip label="Creator" spoken="Creator holds" share={devShare} /> : null}
    </>} />
    {canonical ? <UnavailableState variant="inline" title="The full holder list" operation={canonical.operation} status={canonical.status} notServed={canonical.notServed} /> : null}
    {count !== null && !hasMore && rows.length !== count && coverage === 'complete' ? <NoticeBar tone="warning" announce>Showing {rows.length} of {count} holders while balances catch up.</NoticeBar> : null}
    {coverage && coverage !== 'complete' ? <NoticeBar tone="warning" announce>Some holders may be missing from this list.</NoticeBar> : null}
    <div role="region" aria-label="Token holders table" tabIndex={0} className="@container/holders relative min-w-0 max-w-full overflow-x-auto focus-visible:outline-2 focus-visible:outline-focus">
      <table className="coin-holders-table w-full text-sm">
        <thead>
          <tr>
            <SortHeader label="Rank / Holder" className="text-text-muted whitespace-nowrap" />
            <SortHeader label="Held" align="right" className="text-text-muted whitespace-nowrap" sort={sort.key === 'held' ? sort.direction : null} onSort={() => cycle('held')} />
            <SortHeader label="% supply" align="right" className="text-text-muted whitespace-nowrap" sort={sort.key === 'supply' ? sort.direction : null} onSort={() => cycle('supply')} />
            <SortHeader label="Position" align="right" className="text-text-muted whitespace-nowrap" />
          </tr>
        </thead>
        <tbody>
          {visible.length === 0 ? <EmptyState variant="table" colSpan={4} icon={search.query ? SearchX : Users} title={search.query ? 'No holders match' : 'No holders yet'} body={search.query ? `Nothing matched "${search.query}".` : 'Holders appear here after the first buy.'} announce={Boolean(search.query)} className="p-3" /> : null}
          {visible.map(row => {
            const identity = identities.identities[row.wallet];
            const name = identity?.displayName ?? shortAddress(row.wallet);
            const isPool = row.wallet.toLowerCase() === pool.toLowerCase();
            const walletContent = <>
              <span data-holder-avatar className="inline-flex shrink-0"><Avatar src={identity?.avatarUrl} name={name} size="md" shape="round" decorative loading={identity?.resolution === 'pending'} /></span>
              <span className="flex min-w-0 max-w-48 flex-col leading-tight">
                <span className="flex min-w-0 flex-wrap items-center gap-x-1.5">
                  <span data-holder-address={identity?.displayName ? undefined : ''} className={identity?.displayName ? 'break-words whitespace-normal font-semibold text-text' : 'whitespace-nowrap font-mono text-xs text-text-muted'}>{name}</span>
                  {row.wallet === creator ? <span data-dev-badge title="Creator wallet" className="shrink-0 whitespace-nowrap rounded-pill bg-surface-3 px-1.5 text-2xs font-semibold text-text-muted">Creator</span> : null}
                  {isPool ? <span data-pool-badge title="Coins held by the bonding curve" className="shrink-0 whitespace-nowrap rounded-pill bg-surface-3 px-1.5 text-2xs font-semibold text-text-muted">Bonding curve</span> : null}
                </span>
                {identity?.displayName ? <span data-holder-address className="whitespace-nowrap font-mono text-2xs text-text-faint">{shortAddress(row.wallet)}</span> : null}
              </span>
            </>;
            return <tr key={row.wallet} className="h-control-height-lg transition-colors hover:bg-surface-hover [&>td]:px-3">
              <td className="min-w-0"><div className="flex items-center gap-2"><span data-holder-rank className="text-xs tabular-nums text-text-faint">{ranks.get(row.wallet)}</span>
                {isPool
                  ? <span className="inline-flex min-w-0 items-center gap-2 rounded-xs">{walletContent}</span>
                  : <Link prefetch={false} href={`/profile/${row.wallet}`} className="inline-flex min-w-0 items-center gap-2 rounded-xs">{walletContent}</Link>}</div>
              </td>
              <td data-numeric className="whitespace-nowrap text-right font-semibold tabular-nums text-text">{decimals === null ? <span className="text-text-faint">—</span> : formatTokenAmount(row.balanceRaw, decimals)}</td>
              <td data-numeric className="whitespace-nowrap text-right tabular-nums text-text-muted">{row.supplyPercent === null ? <span className="text-text-faint">—</span> : <span className="coin-holder-share"><span>{formatPercent(row.supplyPercent, { sign: 'negative' })}</span><span aria-hidden="true" className="coin-holder-share-track"><span className="coin-holder-share-fill block" style={{ width: `${Math.min(100, Math.max(0, row.supplyPercent))}%` }} /></span></span>}</td>
              <td data-numeric className="whitespace-nowrap text-right tabular-nums text-text">{row.positionUsdlRaw === null ? <span className="text-text-faint">—</span> : formatCompactUsd(row.positionUsdlRaw, { raw: true, compact: true })}</td>
            </tr>;
          })}
        </tbody>
      </table>
    </div>
    {loaded.length > 0 ? <LoadMore auto={false} hasMore={holders.state === 'error' || hasMore} loading={holders.state === 'loading'} error={holders.state === 'error'} label="Load more holders" endLabel="That's everyone" onLoadMore={() => { if (holders.state === 'error') holders.retry(); else if (last?.nextCursor) setCursor(last.nextCursor); }} /> : null}
  </div>;
}

export default function HoldersTable({ poolAddress, price = null, previews, earlyEnabled, onProjectedCount }: { poolAddress: string; price?: number | null; previews?: readonly Preview[]; earlyEnabled?: boolean; onProjectedCount?: (count: number | null) => void }) {
  return <HoldersBody key={poolAddress} pool={poolAddress} price={price} previews={previews} earlyEnabled={earlyEnabled} onProjectedCount={onProjectedCount} />;
}
