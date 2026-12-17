'use client';

import { useMemo } from 'react';
import Link from 'next/link';
import { cn } from '@/lib/utils';
import { Avatar, ErrorState, SectionHeader, Skeleton } from '@/ui/primitives';
import { profitDefinition } from '@/core/market/profit';
import { useProfit, type CoinProfit } from './profit-window';
import { shortAddress, formatCompactUsd } from '@/utils/format';
import { useTokenMetadataBatch } from '@/hooks/market/use-token-metadata';
import { MaskedAmount } from './balance-visibility';
import { coinHref, tokenIdentity } from './positions-open-closed';
import { useProfileIssue } from './profile-issues';

export interface TopTradesProps {
  wallet: string;
  isOwner?: boolean;
  limit?: number;
  className?: string;
}

function TradeRow({ trade, name, symbol, logo, poolAddress }: { trade: CoinProfit; name: string; symbol: string | null; logo: string | null; poolAddress: string | null }) {
  const realizedRaw = BigInt(trade.profitRaw);
  const tone = realizedRaw > 0n ? 'text-success' : realizedRaw < 0n ? 'text-danger' : 'text-text';
  return (
    <li>
      <Link prefetch={false} href={coinHref(trade.tokenAddress, poolAddress)} className={cn('rounded-sm flex min-h-14 min-w-0 items-center gap-3 px-3 py-2 transition-colors duration-fast hover:bg-surface-1', realizedRaw > 0n && 'sl-row-wash-up', realizedRaw < 0n && 'sl-row-wash-down')}>
        <Avatar src={logo} name={symbol ?? name} size="lg" shape="square" className="size-9!" decorative />
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap gap-x-1 [overflow-wrap:anywhere] text-base font-semibold text-text" title={`${name}${symbol ? ` ${symbol}` : ''}`}>{name}{symbol ? <span className="font-semibold text-text-muted">{symbol}</span> : null}</span>
          <span className="block font-mono-sl text-sm text-text-faint">{shortAddress(trade.tokenAddress, 6, 4)}</span>
        </span>
        <span className="flex shrink-0 flex-col items-end">
          <MaskedAmount className={cn('whitespace-nowrap [direction:ltr] text-base font-semibold tabular-nums', tone)}>{formatCompactUsd(realizedRaw, { raw: true, signed: true })}</MaskedAmount>
          <span className="text-xs text-text-faint">realized</span>
        </span>
      </Link>
    </li>
  );
}

export function TopTrades({ wallet, limit = 5, className }: TopTradesProps) {
  const { query, range } = useProfit(wallet);
  const collected = useProfileIssue('top-trades', query.isError ? { label: 'Top trades', error: query.error, retry: () => void query.refetch() } : null);
  const trades = useMemo(() => query.data?.coins.slice(0, limit) ?? [], [query.data, limit]);
  const tokens = useMemo(() => trades.map(trade => trade.tokenAddress.toLowerCase()), [trades]);
  const metadata = useTokenMetadataBatch(tokens);

  return (
    <section aria-labelledby="top-trades-title" className={cn('flex flex-col gap-2 rounded-lg bg-surface-1 p-3', className)}>
      <SectionHeader
        title={<span id="top-trades-title" title={profitDefinition}>Top trades</span>}
        level={2}
        count={trades.length || undefined}
        action={<span title={profitDefinition} className="text-xs text-text-faint">Profit · {range}</span>}
        className="items-center px-1"
      />
      {query.isLoading ? (
        <Skeleton variant="rows" rows={3} label="Loading top trades" />
      ) : query.isError && collected ? (
        <div data-top-trades-placeholder aria-hidden="true" className="min-h-14" />
      ) : query.isError ? (
        <ErrorState variant="inline" title="Can't load top trades right now" message="Can't load top trades right now" onRetry={() => void query.refetch()} />
      ) : trades.length === 0 ? (
        <div data-top-trades-empty className="flex flex-col items-center gap-1 px-4 py-4 text-center">
          <p className="text-base font-semibold text-text">No ranked sales yet.</p>
          <p className="text-sm text-text-muted">No sales with a known cost basis in this period.</p>
        </div>
      ) : (
        <ol aria-label="Top trades" className="flex flex-col">
          {trades.map(trade => {
            const meta = metadata.data?.[trade.tokenAddress.toLowerCase()];
            const identity = tokenIdentity(trade.tokenAddress, meta);
            return <TradeRow key={trade.poolAddress} trade={trade} name={identity.name} symbol={identity.symbol} logo={identity.logo} poolAddress={trade.poolAddress} />;
          })}
        </ol>
      )}
    </section>
  );
}
