'use client';
import type { ReactNode } from 'react';
import Link from 'next/link';
import { cn } from '@/lib/utils';
import type { WalletIdentity } from '@/core/market/use-wallet-identities';
import { Avatar } from '@/ui/primitives';
import { formatUsdl, shortAddress, formatCompactUsd } from '@/utils/format';
import { metricTone } from './cups/cups-contract';

export interface RankRowProps {
  rank: number;
  wallet: string;
  identity?: WalletIdentity;
  /** Signed raw USDL (6 decimals) metric; null renders an em dash with the quality note. */
  metricSigned: string | null;
  /** Spoken label for the metric column, e.g. "Profit". */
  metricLabel?: string;
  /** Raw USDL prize for the rank (cup results); omitted on rolling boards. */
  prizeRaw?: string | null;
  /** Row belongs to the signed-in viewer. */
  self?: boolean;
  /** Kept for callers; both sizes draw the one list-row height. */
  size?: 'md' | 'lg';
  /** Secondary controls (Follow) rendered outside the row link. */
  actions?: ReactNode;
  qualityNote?: string | null;
  className?: string;
}

export function profileHref(wallet: string): string {
  return `/profile/${wallet.toLowerCase()}`;
}

const toneClass = { success: 'text-success', danger: 'text-danger', neutral: 'text-text' } as const;
const podiumTone = ['', 'text-rank-1', 'text-rank-2', 'text-rank-3'] as const;

/** Two small leaf sprays drawn around the rank figure of the first three. */
function LaurelMark() {
  return (
    <svg data-laurel aria-hidden="true" viewBox="0 0 32 20" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" className="pointer-events-none absolute inset-0 m-auto h-5 w-8">
      <path d="M7 3c-3 3-4 8-1 13" />
      <path d="M5.5 6.5 3.4 5.6M4.7 10l-2.3-.2M5.2 13.5l-2 .9M25 3c3 3 4 8 1 13" />
      <path d="M26.5 6.5l2.1-.9M27.3 10l2.3-.2M26.8 13.5l2 .9" />
    </svg>
  );
}

/** Rank figure, centred in the 40px column; the first three carry a laurel in their medal tone. */
export function RankMark({ rank }: { rank: number }) {
  const podium = rank >= 1 && rank <= 3;
  return (
    <span data-rank-mark className={cn('relative mx-auto inline-flex h-5 w-8 items-center justify-center text-sm tabular-nums', podium ? cn(podiumTone[rank], 'font-semibold') : 'text-text-muted')} data-numeric>
      {podium ? <LaurelMark /> : null}
      <span className="sr-only">Rank </span>
      <span>{rank}</span>
    </span>
  );
}

/** Ranked trader row (58px reference, the 56px list-row step): rank, round avatar, name over address, profit over the prize chip. */
export function RankRow({ rank, wallet, identity, metricSigned, metricLabel = 'Profit', prizeRaw = null, self = false, actions, qualityNote = null, className }: RankRowProps) {
  const address = wallet.toLowerCase();
  const handle = identity?.displayName?.trim() || null;
  const short = identity?.shortAddress ?? shortAddress(address, 6, 4);
  const tone = metricSigned === null ? 'neutral' : metricTone(metricSigned);
  return (
    <tr className={cn('relative h-list-row transition-colors duration-fast hover:bg-surface-2', self && 'bg-surface-2', className)} data-rank={rank} data-self={self || undefined}>
      <td className="w-10 p-0 text-center align-middle"><RankMark rank={rank} /></td>
      <td className="min-w-0 py-1.5 pl-2 align-middle">
        <div className="flex min-w-0 items-center gap-3">
          <Avatar src={identity?.avatarUrl ?? null} name={handle ?? short} size="lg" decorative />
          <div className="min-w-0 flex-1">
            {/* One link fills the row through its overlay; the name keeps its own line on a phone (data-keeps-size). */}
            <Link prefetch={false} href={profileHref(address)} title={handle ?? short} data-keeps-size className="flex min-w-0 flex-col items-start justify-center gap-0.5 text-base font-semibold leading-[var(--sl-leading-base)] text-text after:absolute after:inset-0 after:content-['']">
              <span className="block max-w-full truncate">{handle ?? short}</span>
              {handle ? <span className="block max-w-full truncate text-sm font-normal text-text-muted">{short}</span> : null}
            </Link>
            {self ? <span className="text-xs font-semibold text-text-muted">You</span> : null}
          </div>
        </div>
      </td>
      <td className="whitespace-nowrap py-1.5 pl-2 pr-3 text-right align-middle">
        <span className={cn('block text-md font-semibold leading-[var(--sl-leading-base)] tabular-nums', toneClass[tone])} data-numeric>
          <span className="sr-only">{metricLabel} </span>
          {metricSigned === null ? <span aria-label="no data yet">&mdash;</span> : formatCompactUsd(metricSigned, { raw: true, signed: true })}
        </span>
        {qualityNote ? <span className="block whitespace-normal text-xs text-text-faint">{qualityNote}</span> : null}
        {prizeRaw !== null ? (
          <span data-prize-chip className="mt-1 inline-flex h-5 items-center rounded-direction bg-surface-2 px-1.5 text-xs tabular-nums text-text" data-numeric>
            <span className="sr-only">Prize </span>{formatUsdl(prizeRaw, { fractionDigits: 0 })}
          </span>
        ) : null}
      </td>
      <td className="w-touch-target-min pr-2 align-middle"><div className="standings-action relative z-10 flex justify-end">{actions}</div></td>
    </tr>
  );
}
