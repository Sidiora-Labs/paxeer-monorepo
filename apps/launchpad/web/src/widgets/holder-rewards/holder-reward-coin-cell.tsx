'use client';

import Link from 'next/link';
import { Crown } from 'lucide-react';
import { cn } from '@/lib/utils';
import { AgeChip, Avatar, StatusBadge } from '@/ui/primitives';
import CopyAddress from '@/ui/shared/copy-address';
import { shortAddress } from '@/utils/format';
import { TokenLinkIcons, UsdlBadge } from './holder-reward-token-card';
import type { SocialLink } from './holder-rewards-presentation';

/** Card surface of the holder-rewards screen: one step above the canvas, a hairline edge, 12 px corners. */
export const holderRewardsCardClass = 'min-w-0 rounded-sm border border-surface-3 bg-surface-1';

const crownTone: Record<number, string> = { 1: 'text-rank-1', 2: 'text-rank-2', 3: 'text-rank-3' };

/** Rank in the muted role; the first three carry a small crown in their rank colour. */
export function RankMark({ rank, className }: { rank: number; className?: string }) {
  return (
    <span data-rank className={cn('inline-flex items-center justify-center gap-0.5 text-sm font-semibold tabular-nums text-text-muted', className)}>
      {crownTone[rank] ? <Crown data-rank-crown aria-hidden="true" className={cn('size-3 shrink-0', crownTone[rank])} /> : null}
      <span className="sr-only">Rank </span>
      <span data-numeric>{rank}</span>
    </span>
  );
}

export interface CoinIdentityProps {
  name: string;
  symbol: string;
  image: string | null;
  tokenAddress: string | null;
  /** Coin page; the name link stretches over the nearest positioned ancestor. Null renders a heading. */
  href: string | null;
  createdAt: string | number | null;
  links: SocialLink[];
  strategyActive: boolean;
  /** Screen-reader summary read after the name. */
  summary?: string;
  /** Rounds the stretched link overlay with the card it covers. */
  overlayClassName?: string;
  className?: string;
}

/**
 * Below 835 px the app gives every link and button a 44 px touch target. The controls in this cell keep that
 * target but give back 12 px above and below, so the two text lines keep the 56 px row of the reference.
 */
const touchTargetBleed = 'max-[834px]:-my-3';

/**
 * The coin cell shared by the top-paying card, the table and the grid cards: a 40 px coin avatar, the name over
 * the ticker with a copy control, and one line with the age, the paired coin and the coin's links.
 */
export function CoinIdentity({ name, symbol, image, tokenAddress, href, createdAt, links, strategyActive, summary, overlayClassName, className }: CoinIdentityProps) {
  const ticker = symbol && tokenAddress && symbol === shortAddress(tokenAddress) ? symbol : symbol ? `$${symbol}` : '';
  const title = (
    <>
      <span className="min-w-0 truncate" title={name}>{name}</span>
      {summary ? <span className="sr-only">{summary}</span> : null}
    </>
  );
  return (
    <div className={cn('flex min-w-0 items-center gap-3', className)}>
      <Avatar src={image} name={name} size="lg" shape="square" decorative />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <div className="flex min-w-0 items-baseline gap-1.5">
          {href ? (
            <Link prefetch={false} href={href} className={cn("flex min-w-0 shrink items-center text-base font-semibold text-text after:absolute after:inset-0 after:content-['']", touchTargetBleed, overlayClassName)}>
              {title}
            </Link>
          ) : (
            <h3 className="flex min-w-0 shrink items-center text-base font-semibold text-text">{title}</h3>
          )}
          {ticker ? <span className="min-w-0 shrink-[2] truncate text-sm text-text-muted max-sm:hidden" title={ticker}>{ticker}</span> : null}
          {tokenAddress ? <CopyAddress address={tokenAddress} variant="icon" className={cn('relative z-10 shrink-0 self-center', touchTargetBleed)} /> : null}
        </div>
        <div className="flex min-w-0 items-center gap-x-2 overflow-hidden whitespace-nowrap text-sm text-text-muted">
          <AgeChip iso={createdAt} className="text-sm text-text-muted" />
          <UsdlBadge />
          <TokenLinkIcons links={links} tokenAddress={tokenAddress} className={touchTargetBleed} />
          {!strategyActive ? <StatusBadge status="neutral">Strategy changed</StatusBadge> : null}
        </div>
      </div>
    </div>
  );
}
