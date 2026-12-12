'use client';

import { displayCoinText } from '@/utils/coin-text';
import type { MouseEvent } from 'react';
import { AtSign, Coins, ExternalLink, Globe, Send } from 'lucide-react';
import { cn } from '@/lib/utils';
import { CoinIdentity, holderRewardsCardClass, RankMark } from './holder-reward-coin-cell';
import { explorerHref, holdersPaidText, mcapText, rewardsText, rewardsValueText, usdlAmountParts, type SocialKind, type SocialLink } from './holder-rewards-presentation';

export interface HolderRewardTokenCardProps {
  name: string;
  symbol: string;
  image: string | null;
  tokenAddress: string | null;
  /** Coin page destination; null renders a static card (create preview). */
  href: string | null;
  createdAt: string | number | null;
  links?: SocialLink[];
  /** Cumulative USDL distributed to holders, raw 6 decimals; null when unknown. */
  distributedRaw: string | null;
  mcapRaw: string | null;
  holdersPaid: number | null;
  /** False when the pool's fee strategy is no longer Holders. */
  strategyActive?: boolean;
  rank?: number;
  surface?: 'canvas' | 'surface-1';
  loading?: boolean;
  className?: string;
}

const socialMeta: Record<SocialKind, { label: string; Icon: typeof Globe }> = {
  website: { label: 'Website', Icon: Globe },
  twitter: { label: 'X profile', Icon: AtSign },
  telegram: { label: 'Telegram', Icon: Send },
};

function stop(event: MouseEvent) {
  event.stopPropagation();
}

export function UsdlBadge({ size = 'sm', className }: { size?: 'sm' | 'md'; className?: string }) {
  return (
    <span className={cn('inline-flex shrink-0 items-center gap-1 rounded-pill bg-surface-3 font-bold text-text-muted', size === 'md' ? 'h-6 px-2 text-xs' : 'h-5 px-1.5 text-2xs', className)} title="Rewards are paid in USDL">
      <Coins aria-hidden="true" className={size === 'md' ? 'size-3.5' : 'size-3'} />
      <span>USDL</span>
    </span>
  );
}

export function TokenLinkIcons({ links, tokenAddress, className }: { links: SocialLink[]; tokenAddress: string | null; className?: string }) {
  if (links.length === 0 && !tokenAddress) return null;
  return (
    <span className={cn('relative z-10 inline-flex shrink-0 items-center gap-0.5', className)}>
      {links.map(link => {
        const meta = socialMeta[link.kind];
        return (
          <a
            key={link.kind}
            href={link.href}
            target="_blank"
            rel="noreferrer noopener"
            onClick={stop}
            aria-label={`${meta.label}, opens in new tab`}
            data-keeps-size
            className="sl-hit-area inline-flex size-5 items-center justify-center rounded-xs text-text-faint transition-colors hover:bg-surface-hover hover:text-text"
          >
            <meta.Icon aria-hidden="true" className="size-icon-sm" />
          </a>
        );
      })}
      {tokenAddress ? (
        <a
          href={explorerHref(tokenAddress)}
          target="_blank"
          rel="noreferrer noopener"
          onClick={stop}
          aria-label="View on explorer, opens in new tab"
          data-keeps-size
          className="sl-hit-area inline-flex size-5 items-center justify-center rounded-xs text-text-faint transition-colors hover:bg-surface-hover hover:text-text"
        >
          <ExternalLink aria-hidden="true" className="size-icon-sm" />
        </a>
      ) : null}
    </span>
  );
}

/**
 * Ranked holder-rewards coin card for the grid view: the card surface with a hairline edge and 12 px corners,
 * the rank (crowned for the first three), the shared coin cell, then the rewards in the gain colour, the
 * market cap and the holders paid. The whole card is reachable through the name link overlay while copy and
 * external links stay separately focusable.
 */
export default function HolderRewardTokenCard({
  name: rawName,
  symbol: rawSymbol,
  image,
  tokenAddress,
  href,
  createdAt,
  links = [],
  distributedRaw,
  mcapRaw,
  holdersPaid,
  strategyActive = true,
  rank,
  surface = 'canvas',
  loading = false,
  className,
}: HolderRewardTokenCardProps) {
  const name = displayCoinText(rawName, tokenAddress);
  const symbol = displayCoinText(rawSymbol, tokenAddress);
  const distributed = usdlAmountParts(distributedRaw);
  const cardSurface = surface === 'canvas' ? holderRewardsCardClass : cn(holderRewardsCardClass, 'bg-surface-2');

  if (loading) {
    return (
      <div aria-busy="true" className={cn('flex h-full min-w-0 flex-col gap-4 p-4', cardSurface, className)}>
        <span className="sr-only">Loading coin</span>
        <div aria-hidden="true" className="flex items-center gap-3">
          <span className="sl-skeleton size-avatar-lg rounded-coin" />
          <div className="flex flex-1 flex-col gap-2">
            <span className="sl-skeleton h-3 w-2/3" />
            <span className="sl-skeleton h-3 w-1/3" />
          </div>
        </div>
        <div aria-hidden="true" className="flex flex-col gap-2">
          <span className="sl-skeleton h-3 w-1/3" />
          <span className="sl-skeleton h-5 w-1/2" />
          <span className="sl-skeleton h-3 w-2/5" />
        </div>
      </div>
    );
  }

  const summary = `${distributedRaw ? `, ${rewardsText(distributedRaw)} distributed to holders` : ', rewards not available yet'}${mcapRaw ? `, market cap ${mcapText(mcapRaw)}` : ', market cap not available yet'}`;
  const missing = <span aria-label="Not available yet">{'\u2014'}</span>;

  return (
    <article className={cn('group relative flex h-full min-w-0 flex-col gap-4 p-4 transition-colors duration-fast', cardSurface, href && 'hover:bg-surface-hover', className)}>
      <div className="flex min-w-0 items-center gap-2">
        {rank !== undefined ? <RankMark rank={rank} className="shrink-0" /> : null}
        <CoinIdentity
          name={name}
          symbol={symbol}
          image={image}
          tokenAddress={tokenAddress}
          href={href}
          createdAt={createdAt}
          links={links}
          strategyActive={strategyActive}
          summary={summary}
          overlayClassName="after:rounded-sm"
          className="flex-1"
        />
      </div>
      <dl className="mt-auto grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-3 gap-y-1 text-sm">
        <dt className="text-text-muted">Holder rewards</dt>
        <dd data-figure="rewards" data-numeric className={cn('min-w-0 truncate text-right text-md font-semibold tabular-nums', distributedRaw === null ? 'text-text-faint' : 'text-success')}>
          {distributedRaw === null ? missing : rewardsValueText(distributedRaw)}
        </dd>
        {distributedRaw === null ? null : (
          <dd data-figure="rewards-amount" data-numeric className="col-span-2 -mt-1 truncate text-right text-sm tabular-nums text-text-muted">{distributed.amount} {distributed.unit}</dd>
        )}
        <dt className="text-text-muted">Market cap</dt>
        <dd data-figure="mcap" data-numeric className={cn('min-w-0 truncate text-right text-sm font-semibold tabular-nums', mcapRaw === null ? 'text-text-faint' : 'text-text')}>
          {mcapRaw === null ? missing : mcapText(mcapRaw)}
        </dd>
        <dt className="text-text-muted">Holders paid</dt>
        <dd data-figure="holders" data-numeric className={cn('min-w-0 truncate text-right text-sm font-semibold tabular-nums', holdersPaid === null ? 'text-text-faint' : 'text-text')}>
          {holdersPaid === null ? missing : holdersPaidText(holdersPaid)}
        </dd>
      </dl>
    </article>
  );
}
