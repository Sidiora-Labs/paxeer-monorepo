'use client';

/**
 * Link chips — website / X / Telegram. X and Telegram values may be raw handles
 * or full URLs; only valid HTTPS destinations are shown.
 */

import type { ReactNode } from 'react';
import { FOCUS } from '@/components/ui/kit-styles';
import { parseHttpsUrl } from '@/domains/shared';
import { useTokenDetailWords } from './words';
import { SvgIcon } from '@/components/ui/SvgIcon';

export interface SocialLinksProps {
  website?: string | null;
  twitter?: string | null;
  telegram?: string | null;
}

function socialUrl(value: string, prefix: string): string {
  const trimmed = value.trim();
  return /^@?[a-z0-9_]+$/i.test(trimmed) ? `${prefix}${trimmed.replace(/^@/, '')}` : trimmed;
}

function LinkChip({ label, href, leading }: { label: string; href: string; leading: ReactNode }) {
  const destination = parseHttpsUrl(href, { maxLength: 2048 });
  if (!destination.ok) return null;
  return (
    <a
      href={destination.value.toString()}
      target="_blank"
      rel="noopener noreferrer"
      className={`inline-flex min-h-hit min-w-0 max-w-full items-center gap-2 rounded-full bg-pax-control px-3 text-subhead text-pax-primary ${FOCUS}`}
    >
      {leading}
      <span className="min-w-0 break-words [overflow-wrap:anywhere]">{label}</span>
    </a>
  );
}

export function SocialLinks({ website, twitter, telegram }: SocialLinksProps) {
  const words = useTokenDetailWords();
  if (!website && !twitter && !telegram) return null;
  return (
    <div className="flex flex-wrap items-center gap-2 px-4 desktop:px-0">
      {website && (
        <LinkChip
          label={words.website}
          href={website}
          leading={<SvgIcon name="globe" className="size-icon-sm" />}
        />
      )}
      {twitter && (
        <LinkChip
          label={words.twitter}
          href={socialUrl(twitter, 'https://x.com/')}
          leading={<span aria-hidden="true">X</span>}
        />
      )}
      {telegram && (
        <LinkChip
          label={words.telegram}
          href={socialUrl(telegram, 'https://t.me/')}
          leading={<span aria-hidden="true">TG</span>}
        />
      )}
    </div>
  );
}
