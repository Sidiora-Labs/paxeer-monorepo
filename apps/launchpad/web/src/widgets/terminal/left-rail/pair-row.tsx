'use client';
import { launchpadGeometry } from '@/app/presentation-tokens';

import { displayCoinText } from '@/utils/coin-text';
import { AtSign, Globe, MessageCircle, Send, Users, type LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Avatar, PercentPill, StageBadge, Tooltip } from '@/ui/primitives';
import { formatCompactUsd, formatCount, relativeAge } from '@/utils/format';
import type { RailPairRow, SocialKind } from './rows';
import { TerminalCoinLink, type TerminalCoinPreview } from '../terminal-navigation';

const socialIcon: Record<SocialKind, LucideIcon> = { website: Globe, twitter: AtSign, telegram: Send, discord: MessageCircle };
const socialLabel: Record<SocialKind, string> = { website: 'Website', twitter: 'X profile', telegram: 'Telegram', discord: 'Discord' };

export interface PairRowProps {
  row: RailPairRow;
  active: boolean;
  now: number;
}

/** The symbol link covers the pair row; social links sit above it. */
export function PairRow({ row, active, now }: PairRowProps) {
  row = { ...row, name: displayCoinText(row.name, row.tokenAddress ?? row.poolAddress), symbol: displayCoinText(row.symbol, row.tokenAddress ?? row.poolAddress) };
  const preview: TerminalCoinPreview = { poolAddress: row.poolAddress, tokenAddress: row.tokenAddress ?? null, name: row.name, symbol: row.symbol, image: row.image, mcapRaw: row.mcapRaw ?? null, priceRaw: row.price ?? null, change24h: row.change24h ?? null, createdAtMs: row.createdAtMs };
  const { change } = row;
  return (
    <li
      data-pool={row.poolAddress}
      className={cn('sl-hairline relative flex min-h-11 items-center gap-2 px-2 transition-colors duration-fast', active ? 'bg-surface-3' : 'bg-surface-1 hover:bg-surface-hover', change.value !== null && change.value !== 0 && (change.value > 0 ? 'sl-row-wash-up' : 'sl-row-wash-down'))}
    >
      <Avatar src={row.image} name={row.name} size="md" shape="square" decorative badge={row.stage ? <StageBadge stage={row.stage} size={launchpadGeometry.smallBadge} decorative surface={active ? 3 : 1} /> : undefined} />
      <div className="flex min-w-0 flex-1 flex-col justify-center gap-0.5">
        <div className="flex min-w-0 items-baseline gap-1.5">
          <TerminalCoinLink
            href={row.href}
            preview={preview}
            aria-current={active ? 'page' : undefined}
            title={row.name}
            className="min-w-0 [@media(max-width:834px)]:min-w-touch-target-min truncate text-sm font-semibold text-text after:absolute after:inset-0 after:content-[''] focus-visible:outline-2 focus-visible:outline-focus"
          >
            {row.name}
            <span className="sr-only">{`, ${row.name}, market cap ${row.mcap === null ? 'not available yet' : formatCompactUsd(row.mcapRaw, { raw: true, compact: true })}`}</span>
          </TerminalCoinLink>
          <span aria-hidden="true" className="min-w-0 truncate text-xs text-text-muted" title={row.symbol}>{row.symbol}</span>
        </div>
        <div className="flex min-w-0 items-center gap-1.5 text-2xs text-text-faint">
          {row.createdAtMs === null
            ? <span>{'—'}</span>
            : <time dateTime={new Date(row.createdAtMs).toISOString()} className="tabular-nums text-text-muted"><span className="sr-only">Age </span>{relativeAge(row.createdAtMs, now)}</time>}
          <span className="inline-flex items-center gap-0.5 tabular-nums" title="Holders">
            <Users aria-hidden="true" className="size-3" />
            <span className="sr-only">Holders </span>{formatCount(row.holders)}
          </span>
          {row.socials.map(social => {
            const Icon = socialIcon[social.kind];
            return (
              <a
                key={social.kind}
                href={social.url}
                target="_blank"
                rel="noopener noreferrer nofollow"
                className="relative z-10 inline-flex size-4 items-center justify-center rounded-xs text-text-muted hover:text-text focus-visible:outline-2 focus-visible:outline-focus"
              >
                <Icon aria-hidden="true" className="size-3" />
                <span className="sr-only">{`${socialLabel[social.kind]} of ${row.symbol}, opens in a new tab`}</span>
              </a>
            );
          })}
        </div>
      </div>
      <div className="flex shrink-0 flex-col items-end justify-center gap-0.5">
        <span data-numeric className={cn('text-sm font-bold tabular-nums', row.mcap === null ? 'text-text-faint' : 'text-text')}>{formatCompactUsd(row.mcapRaw, { raw: true, compact: true })}</span>
        {change.reason === null
          ? <PercentPill value={change.value} decimals={2} />
          : (
            <Tooltip content={change.reason} align="end" className="relative z-10">
              <span data-numeric className="text-xs text-text-faint" aria-label={`Change not available yet: ${change.reason}`}>-</span>
            </Tooltip>
          )}
      </div>
    </li>
  );
}
