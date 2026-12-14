'use client';
import { launchpadGeometry } from '@/app/presentation-tokens';

import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { AgeChip, Avatar, StageBadge, type Stage } from '@/ui/primitives';

export interface CoinIdentityProps {
  image: string | null;
  name: string;
  symbol: string;
  createdAt?: number | null;
  stage?: Stage | null;
  children?: ReactNode;
  /** Sizes the avatar beyond its md step (the explore table uses a 36 px avatar). */
  avatarClassName?: string;
  /** Extra classes for the block of the name and ticker lines (the explore table spaces them apart on a phone). */
  linesClassName?: string;
  /** Leaves the ticker line out of the accessibility tree, for a link whose name already says which coin it is. */
  tickerHidden?: boolean;
}

export function CoinIdentity({ image, name, symbol, createdAt, stage, children, avatarClassName, linesClassName, tickerHidden }: CoinIdentityProps) {
  return (
    <div className="flex min-w-0 flex-1 items-center gap-3">
      <Avatar src={image} name={name} size="md" shape="square" decorative className={avatarClassName}
        badge={stage ? <StageBadge stage={stage} size={launchpadGeometry.smallBadge} decorative surface={1} /> : undefined} />
      <div className={cn('min-w-0 flex-1', linesClassName)}>
        {children ?? <span className="block truncate text-base font-semibold text-text" title={name}>{name}</span>}
        <span aria-hidden={tickerHidden || undefined} className="flex min-w-0 items-center gap-2 text-sm text-text-muted">
          <span data-ticker="" className="truncate" title={symbol}>${symbol}</span>
          {createdAt !== undefined ? <AgeChip iso={createdAt} className="shrink-0" /> : null}
        </span>
      </div>
    </div>
  );
}
