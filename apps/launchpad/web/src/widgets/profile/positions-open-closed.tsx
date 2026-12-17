'use client';

import { usePublicCoins, visibleCoin } from '@/core/market/use-public-coins';

import { displayCoinText } from '@/utils/coin-text';
import { useMemo } from 'react';
import Link from 'next/link';
import { ArrowDownRight, ArrowUpRight } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Avatar, ErrorState, LoadMore, Skeleton, UnavailableState } from '@/ui/primitives';
import { formatPriceFromDecimalString, formatUnitsExact } from '@/utils/units';
import { formatTokenAmount, shortAddress, formatCompactUsd } from '@/utils/format';
import { useTokenMetadataBatch } from '@/hooks/market/use-token-metadata';
import type { TokenMetadata } from '@/widgets/home/types';
import { poolPath } from '@/core/app-foundation/navigation';
import { isSignedOutError } from '@/core/market/unsupported';
import { SignedOutState } from '@/ui/shared/signed-out-state';
import { MaskedAmount } from './balance-visibility';
import { isOpenPosition, portfolioIssue, positionValueRaw, usePortfolio, usePositionPages, type PortfolioPosition } from './portfolio-transport';
import { PoolStatus } from './portfolio-chain';
import { PortfolioIssueState } from './portfolio-issue-state';
import { CollectedPlaceholder, useProfileIssue } from './profile-issues';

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
  return <MaskedAmount className={cn('tabular-nums font-semibold text-num-md whitespace-nowrap [direction:ltr]', signed ? signClass(value) : 'text-text', className)}>{formatCompactUsd(value, { raw: true, signed })}</MaskedAmount>;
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

function PositionDetails({ position, decimals }: { position: PortfolioPosition; decimals: number | null }) {
  const balance = BigInt(position.balanceRaw);
  const cost = position.remainingCostUsdlRaw;
  const average = balance && cost !== null && decimals !== null
    ? BigInt(cost) * 10n ** BigInt(decimals + 12) / balance : null;
  const mark = position.markPrice;
  const price = mark && position.pricingQuality === 'priced' && mark.baseAsset.decimals !== null && BigInt(mark.denominator) > 0n
    ? BigInt(mark.numerator) * 10n ** 18n / BigInt(mark.denominator) : null;
  const money = (raw: string | bigint | null) => raw === null ? '—' : '$' + formatUnitsExact(BigInt(raw), 6);
  const figures = [
    ['Balance', decimals === null ? '—' : formatUnitsExact(balance, decimals)],
    ['Price', price === null ? '—' : '$' + formatUnitsExact(price, 18)],
    ['Value', money(positionValueRaw(position))],
    ['Cost basis', money(cost)],
    ['Average entry', average === null ? '—' : '$' + formatUnitsExact(average, 18)],
    ['Realized', money(position.realizedPnlRaw)],
    ['Unrealized', money(position.unrealizedPnlRaw)],
  ];
  return (
    <details className="mx-3 mb-2 text-xs text-text-muted">
      <summary className="cursor-pointer content-center min-h-control-height-lg text-sm">Position details</summary>
      <dl className="flex flex-col gap-2 py-2">
        {figures.map(([label, value]) => (
          <div key={label} className="flex flex-wrap justify-between gap-x-2">
            <dt>{label}</dt>
            <dd className="ms-auto whitespace-nowrap [direction:ltr] text-end tabular-nums text-text"><MaskedAmount>{value}</MaskedAmount></dd>
          </div>
        ))}
      </dl>
      {cost === null ? <p>Some coins have no known cost. Known cost only: <MaskedAmount>{money(position.knownRemainingCostUsdlRaw)}</MaskedAmount>.</p> : null}
    </details>
  );
}

function PositionRow({ position, identity, poolAddress, mode, owner }: { position: PortfolioPosition; identity: TokenIdentity; poolAddress: string | null; mode: 'open' | 'closed'; owner: boolean }) {
  const mark = position.markPrice;
  const decimals = mark ? mark.baseAsset.decimals : identity.decimals;
  const reference = mark?.source.sourceReference;
  const pool = poolAddress ?? (reference?.startsWith('pool:') ? reference.slice(5) : null);
  const price = mark && decimals !== null && position.pricingQuality === 'priced' && BigInt(mark.denominator) > 0n
    ? formatPriceFromDecimalString(formatUnitsExact(BigInt(mark.numerator) * 10n ** 18n / BigInt(mark.denominator), 18)) : null;
  const valueRaw = positionValueRaw(position);
  const result = mode === 'open' ? position.unrealizedPnlRaw : position.realizedPnlRaw;
  const resultRaw = result === null ? null : BigInt(result);
  const knownRealized = BigInt(position.knownRealizedSubtotalUsdlRaw);
  const dust = valueRaw !== null && valueRaw > 0n && valueRaw < 10_000n;
  return (
    <li>
      <Link prefetch={false} href={coinHref(position.tokenAddress, pool)} className={cn('flex min-h-list-row min-w-0 items-center gap-3 rounded-sm px-3 py-1.5 transition-colors duration-fast hover:bg-surface-1', resultRaw !== null && resultRaw > 0n && 'sl-row-wash-up', resultRaw !== null && resultRaw < 0n && 'sl-row-wash-down')}>
        <Avatar src={identity.logo} name={identity.symbol ?? identity.name} size="lg" shape="square" className="size-9!" decorative />
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="[overflow-wrap:anywhere] text-base font-semibold text-text" title={identity.name}>{identity.name}</span>
          <span className="flex min-w-0 flex-wrap items-baseline gap-x-2 text-sm text-text-muted">
            <span className="min-w-0 [overflow-wrap:anywhere]" title={position.tokenAddress}>{identity.symbol ?? (identity.known ? shortAddress(position.tokenAddress, 6, 4) : null)}</span>
            {mode === 'open' && decimals !== null ? (
              <MaskedAmount className="whitespace-nowrap tabular-nums"><span className="sr-only">Quantity </span>{formatTokenAmount(position.balanceRaw, decimals)}</MaskedAmount>
            ) : null}
            {mode === 'closed' ? <span className="min-w-0 [overflow-wrap:anywhere]"><span className="sr-only">Basis </span>{position.realizedBasisQuality}</span> : null}
          </span>
          {price && mode === 'open' ? <span className="whitespace-nowrap text-xs tabular-nums text-text-muted">{price} per coin</span> : null}
          {mode === 'open' && pool && /^0x[0-9a-f]{40}$/i.test(pool) ? <PoolStatus pool={pool} owner={owner} /> : null}
        </span>
        <span className="flex min-w-0 max-w-full flex-col items-end gap-0.5 text-end">
          <span className="sr-only">Position value </span>
          <Amount raw={valueRaw} className={cn(dust && 'text-text-faint')} />
          {valueRaw === null ? <span className="text-xs text-text-faint">no price yet</span> : null}
          <PositionResult raw={resultRaw} label={mode === 'open' ? 'Unrealized' : 'Realized'} />
          {mode === 'closed' && resultRaw === null ? <span className="text-xs text-text-muted"><span className="sr-only">Known realized </span><Amount raw={knownRealized} signed className="text-xs font-medium" /></span> : null}
        </span>
      </Link>
      <PositionDetails position={position} decimals={decimals} />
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
      {action ? <>, <Link prefetch={false} href={action.href} className="inline-flex min-h-control-height-lg items-center font-medium text-text hover:underline">{action.label}</Link></> : null}
      .
    </p>
  );
}

/** Empty-tab line: the owner gets a next step, a visitor gets a neutral sentence about the wallet. */
export function positionsEmptyCopy(mode: 'open' | 'closed', owner: boolean): { text: string; action: ProfileEmptyAction | null } {
  if (mode === 'open') {
    return owner
      ? { text: 'No open positions yet', action: { href: '/explore', label: 'browse coins' } }
      : { text: 'This wallet has no open positions', action: null };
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
 * service includes transfers and allocations in the same snapshot.
 */
export function PositionsOpenClosed({ wallet, mode, isOwner, className }: PositionsOpenClosedProps) {
  const portfolio = usePortfolio(wallet, isOwner);
  const first = portfolio.loadable.state === 'ready' ? portfolio.loadable.data : null;
  const pages = usePositionPages(first, wallet, portfolio.owner, true);
  const hidden = usePublicCoins(portfolio.owner);
  const rows = useMemo(() => pages.positions.filter(position => visibleCoin(hidden, position.tokenAddress) && (mode === 'open' ? isOpenPosition(position) : !isOpenPosition(position))), [pages.positions, mode, hidden]);
  const tokens = useMemo(() => rows.map(row => row.tokenAddress.toLowerCase()), [rows]);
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

  if (rows.length === 0 && !pages.hasMore) {
    const copy = positionsEmptyCopy(mode, isOwner ?? portfolio.owner);
    return <div className={className}><ProfileEmptyLine text={copy.text} action={copy.action} /></div>;
  }

  return (
    <div className={cn('flex flex-col gap-2', className)}>
      <ul aria-label={mode === 'open' ? 'Open positions' : 'Closed positions'} className="flex flex-col">
        {rows.map(position => (
          <PositionRow key={position.positionId} position={position} mode={mode} owner={portfolio.owner} identity={tokenIdentity(position.tokenAddress, metadata.data?.[position.tokenAddress.toLowerCase()])} poolAddress={metadata.data?.[position.tokenAddress.toLowerCase()]?.pool_address ?? null} />
        ))}
      </ul>
      {metadata.isError ? <p className="px-3 text-xs text-text-faint">Some coin names can't load right now.</p> : null}
      {pages.hasMore || pages.moreError ? <LoadMore onLoadMore={pages.loadMore} hasMore={pages.hasMore} loading={pages.loadingMore} error={!!pages.moreError} auto={false} label="Load more positions" /> : null}
    </div>
  );
}
