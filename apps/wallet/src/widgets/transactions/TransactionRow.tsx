'use client';

/**
 * One activity row (in a day's row group) — used for both native txns and token transfers.
 *
 * Direction (sent vs received) is derived by comparing `fromAddress` to the
 * active wallet address passed in. With `onClick` the card is a button that
 * opens transaction detail.
 */

import type { ReactNode } from 'react';
import { ArrowDownLeft, ArrowUpRight, Check, FileCode2, Loader2, Repeat, X } from 'lucide-react';
import { ActivityRow, TokenLogo } from '@/components/ui';
import { cn } from '@/lib/cn';
import { en, type MessageCatalog } from '@/lib/locale/messages';
import { formatBalance, formatUsd } from '@/lib/format';
import { shortForm } from '@/components/ui/kit-styles';
import { useTokenMetaQuery, type TxHistoryRow } from '@/lib/queries';
import { ACTIVITY_WORDS } from './wording';
import type { Locale } from '@/lib/locale';

export interface TransactionRowProps {
  row: TxHistoryRow;
  walletAddress: string;
  onClick?: (hash: string) => void;
  /** Native txns label as "Sent"/"Received"; transfers add the symbol. */
  showSymbolInLabel?: boolean;
  /** PAX price for the fiat line of a PAX amount; otherwise the time shows. */
  paxPrice?: number;
  /** The time line (relative or clock) when no fiat value exists. */
  time?: string;
  /** Wording of the activity group; the caller passes the active language (English when absent). */
  wording?: MessageCatalog['activity'];
  locale?: Locale;
}

/** Up to 6 decimals, trailing zeros dropped, at least one decimal kept ("7.0", "1.5"). */
export function activityAmount(raw: string, decimals: number): string {
  const text = formatBalance(raw, decimals, 6);
  const [whole, fraction = ''] = text.split('.');
  return `${whole}.${fraction.replace(/0+$/, '') || '0'}`;
}

/** The 16 status badge on the leading disc or logo. */
export function StatusBadge({
  kind,
}: {
  kind: 'sent' | 'received' | 'swap' | 'approval' | 'contract' | 'pending' | 'failed';
}) {
  const glyph =
    kind === 'sent' ? (
      <ArrowUpRight />
    ) : kind === 'received' ? (
      <ArrowDownLeft />
    ) : kind === 'swap' ? (
      <Repeat />
    ) : kind === 'approval' ? (
      <Check />
    ) : kind === 'contract' ? (
      <FileCode2 />
    ) : kind === 'pending' ? (
      <Loader2 className="animate-spin motion-reduce:animate-none" />
    ) : (
      <X />
    );
  return (
    <span
      aria-hidden="true"
      className={cn(
        'absolute -bottom-0.5 -right-0.5 flex size-4 items-center justify-center rounded-full ring-2 ring-pax-bg [&_svg]:size-2.5',
        kind === 'pending'
          ? 'bg-pax-warning-muted text-pax-warning'
          : kind === 'failed'
            ? 'bg-pax-error-muted text-pax-error'
            : 'bg-pax-control text-pax-light'
      )}
    >
      {glyph}
    </span>
  );
}

export function RowIcon({
  symbol,
  native,
  glyph,
  badge,
}: {
  symbol: string;
  native: boolean;
  glyph: ReactNode;
  badge: ReactNode;
}) {
  return (
    <span className="relative inline-flex size-10 shrink-0">
      {native ? (
        <span className="flex size-10 items-center justify-center rounded-full bg-pax-control text-pax-light [&_svg]:size-5">
          {glyph}
        </span>
      ) : (
        <TokenLogo symbol={symbol} size={40} />
      )}
      {badge}
    </span>
  );
}

function ApprovalLabel({ row, locale }: { row: TxHistoryRow; locale: Locale }) {
  const known = row.details?.approvalSymbol;
  const metadata = useTokenMetaQuery(row.toAddress, false, false, {
    enabled: !known && !!row.toAddress,
  });
  const words = ACTIVITY_WORDS[locale];
  return (
    <>
      {words.approve} {known ?? metadata.data?.chain?.symbol ?? words.token}
    </>
  );
}

export function TransactionRow({
  row,
  walletAddress,
  onClick,
  showSymbolInLabel = false,
  paxPrice,
  time,
  wording,
  locale = 'en',
}: TransactionRowProps) {
  const t = wording ?? en.activity;
  const addr = walletAddress.toLowerCase();
  const isSent = row.fromAddress.toLowerCase() === addr;
  const amount = activityAmount(row.amountRaw, row.decimals);
  const directionLabel = isSent ? t.sent : t.received;
  const kind = row.details?.kind;
  const failed = row.details?.status === false;
  const call =
    kind === 'contract_call' ||
    kind === 'contract_deploy' ||
    (kind === 'unknown' && !!row.details?.method);
  const swap = kind === 'swap';
  const approval = kind === 'approval';
  const fullLabel = approval ? (
    <ApprovalLabel row={row} locale={locale} />
  ) : swap ? (
    row.details?.swapIn && row.details.swapOut ? (
      `${t.swap} ${row.details.swapIn} → ${row.details.swapOut}`
    ) : (
      t.swap
    )
  ) : call ? (
    t.contractCall
  ) : showSymbolInLabel ? (
    `${directionLabel} ${row.symbol}`
  ) : (
    directionLabel
  );
  const badge = failed
    ? 'failed'
    : swap
      ? 'swap'
      : approval
        ? 'approval'
        : call
          ? 'contract'
          : isSent
            ? 'sent'
            : 'received';
  const glyph = swap ? (
    <Repeat aria-hidden="true" />
  ) : approval ? (
    <Check aria-hidden="true" />
  ) : call ? (
    <FileCode2 aria-hidden="true" />
  ) : isSent ? (
    <ArrowUpRight aria-hidden="true" />
  ) : (
    <ArrowDownLeft aria-hidden="true" />
  );
  const showAmount = !approval && !call && !swap;
  const counterparty = isSent ? row.toAddress : row.fromAddress;
  const native = row.symbol === 'PAX' && row.decimals === 18 && !showSymbolInLabel;
  const value = Number.parseFloat(amount);
  const fiat = row.symbol === 'PAX' && paxPrice && value > 0 ? formatUsd(value * paxPrice) : null;

  return (
    <ActivityRow
      icon={
        <RowIcon
          symbol={row.symbol}
          native={native}
          glyph={glyph}
          badge={<StatusBadge kind={badge} />}
        />
      }
      title={fullLabel}
      sub={
        failed
          ? t.failed
          : call || swap || approval
            ? row.details?.method
            : counterparty
              ? `${isSent ? t.to : t.from} ${shortForm(counterparty)}`
              : isSent
                ? t.contractCall
                : ''
      }
      status={failed ? 'failed' : 'done'}
      amount={showAmount ? `${isSent ? '-' : '+'}${amount} ${row.symbol}` : undefined}
      fiat={showAmount ? (fiat ?? time ?? undefined) : time}
      direction={isSent ? 'out' : 'in'}
      onClick={onClick ? () => onClick(row.hash) : undefined}
      className="rounded-none desktop:min-h-row"
    />
  );
}
