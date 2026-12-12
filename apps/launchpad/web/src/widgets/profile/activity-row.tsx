'use client';

import { displayCoinText } from '@/utils/coin-text';
import Link from 'next/link';
import { ArrowUpRight } from 'lucide-react';
import { cn } from '@/lib/utils';
import { poolPath } from '@/core/app-foundation/navigation';
import { explorerTransactionUrl } from '@/core/clients/explorer-api';
import { Avatar, Tooltip } from '@/ui/primitives';
import { formatCompactUsd, formatTokenAmount, formatUsdl, relativeAge } from '@/utils/format';
import { ActivityReceipt } from './activity-receipt';
import { ActionBadge } from './action-badge';
import type { ActivityEvent, ActivityValue } from './activity-transport';
import { MaskedAmount } from './balance-visibility';

/** Token identity resolved for one event: launchpad metadata first, then the explorer, else "Unknown". */
export interface ActivityTokenIdentity {
  name: string | null;
  symbol: string | null;
  logo: string | null;
  decimals: number | null;
  poolAddress: string | null;
}

export function signedTokenAmount(amountRaw: bigint, decimals: number | null, symbol: string | null): string {
  const sign = amountRaw < 0n ? '-' : amountRaw > 0n ? '+' : '';
  const abs = amountRaw < 0n ? -amountRaw : amountRaw;
  const body = decimals === null ? `${abs.toString()} raw` : formatTokenAmount(abs, decimals, { maxFraction: 2 });
  return `${sign}${body}${symbol ? ` ${symbol}` : ''}`;
}

export function activityValueText(value: ActivityValue | null): string {
  if (!value) return '—';
  return value.unit === 'usdl' ? formatUsdl(value.raw, { compact: true }) : formatCompactUsd(value.value);
}

function absoluteTime(ms: number): string {
  return new Date(ms).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

export function ActivityRow({ event, identity, now, wallet }: { wallet?: string; event: ActivityEvent; identity: ActivityTokenIdentity; now: number }) {
  const known = !!identity.name;
  const title = displayCoinText(identity.name, event.tokenAddress);
  const subtitle = displayCoinText(identity.symbol, event.tokenAddress);
  const inflow = event.amountRaw > 0n;
  const explorer = explorerTransactionUrl(event.txHash);
  const coin = (
    <>
      <Avatar src={identity.logo} name={subtitle} size="lg" shape="square" decorative />
      <span className="min-w-0">
        <span className="block truncate text-base font-semibold text-text" title={title}>{title}</span>
        <span className={cn('block truncate text-sm text-text-muted', !known || !identity.symbol ? 'font-mono' : null)} title={subtitle}>{subtitle}</span>
      </span>
    </>
  );
  const time = (
    <Tooltip content={absoluteTime(event.occurredAt)}>
      <time dateTime={new Date(event.occurredAt).toISOString()} className="text-sm text-text-muted tabular-nums">{relativeAge(event.occurredAt, now)} ago</time>
    </Tooltip>
  );

  const amountText = signedTokenAmount(event.amountRaw, identity.decimals, subtitle);
  const amountTone = inflow ? 'text-success' : event.amountRaw < 0n ? 'text-danger' : 'text-text';
  // Phones: one cell across the coin, action and amount columns. The name and symbol wrap instead of
  // truncating, the action and time sit under the coin, and the amount keeps its number whole.
  const phoneName = <span className="block break-words text-base font-semibold text-text">{title}</span>;
  // The link keeps the name's line box (the small-screen touch-target minimum is moved off the box) and
  // takes its touch area from a centred pseudo-element, so name and symbol sit together as in unlinked rows.
  const phoneLinkClass = "relative block min-h-0! rounded-sm after:absolute after:left-1/2 after:top-1/2 after:h-full after:min-h-touch-target-min after:w-full after:min-w-touch-target-min after:-translate-x-1/2 after:-translate-y-1/2 after:content-['']";
  const receipt = wallet && identity.poolAddress && identity.decimals !== null && event.amountRaw !== 0n
    ? <ActivityReceipt event={event} wallet={wallet} pool={identity.poolAddress} decimals={identity.decimals} /> : null;
  const phone = (
    <td colSpan={3} data-activity-phone className="py-2 pl-3 pr-2 @[40rem]:sm:hidden">
      <span className="flex min-w-0 items-start gap-3">
        <Avatar src={identity.logo} name={subtitle} size="lg" shape="square" decorative />
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="flex min-w-0 items-start justify-between gap-2">
            <span className="min-w-0">
              {identity.poolAddress ? <Link prefetch={false} href={poolPath(125, identity.poolAddress)} className={phoneLinkClass}>{phoneName}</Link> : phoneName}
              <span className={cn('block break-all text-sm text-text-muted', !known || !identity.symbol ? 'font-mono' : null)}>{subtitle}</span>
            </span>
            <span className="flex shrink-0 flex-col items-end text-right">
              <MaskedAmount className={cn('text-num-md font-semibold tabular-nums', amountTone)}>
                <span data-activity-amount className="whitespace-nowrap" title={amountText}>{signedTokenAmount(event.amountRaw, identity.decimals, null)} <span data-activity-unit>{subtitle}</span></span>
              </MaskedAmount>
              <MaskedAmount className="whitespace-nowrap text-sm text-text-muted tabular-nums">{activityValueText(event.value)}</MaskedAmount>
            </span>
          </span>
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <ActionBadge kind={event.kind} />
            {time}
          </span>
          {receipt}
        </span>
      </span>
    </td>
  );

  return (
    <tr className="group h-table-row-comfortable transition-colors duration-fast hover:bg-surface-hover">
      {phone}
      <td className="hidden max-w-0 py-2 pl-3 pr-2 @[40rem]:sm:table-cell @[40rem]:sm:w-[var(--sl-activity-identity-width)]">
        {identity.poolAddress ? (
          <Link prefetch={false} href={poolPath(125, identity.poolAddress)} className="flex min-w-0 items-center gap-3 rounded-sm">{coin}</Link>
        ) : (
          <span className="flex min-w-0 items-center gap-3">{coin}</span>
        )}
      </td>
      <td className="hidden px-2 py-2 @[40rem]:sm:table-cell">
        <ActionBadge kind={event.kind} />
        {receipt}
      </td>
      <td className="hidden px-2 py-2 text-right @[40rem]:sm:table-cell">
        <MaskedAmount className={cn('block min-w-0 max-w-48 truncate text-num-md font-semibold tabular-nums', amountTone)}>
          <span title={amountText}>{amountText}</span>
        </MaskedAmount>
        <MaskedAmount className="block whitespace-nowrap text-sm text-text-muted tabular-nums">{activityValueText(event.value)}</MaskedAmount>
      </td>
      <td className="hidden px-2 py-2 text-right @[40rem]:sm:table-cell">{time}</td>
      <td className="w-10 py-2 pl-1 pr-2 text-right">
        {explorer ? (
          <a
            href={explorer}
            target="_blank"
            rel="noopener noreferrer"
            aria-label="View transaction on Paxeer explorer, opens in new tab"
            className="inline-flex size-control-height-sm items-center justify-center rounded-sm text-text-muted transition-colors duration-fast hover:bg-surface-active hover:text-text focus-visible:outline-2 focus-visible:outline-focus"
          >
            <ArrowUpRight aria-hidden="true" className="size-icon-sm" />
          </a>
        ) : null}
      </td>
    </tr>
  );
}
