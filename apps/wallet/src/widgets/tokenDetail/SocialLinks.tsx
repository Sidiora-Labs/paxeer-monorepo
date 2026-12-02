'use client';

/**
 * Link chips — website / X / Telegram. X and Telegram values may be raw handles
 * or full URLs; an address that fails validation leaves its chip disabled.
 */

import type { ReactNode } from 'react';
import { Chip } from '@/components/ui/controls';
import { SvgIcon } from '@/components/ui/SvgIcon';
import { openExternalUrl, validatedExternalUrl } from '@/lib/security/navigation';

export interface SocialLinksProps {
  website?: string | null;
  twitter?: string | null;
  telegram?: string | null;
}

const ensureUrl = (value: string, prefix: string): string =>
  value.startsWith('http') ? value : `${prefix}${value}`;

function LinkChip({ label, href, leading }: { label: string; href: string; leading: ReactNode }) {
  const destination = validatedExternalUrl(href);
  return (
    <Chip
      leading={leading}
      aria-disabled={destination ? undefined : true}
      onClick={() => {
        if (destination) openExternalUrl(destination.toString());
      }}
    >
      {label}
    </Chip>
  );
}

export function SocialLinks({ website, twitter, telegram }: SocialLinksProps) {
  if (!website && !twitter && !telegram) return null;
  return (
    <div className="flex flex-wrap items-center gap-2 px-4 desktop:px-0">
      {website && <LinkChip label="Website" href={website} leading={<SvgIcon name="globe" className="size-icon-sm" />} />}
      {twitter && (
        <LinkChip label="X" href={ensureUrl(twitter, 'https://x.com/')} leading={<span aria-hidden="true">X</span>} />
      )}
      {telegram && (
        <LinkChip
          label="Telegram"
          href={ensureUrl(telegram, 'https://t.me/')}
          leading={<span aria-hidden="true">TG</span>}
        />
      )}
    </div>
  );
}
