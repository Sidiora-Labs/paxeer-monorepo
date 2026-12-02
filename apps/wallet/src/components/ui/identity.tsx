'use client';

import { type ReactNode, useMemo, useState } from 'react';
import { type TokenIconInput, tokenIconCandidates, tokenMonogram } from '@/lib/token-icons/icons';
import { Eye } from 'lucide-react';
import { cn } from '@/lib/cn';
import { TYPE, signed } from './kit-styles';

/* ------------------------------------------------------------------ avatar (6.33) */

const AVATAR_SIZE = {
  20: 'size-5',
  28: 'size-icon-28',
  32: 'size-8',
  40: 'size-10',
  64: 'size-16',
} as const;
const AVATAR_TYPE = {
  20: 'text-caption2 font-semibold',
  28: 'text-caption font-semibold',
  32: 'text-footnote font-semibold',
  40: 'text-body font-semibold',
  64: 'text-title font-bold',
} as const;

export function Avatar({
  size = 40,
  name,
  initials,
  art,
  watchOnly = false,
  className,
}: {
  size?: 20 | 28 | 32 | 40 | 64;
  /** Accessible name; omit when the name is printed next to the avatar. */
  name?: string;
  initials?: string;
  /** Our account artwork (slot `account-avatar-art`). */
  art?: ReactNode;
  watchOnly?: boolean;
  className?: string;
}) {
  const filled = initials && !art && !watchOnly;
  return (
    <span
      role={name ? 'img' : undefined}
      aria-label={name}
      aria-hidden={name ? undefined : true}
      className={cn(
        'inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full',
        AVATAR_SIZE[size],
        filled ? 'bg-pax-action-muted text-pax-action-text' : 'bg-pax-control text-pax-secondary',
        className
      )}
    >
      {watchOnly ? (
        <Eye aria-hidden="true" className="size-1/2" />
      ) : art ? (
        art
      ) : (
        <span className={AVATAR_TYPE[size]}>{initials}</span>
      )}
    </span>
  );
}

/* ------------------------------------------------------------------ token logo (6.34) */

export type TokenLogoSize = 16 | 20 | 24 | 28 | 32 | 40 | 48 | 64;
const LOGO_SIZE: Record<TokenLogoSize, string> = {
  16: 'size-icon-sm',
  20: 'size-glyph',
  24: 'size-icon-lg',
  28: 'size-icon-28',
  32: 'size-icon-32',
  40: 'size-icon-40',
  48: 'size-icon-48',
  64: 'size-16',
};
const LOGO_LETTERS: Record<TokenLogoSize, string> = {
  16: 'text-caption2 font-semibold',
  20: 'text-caption2 font-semibold',
  24: 'text-caption2 font-semibold',
  28: 'text-caption font-semibold',
  32: 'text-footnote font-semibold',
  40: 'text-subhead font-semibold',
  48: 'text-body font-semibold',
  64: 'text-price font-bold',
};

/**
 * Token icon (B-10, K-13): the bundled image, else the token's icon through the app's media route
 * (`tokenIconCandidates`), tried in order; when every source is missing or fails, a disc on the asset's colour
 * (the neutral token fallback when none is given) with its 2 letters (1 below 24) in white.
 */
export function TokenLogo({
  symbol,
  src,
  token,
  color,
  size = 40,
  badge,
  ring = 'card',
  className,
}: {
  symbol: string;
  /** One logo image; tried before the token's own sources. */
  src?: string;
  /** The token, for its bundled icon and the media route. */
  token?: TokenIconInput;
  /** The asset's own colour for the letter disc (data, not a design value). */
  color?: string;
  size?: TokenLogoSize;
  /** Network badge artwork; omitted on the default network. */
  badge?: ReactNode;
  /** Colour of the 2 ring around the badge: the parent surface (`base` is the earlier name of `page`). */
  ring?: 'card' | 'page' | 'base' | 'raised';
  className?: string;
}) {
  const candidates = useMemo(
    () =>
      [...(src ? [src] : []), ...(token ? tokenIconCandidates(token) : [])].filter(
        (value, index, all) => all.indexOf(value) === index
      ),
    [src, token]
  );
  const key = candidates.join('|');
  const [failed, setFailed] = useState<{ key: string; count: number }>({ key, count: 0 });
  const attempt = failed.key === key ? failed.count : 0;
  const current = candidates[attempt];
  const ringFill =
    ring === 'card'
      ? 'shadow-[0_0_0_2px_var(--color-surface-card)]'
      : ring === 'raised'
        ? 'shadow-[0_0_0_2px_var(--color-raised-sheet)]'
        : 'shadow-[0_0_0_2px_var(--color-surface-page)]';
  const letters = tokenMonogram(symbol).slice(0, size < 24 ? 1 : 2);
  return (
    <span
      aria-hidden="true"
      data-ui="token-logo"
      className={cn('relative inline-flex shrink-0', LOGO_SIZE[size], className)}
    >
      <span
        className={cn(
          'inline-flex size-full items-center justify-center overflow-hidden rounded-full',
          current ? 'bg-pax-control' : !color && 'bg-pax-token-fallback'
        )}
        style={!current && color ? { backgroundColor: color } : undefined}
      >
        {current ? (
          <img
            key={current}
            src={current}
            alt=""
            className="size-full object-cover"
            onError={() => setFailed({ key, count: attempt + 1 })}
          />
        ) : (
          <span
            data-ui="token-monogram"
            className={cn('leading-none text-pax-token-letter', LOGO_LETTERS[size])}
          >
            {letters}
          </span>
        )}
      </span>
      {badge && (
        <span
          className={cn(
            'absolute -bottom-0.5 -right-0.5 inline-flex items-center justify-center overflow-hidden bg-pax-control',
            size <= 40 ? 'size-icon-sm rounded-4' : 'size-glyph rounded-6',
            ringFill
          )}
        >
          {badge}
        </span>
      )}
    </span>
  );
}

/** Two 64 logos overlapping by 24 (offset 40), each with a 2 ring of the page. */
export function TokenLogoPair({
  from,
  to,
  size = 64,
  className,
}: {
  from: { symbol: string; src?: string; token?: TokenIconInput; color?: string };
  to: { symbol: string; src?: string; token?: TokenIconInput; color?: string };
  size?: 28 | 40 | 64;
  className?: string;
}) {
  const offset =
    size === 64 ? 'left-10 h-16 w-26' : size === 40 ? 'left-6 h-10 w-16' : 'left-4 h-7 w-11';
  return (
    <span
      aria-hidden="true"
      className={cn(
        'relative inline-flex shrink-0',
        offset.split(' ').slice(1).join(' '),
        className
      )}
    >
      <TokenLogo {...from} size={size} className="absolute left-0 top-0" />
      <TokenLogo
        {...to}
        size={size}
        className={cn(
          'absolute top-0 rounded-full shadow-[0_0_0_2px_var(--color-surface-page)]',
          offset.split(' ')[0]
        )}
      />
    </span>
  );
}

export { IconDisc } from './disc';

/* ------------------------------------------------------------------ change chip and text (6.36, 6.37) */

export type ChangeSign = 'up' | 'down' | 'zero';

export function ChangeChip({
  sign,
  children,
  variant = 'tinted',
  className,
}: {
  sign: ChangeSign;
  /** The figure without sign; the chip prints the sign with a true minus. null / undefined: unknown, "—" neutral. */
  children: string | null | undefined;
  variant?: 'tinted' | 'filled';
  className?: string;
}) {
  const tone: ChangeSign =
    children === null || children === undefined || children === '' ? 'zero' : sign;
  const tinted = {
    up: 'bg-pax-success-container text-pax-success',
    down: 'bg-pax-danger-container text-pax-danger',
    zero: 'bg-pax-control text-pax-secondary',
  }[tone];
  return (
    <span
      data-sign={tone}
      className={cn(
        'inline-flex items-center px-1 tabular-nums',
        cn('h-control-xs rounded-6', variant === 'tinted' ? TYPE.headline : TYPE.chipLabel, tinted),
        className
      )}
    >
      {signed(children, sign)}
    </span>
  );
}

export function ChangeText({
  sign,
  children,
  className,
}: {
  sign: ChangeSign;
  /** null / undefined: unknown, "—" neutral. */
  children: string | null | undefined;
  className?: string;
}) {
  const tone: ChangeSign =
    children === null || children === undefined || children === '' ? 'zero' : sign;
  return (
    <span
      data-sign={tone}
      className={cn(
        'tabular-nums',
        tone === 'up'
          ? 'text-pax-success'
          : tone === 'down'
            ? 'text-pax-danger'
            : 'text-pax-secondary',
        className
      )}
    >
      {signed(children, sign)}
    </span>
  );
}
