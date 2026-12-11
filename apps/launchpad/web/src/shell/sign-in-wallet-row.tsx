'use client';

import type { ReactNode } from 'react';
import { ChevronDown, ChevronUp, LoaderCircle, Wallet } from 'lucide-react';
import { cn } from '@/lib/utils';

export type WalletRowBadge = 'recent' | 'detected' | null;

export interface SignInWalletRowProps {
  name: string;
  icon: string | null | undefined;
  badge?: WalletRowBadge;
  detail?: ReactNode;
  busy?: boolean;
  disabled?: boolean;
  trailing?: ReactNode;
  onSelect?: () => void;
  className?: string;
  /** Test and layout hook on the row root. */
  slot?: string;
}

const badgeLabel: Record<Exclude<WalletRowBadge, null>, string> = { recent: 'Recent', detected: 'Detected' };
const badgeTone: Record<Exclude<WalletRowBadge, null>, string> = {
  recent: 'bg-info-soft text-info',
  detected: 'bg-accent-soft text-accent',
};

/** Small filled pill at the right of a wallet row. */
export function WalletBadge({ badge }: { badge: Exclude<WalletRowBadge, null> }) {
  return (
    <span
      data-slot="sign-in-wallet-badge"
      className={cn('inline-flex h-5 shrink-0 items-center whitespace-nowrap rounded-pill px-2 text-xs font-semibold', badgeTone[badge])}
    >
      {badgeLabel[badge]}
    </span>
  );
}

/**
 * Shared look of a sign-in row: 50 px, hairline edge, 12 px radius, no fill until hover.
 * The height comes from the padding around the 28 px mark, since phone widths give every
 * button a touch-target minimum that a utility min-height cannot raise.
 */
export const signInRowClass = 'flex min-h-12.5 w-full items-center gap-3 rounded-sm border border-surface-3 px-3 py-2.5 text-left transition-colors duration-fast';

export function WalletMark({
  icon,
  name,
  size = 'md',
  className,
}: {
  icon: string | null | undefined;
  name: string;
  size?: 'sm' | 'md';
  className?: string;
}) {
  const box = size === 'sm' ? 'size-5 rounded-xs' : 'size-7 rounded-sm';
  if (icon)
    return (
      <img
        src={icon}
        alt=""
        width={size === 'sm' ? 20 : 28}
        height={size === 'sm' ? 20 : 28}
        className={cn(box, 'shrink-0 object-contain', className)}
      />
    );
  return (
    <span
      aria-hidden="true"
      className={cn(
        box,
        'flex shrink-0 items-center justify-center bg-surface-2 text-text-muted',
        className
      )}
      title={name}
    >
      <Wallet className={size === 'sm' ? 'size-3' : 'size-icon-md'} />
    </span>
  );
}

/** Wallet row: a 28 px provider mark, the name and a badge pill at the right. */
export default function SignInWalletRow({
  name,
  icon,
  badge = null,
  detail,
  busy = false,
  disabled = false,
  trailing,
  onSelect,
  className,
  slot = 'sign-in-wallet-row',
}: SignInWalletRowProps) {
  const content = (
    <>
      <WalletMark icon={icon} name={name} />
      <span className="min-w-0 flex-1">
        <span data-slot="sign-in-wallet-name" className="block truncate text-base font-semibold text-text" title={name}>{name}</span>
        {detail ? (
          <span className="block break-words text-xs text-text-muted">{detail}</span>
        ) : null}
      </span>
      {badge ? <WalletBadge badge={badge} /> : null}
      {busy ? (
        <LoaderCircle aria-hidden="true" className="size-icon-md animate-spin text-text-muted" />
      ) : (
        trailing
      )}
    </>
  );
  const classes = cn(
    signInRowClass,
    onSelect && !disabled && 'hover:bg-surface-hover',
    disabled && 'text-text-disabled',
    className
  );
  if (!onSelect) return <div data-slot={slot} className={classes}>{content}</div>;
  return (
    <button
      type="button"
      data-slot={slot}
      onClick={onSelect}
      disabled={disabled || busy}
      aria-busy={busy || undefined}
      className={cn(classes, 'disabled:cursor-not-allowed')}
    >
      {content}
    </button>
  );
}

export function MoreWalletsRow({
  open,
  count,
  onToggle,
  controls,
}: {
  open: boolean;
  count: number;
  onToggle: () => void;
  controls: string;
}) {
  const Icon = open ? ChevronUp : ChevronDown;
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={open}
      aria-controls={controls}
      data-slot="sign-in-more-wallets"
      className={cn(signInRowClass, 'hover:bg-surface-hover')}
    >
      <span
        aria-hidden="true"
        className="flex size-7 shrink-0 items-center justify-center rounded-sm bg-surface-3 text-text-muted"
      >
        <Wallet className="size-icon-md" />
      </span>
      <span className="min-w-0 flex-1 text-base font-semibold text-text">
        {open ? 'Fewer wallets' : 'More wallets'}
      </span>
      <span className="text-xs text-text-faint" data-numeric>
        {count}
      </span>
      <Icon aria-hidden="true" className="size-icon-md text-text-muted" />
    </button>
  );
}
