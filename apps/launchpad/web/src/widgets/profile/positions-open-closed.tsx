'use client';

import { displayCoinText } from '@/utils/coin-text';
import { useMemo } from 'react';
import Link from 'next/link';
import { useQueries, useQuery } from '@tanstack/react-query';
import { ArrowDownRight, ArrowUpRight } from 'lucide-react';
import { queryKeys } from '@/core/query-keys';
import { marketCachePolicy } from '@/core/cache-policy';
import { browserStatsClient } from '@/core/market/client';
import { loadHoldersPage, type HoldersPage } from '@/core/market/use-holders';
import { cn } from '@/lib/utils';
import { Avatar, ErrorState, LoadMore, Skeleton, UnavailableState } from '@/ui/primitives';
import { formatTokenAmount, shortAddress, formatCompactUsd } from '@/utils/format';
import { useTokenMetadataBatch } from '@/hooks/market/use-token-metadata';
import type { TokenMetadata } from '@/widgets/home/types';
import { poolPath } from '@/core/app-foundation/navigation';
import { isSignedOutError } from '@/core/market/unsupported';
import { SignedOutState } from '@/ui/shared/signed-out-state';
import { MaskedAmount } from './balance-visibility';
import { isOpenPosition, portfolioIssue, positionValueRaw, usePortfolio, usePositionPages, type PortfolioPosition } from './portfolio-transport';
import { PortfolioIssueState } from './portfolio-issue-state';
import { CollectedPlaceholder, useProfileIssue } from './profile-issues';
import { AccountApiError, extendedProfile } from './account-transport';
import { toProfileIdentity, type ProfileIdentity } from './use-profile-data';

export interface PositionsOpenClosedProps {
  wallet: string;
  mode: 'open' | 'closed';
  isOwner?: boolean;
  className?: string;
}

export interface TokenIdentity { name: string; symbol: string | null; logo: string | null; known: boolean; decimals: number | null }

export function tokenIdentity(address: string, metadata: TokenMetadata | null | undefined): TokenIdentity {
  if (!metadata) return { name: displayCoinText(null, address), symbol: null, logo: null, known: false, decimals: null };
  return {
    name: displayCoinText(metadata.name, address),
    symbol: displayCoinText(metadata.symbol, address),
    logo: metadata.images?.logo ?? null,
    known: !!metadata.name?.trim(),
    decimals: typeof metadata.decimals === 'number' ? metadata.decimals : null,
  };
}

function signClass(raw: bigint | null): string {
  if (raw === null || raw === 0n) return 'text-text';
  return raw > 0n ? 'text-success' : 'text-danger';
}

function Amount({ raw, signed = false, className }: { raw: bigint | string | null; signed?: boolean; className?: string }) {
  if (raw === null) return <span className="text-text-faint" aria-label="Not available yet">&mdash;</span>;
  const value = typeof raw === 'bigint' ? raw : BigInt(raw);
  return <MaskedAmount className={cn('tabular-nums font-semibold text-num-md', signed ? signClass(value) : 'text-text', className)}>{formatCompactUsd(value, { raw: true, signed })}</MaskedAmount>;
}

/** Coin page link: the launchpad pool when the metadata registry names it, else the token address (the coin route resolves a token to its pool). */
export function coinHref(tokenAddress: string, poolAddress?: string | null): string {
  return poolPath(125, poolAddress && /^0x[0-9a-fA-F]{40}$/.test(poolAddress) ? poolAddress : tokenAddress);
}

function PositionResult({ raw, label }: { raw: bigint | null; label: string }) {
  return (
    <span className={cn('inline-flex items-center gap-1 rounded-xs px-1.5 py-0.5 text-num-sm tabular-nums', raw !== null && raw > 0n ? 'bg-percent-up-soft text-percent-up' : raw !== null && raw < 0n ? 'bg-percent-down-soft text-percent-down' : 'bg-surface-2 text-text-muted')}>
      <span className="sr-only">{label} </span>
      {raw !== null && raw > 0n ? <ArrowUpRight aria-hidden="true" className="size-3" /> : raw !== null && raw < 0n ? <ArrowDownRight aria-hidden="true" className="size-3" /> : null}
      <Amount raw={raw} signed className="text-num-sm font-semibold text-inherit" />
    </span>
  );
}

function PositionRow({ position, identity, poolAddress, mode, owner }: { position: PortfolioPosition; identity: TokenIdentity; poolAddress: string | null; mode: 'open' | 'closed'; owner: boolean }) {
  const decimals = identity.decimals ?? position.markPrice?.baseAsset.decimals ?? null;
  const valueRaw = positionValueRaw(position);
  const result = mode === 'open' ? position.unrealizedPnlRaw : position.realizedPnlRaw;
  const resultRaw = result === null ? null : BigInt(result);
  const knownRealized = BigInt(position.knownRealizedSubtotalUsdlRaw);
  const dust = valueRaw !== null && valueRaw > 0n && valueRaw < 10_000n;
  return (
    <li>
      <Link prefetch={false} href={coinHref(position.tokenAddress, poolAddress)} className={cn('flex min-h-list-row min-w-0 items-center gap-3 rounded-sm px-3 py-1.5 transition-colors duration-fast hover:bg-surface-1', resultRaw !== null && resultRaw > 0n && 'sl-row-wash-up', resultRaw !== null && resultRaw < 0n && 'sl-row-wash-down')}>
        <Avatar src={identity.logo} name={identity.symbol ?? identity.name} size="lg" shape="square" decorative />
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="truncate text-base font-semibold text-text" title={identity.name}>{identity.name}</span>
          <span className="flex min-w-0 items-baseline gap-2 text-sm text-text-muted">
            <span className="min-w-0 truncate" title={position.tokenAddress}>{identity.symbol ?? shortAddress(position.tokenAddress, 6, 4)}</span>
            {mode === 'open' ? <MaskedAmount className="min-w-0 truncate tabular-nums"><span className="sr-only">Quantity </span>{decimals !== null ? formatTokenAmount(position.balanceRaw, decimals) : `${position.balanceRaw} raw`}</MaskedAmount> : <span className="min-w-0 truncate"><span className="sr-only">Basis </span>{position.realizedBasisQuality}</span>}
          </span>
          {mode === 'open' && owner ? <span className="text-xs font-medium text-text-muted">Sell</span> : null}
        </span>
        <span className="flex min-w-0 max-w-full flex-col items-end gap-0.5 text-right">
          <span className="sr-only">Position value </span>
          <Amount raw={valueRaw} className={cn(dust && 'text-text-faint')} />
          {valueRaw === null ? <span className="text-2xs text-text-faint">no price yet</span> : null}
          <PositionResult raw={resultRaw} label={mode === 'open' ? 'Unrealized' : 'Realized'} />
          {mode === 'closed' ? <span className="text-xs text-text-muted"><span className="sr-only">Known realized </span><Amount raw={knownRealized} signed className="text-xs font-medium" /></span> : null}
        </span>
      </Link>
    </li>
  );
}

/** A coin the wallet holds outside its trade-built positions: its creation allocation, read from the coin's holder list. */
export interface HeldBalance { tokenAddress: string; poolAddress: string; balanceRaw: string }

const MAX_CREATED_COINS = 10;

/** The wallet's balance on one holder page: the transfer-coverage row first, else the share row. */
export function holderBalance(page: HoldersPage, wallet: string): string | null {
  const address = wallet.toLowerCase();
  const row = page.rows.find(entry => entry.wallet.toLowerCase() === address);
  const balance = row?.balanceRaw ?? page.legacyShare?.[address]?.balance ?? null;
  return balance !== null && /^[1-9][0-9]*$/.test(balance) ? balance : null;
}

/**
 * Balances of the coins this wallet created (published profile `creatorPools`)
 * that the trade-built portfolio snapshot does not list as open. The snapshot
 * is built from trades, so a creation allocation the wallet never bought is
 * not in it; the coin's holder list on the stats host does carry it.
 */
function useCreatedCoinBalances(wallet: string, enabled: boolean): HeldBalance[] {
  const address = wallet.toLowerCase();
  const profile = useQuery<ProfileIdentity | null>({
    queryKey: queryKeys.userProfile(address),
    queryFn: async ({ signal }) => {
      try {
        return toProfileIdentity((await extendedProfile(address, signal)).data.profile);
      } catch (error) {
        if (error instanceof AccountApiError && error.status === 404) return null;
        throw error;
      }
    },
    retry: false,
    enabled: enabled && /^0x[0-9a-f]{40}$/.test(address),
    staleTime: 30_000,
  });
  const statsClient = browserStatsClient();
  const pools = useMemo(() => (profile.data?.creatorPools ?? [])
    .filter(pool => /^0x[0-9a-fA-F]{40}$/.test(pool.poolAddress) && /^0x[0-9a-fA-F]{40}$/.test(pool.tokenAddress))
    .slice(0, MAX_CREATED_COINS), [profile.data]);
  const holders = useQueries({
    queries: pools.map(pool => ({
      queryKey: queryKeys.holders(statsClient?.config.apiOrigin ?? '', pool.poolAddress.toLowerCase(), null),
      queryFn: ({ signal }: { signal: AbortSignal }) => loadHoldersPage(pool.poolAddress.toLowerCase(), null, signal, statsClient),
      enabled: enabled && statsClient !== null,
      ...marketCachePolicy.holders,
      retryOnMount: false,
    })),
  });
  return pools.flatMap((pool, index) => {
    const page = holders[index]?.data;
    const balanceRaw = page ? holderBalance(page, address) : null;
    return balanceRaw ? [{ tokenAddress: pool.tokenAddress.toLowerCase(), poolAddress: pool.poolAddress.toLowerCase(), balanceRaw }] : [];
  });
}

function HeldBalanceRow({ held, identity }: { held: HeldBalance; identity: TokenIdentity }) {
  return (
    <li>
      <Link prefetch={false} href={coinHref(held.tokenAddress, held.poolAddress)} className="flex min-h-list-row min-w-0 items-center gap-3 rounded-sm px-3 py-1.5 transition-colors duration-fast hover:bg-surface-1">
        <Avatar src={identity.logo} name={identity.symbol ?? identity.name} size="lg" shape="square" decorative />
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="truncate text-base font-semibold text-text" title={identity.name}>{identity.name}</span>
          <span className="flex min-w-0 items-baseline gap-2 text-sm text-text-muted">
            <span className="min-w-0 truncate" title={held.tokenAddress}>{identity.symbol ?? shortAddress(held.tokenAddress, 6, 4)}</span>
            <MaskedAmount className="min-w-0 truncate tabular-nums"><span className="sr-only">Quantity </span>{identity.decimals !== null ? formatTokenAmount(held.balanceRaw, identity.decimals) : `${held.balanceRaw} raw`}</MaskedAmount>
          </span>
        </span>
        <span className="flex min-w-0 max-w-full flex-col items-end gap-0.5 text-right">
          <span className="text-sm font-medium text-text-muted">Creator allocation</span>
          <span className="text-2xs text-text-faint">not in portfolio value</span>
        </span>
      </Link>
    </li>
  );
}

/** The quiet link a line ends with; it does what the old empty-state button did. */
export interface ProfileEmptyAction { href: string; label: string }

/**
 * A profile tab with nothing in it: one centred muted sentence, no icon,
 * title or button. With the tab panel's 12 px it sits 48 px under the tab
 * row, and the card ends 48 px under it. `text` carries no final stop; an
 * action is appended as ", <link>." so the line stays one sentence.
 */
export function ProfileEmptyLine({ text, action, spacing = 'tab' }: { text: string; action?: ProfileEmptyAction | null; spacing?: 'tab' | 'inline' }) {
  return (
    <p data-profile-empty className={cn('text-center text-sm text-text-muted', spacing === 'tab' ? 'py-9' : 'py-3')}>
      {text}
      {action ? <>, <Link prefetch={false} href={action.href} className="font-medium text-text hover:underline">{action.label}</Link></> : null}
      .
    </p>
  );
}

/** Empty-tab line: the owner gets a next step, a visitor gets a neutral sentence about the wallet. */
export function positionsEmptyCopy(mode: 'open' | 'closed', owner: boolean): { text: string; action: ProfileEmptyAction | null } {
  if (mode === 'open') {
    // Positions are built from trades: coins the wallet got without a trade (a creation allocation) may be missing, so never claim it holds nothing.
    return owner
      ? { text: 'No open positions yet', action: { href: '/explore', label: 'browse coins' } }
      : { text: 'This wallet has no open positions from trades', action: null };
  }
  return owner
    ? { text: 'No closed positions yet', action: null }
    : { text: "This wallet hasn't closed a position yet", action: null };
}

/**
 * Open (balance above zero) or Closed (zero balance) positions from the
 * production v3 portfolio snapshot (GET /v3/me/portfolio for the signed-in
 * owner, GET /v3/wallets/{wallet}/portfolio for everyone else), token
 * identity from the metadata batch. The snapshot carries no trade count or
 * close time, so closed rows show the realized figures it does carry. The
 * snapshot is built from trades, so the Open tab adds the balance of each coin
 * the wallet created from that coin's holder list when the snapshot omits it.
 */
export function PositionsOpenClosed({ wallet, mode, isOwner, className }: PositionsOpenClosedProps) {
  const portfolio = usePortfolio(wallet, isOwner);
  const first = portfolio.loadable.state === 'ready' ? portfolio.loadable.data : null;
  const pages = usePositionPages(first, wallet, portfolio.owner);
  const rows = useMemo(() => pages.positions.filter(position => (mode === 'open' ? isOpenPosition(position) : !isOpenPosition(position))), [pages.positions, mode]);
  const createdBalances = useCreatedCoinBalances(wallet, mode === 'open' && portfolio.loadable.state === 'ready');
  // Held coins the snapshot does not list as open; only once every page is loaded, so a later page cannot list the same coin again.
  const held = useMemo(() => (mode !== 'open' || pages.hasMore ? [] : createdBalances.filter(balance => !rows.some(row => row.tokenAddress.toLowerCase() === balance.tokenAddress))), [mode, pages.hasMore, createdBalances, rows]);
  const tokens = useMemo(() => [...rows.map(row => row.tokenAddress.toLowerCase()), ...held.map(balance => balance.tokenAddress)], [rows, held]);
  const metadata = useTokenMetadataBatch(tokens);
  const issue = portfolioIssue(portfolio.loadable, portfolio.owner);
  const failed = !issue && portfolio.loadable.state === 'error' && !(portfolio.owner && isSignedOutError(portfolio.loadable.error));
  const label = mode === 'open' ? 'Open positions' : 'Closed positions';
  const collected = useProfileIssue(`positions-${mode}`, failed && portfolio.loadable.state === 'error' ? { label, error: portfolio.loadable.error, retry: portfolio.loadable.retry } : null);

  if (portfolio.loadable.state === 'loading') return <Skeleton variant="rows" rows={1} label={`Loading ${mode} positions`} className={className} />;
  if (issue) return <PortfolioIssueState issue={issue} className={className} />;
  if (portfolio.loadable.state === 'unsupported') return <UnavailableState title={label} plural operation={portfolio.loadable.operation} status={portfolio.loadable.status} notServed={portfolio.loadable.notServed} error={portfolio.loadable.error} message="Check back in a bit" onRetry={portfolio.refetch} className={className} />;
  if (portfolio.loadable.state === 'error') {
    if (portfolio.owner && isSignedOutError(portfolio.loadable.error)) {
      return <SignedOutState title={`Sign in to see your ${mode} positions`} body="Sign in again to see your positions." className={className} />;
    }
    if (collected) return <CollectedPlaceholder label={label} className={className} />;
    return <ErrorState title="Can't load positions right now" message="Check your connection and try again" onRetry={portfolio.loadable.retry} className={className} />;
  }

  if (rows.length === 0 && held.length === 0 && !pages.hasMore) {
    const copy = positionsEmptyCopy(mode, isOwner ?? portfolio.owner);
    return <div className={className}><ProfileEmptyLine text={copy.text} action={copy.action} /></div>;
  }

  return (
    <div className={cn('flex flex-col gap-2', className)}>
      <ul aria-label={mode === 'open' ? 'Open positions' : 'Closed positions'} className="flex flex-col">
        {rows.map(position => (
          <PositionRow key={position.positionId} position={position} mode={mode} owner={portfolio.owner} identity={tokenIdentity(position.tokenAddress, metadata.data?.[position.tokenAddress.toLowerCase()])} poolAddress={metadata.data?.[position.tokenAddress.toLowerCase()]?.pool_address ?? null} />
        ))}
        {held.map(balance => (
          <HeldBalanceRow key={`held:${balance.tokenAddress}`} held={balance} identity={tokenIdentity(balance.tokenAddress, metadata.data?.[balance.tokenAddress])} />
        ))}
      </ul>
      {metadata.isError ? <p className="px-3 text-xs text-text-faint">Some coin names can't load right now.</p> : null}
      {pages.hasMore || pages.moreError ? <LoadMore onLoadMore={pages.loadMore} hasMore={pages.hasMore} loading={pages.loadingMore} error={!!pages.moreError} auto={false} label="Load more positions" /> : null}
    </div>
  );
}
