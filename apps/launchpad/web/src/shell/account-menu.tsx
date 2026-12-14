'use client';

import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import Link from 'next/link';
import { toast } from 'sonner';
import { ArrowDownToLine, ArrowUpFromLine, ChevronRight, Copy, LogOut, Palette, RefreshCw, Star } from 'lucide-react';
import type { V2ContractTypes } from '@kindle/sdk';
import { Avatar, ColorModeControl } from '@/ui/primitives';
import { useDismiss, useMounted, usePopoverPosition } from '@/ui/primitives/use-popover';
import { USDL_ADDRESS } from '@/core/network/contracts';
import { usePrivateAccountQuery } from '@/widgets/profile/use-private-account-query';
import { cn } from '@/lib/utils';
import { formatUsdl, shortAddress } from '@/utils/format';
import { WalletMark } from './sign-in-wallet-row';
import type { AccountMenuTab } from './wallet-modal';

type RewardsResponse = V2ContractTypes['RewardsResponse'];

/** The menu never loads rewards itself: it reads what the rail's rewards read left in the cache. */
function noRewardsRequest(): Promise<RewardsResponse> {
  return Promise.reject(new Error('The account menu does not request rewards'));
}

export interface AccountRewardsSummary {
  /** Sum of claimable USDL entitlements on the first page, or null when none is in USDL. */
  usdl: bigint | null;
  /** True when any entitlement on the first page has a nonzero claimable amount. */
  claimable: boolean;
}

/** Claimable rewards from the cached first page of IF_REWARDS; null when no read is at hand. */
export function useCachedRewardsSummary(): AccountRewardsSummary | null {
  const rewards = usePrivateAccountQuery('rewards', noRewardsRequest, [''], undefined, false);
  const items = rewards.data?.data.items;
  if (!items) return null;
  let usdl: bigint | null = null;
  let claimable = false;
  for (const row of items) {
    if (!/^[1-9][0-9]*$/.test(row.claimableRaw)) continue;
    claimable = true;
    if (row.assetAddress.toLowerCase() === USDL_ADDRESS.toLowerCase()) usdl = (usdl ?? 0n) + BigInt(row.claimableRaw);
  }
  return { usdl, claimable };
}

/** Menu entries, plus the chosen colour mode so the arrow keys reach that control (left and right change it). */
const ITEM_SELECTOR = '[role="menuitem"],[role="radiogroup"] [role="radio"][tabindex="0"]';

const rowClass =
  'flex min-h-control-height-lg md:min-h-10 w-full items-center gap-3 rounded-sm px-2 text-start text-base font-semibold text-text transition-colors duration-fast hover:bg-surface-hover focus-visible:bg-surface-hover focus-visible:-outline-offset-2 active:bg-surface-active';

export interface AccountMenuProps {
  open: boolean;
  anchorRef: RefObject<HTMLButtonElement | null>;
  onClose: () => void;
  onOpenPanel: (tab: Exclude<AccountMenuTab, 'account'>) => void;
  address: string;
  displayName: string | null;
  avatarUrl: string | null;
  connectorName: string | null;
  connectorIcon: string | null | undefined;
  onLogOut: () => Promise<void>;
}

/**
 * Signed-in account menu: a popover anchored under the header avatar. Profile header row, the
 * rewards card, account rows, Log out, then the help and legal links.
 */
export default function AccountMenu({ open, anchorRef, onClose, onOpenPanel, address, displayName, avatarUrl, connectorName, connectorIcon, onLogOut }: AccountMenuProps) {
  const layerRef = useRef<HTMLDivElement | null>(null);
  const mounted = useMounted();
  const menuId = useId();
  const position = usePopoverPosition(anchorRef, layerRef, open, 'end', undefined, 'manual', 'fixed');
  const rewards = useCachedRewardsSummary();
  const [copyFailed, setCopyFailed] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useDismiss(open, onClose, [anchorRef, layerRef]);
  useEffect(() => { if (!open) setError(null); setCopyFailed(false); }, [open, address]);

  const items = useCallback(() => Array.from(layerRef.current?.querySelectorAll<HTMLElement>(ITEM_SELECTOR) ?? []), []);
  const ready = open && position !== null;
  useEffect(() => {
    if (!ready) return;
    const frame = requestAnimationFrame(() => items()[0]?.focus({ preventScroll: true }));
    return () => cancelAnimationFrame(frame);
  }, [ready, items]);

  const closeAndRestore = () => {
    onClose();
    anchorRef.current?.focus();
  };

  const openPanel = (tab: Exclude<AccountMenuTab, 'account'>) => {
    anchorRef.current?.focus();
    onOpenPanel(tab);
  };

  const copyAddress = async () => {
    try {
      await navigator.clipboard.writeText(address);
    } catch {
      setCopyFailed(true);
      return;
    }
    toast.success('Address copied');
    closeAndRestore();
  };

  const logOut = async () => {
    if (loggingOut) return;
    setLoggingOut(true); setError(null);
    try { await onLogOut(); closeAndRestore(); }
    catch (failure) { console.error('[account] log out failed:', failure); setError("Couldn't log out. Try again"); }
    finally { setLoggingOut(false); }
  };

  const onKey = (event: KeyboardEvent<HTMLDivElement>) => {
    const list = items().filter(item => item.getAttribute('aria-disabled') !== 'true');
    if (list.length === 0) return;
    const at = list.indexOf(document.activeElement as HTMLElement);
    const move = (index: number) => {
      event.preventDefault();
      event.stopPropagation();
      list[(index + list.length) % list.length]?.focus();
    };
    if (event.key === 'ArrowDown') move(at + 1);
    else if (event.key === 'ArrowUp') move(at < 0 ? list.length - 1 : at - 1);
    else if (event.key === 'Home') move(0);
    else if (event.key === 'End') move(list.length - 1);
    else if (event.key === 'Tab') { event.preventDefault(); closeAndRestore(); }
  };

  if (!mounted || !open) return null;

  const short = shortAddress(address, 6, 4);
  const name = displayName ?? short;
  const claimable = rewards?.claimable ?? false;
  const rewardsLine = rewards === null
    ? null
    : rewards.usdl !== null
      ? `${formatUsdl(rewards.usdl, { compact: true })} to claim`
      : claimable ? 'Ready to claim' : 'Nothing to claim';

  const row = (key: string, icon: ReactNode, label: ReactNode, action: { href: string } | { onSelect: () => void }, tone?: 'danger', extra?: { busy?: boolean }) => {
    const body = (
      <>
        <span aria-hidden="true" className={cn('inline-flex shrink-0 [&>svg]:size-icon-lg', tone === 'danger' ? 'text-danger' : 'text-text-muted')}>{icon}</span>
        <span className="min-w-0 flex-1 break-words">{label}</span>
      </>
    );
    const className = cn(rowClass, tone === 'danger' && 'text-danger');
    return 'href' in action ? (
      <Link key={key} prefetch={false} href={action.href} role="menuitem" tabIndex={-1} data-account-entry={key} className={className} onClick={closeAndRestore}>{body}</Link>
    ) : (
      <button key={key} type="button" role="menuitem" tabIndex={-1} data-account-entry={key} aria-busy={extra?.busy || undefined} aria-disabled={extra?.busy || undefined} className={className} onClick={action.onSelect}>{body}</button>
    );
  };

  return createPortal(
    <div
      ref={layerRef}
      id={menuId}
      role="menu"
      aria-label="Account menu"
      data-account-menu=""
      onKeyDownCapture={onKey}
      style={position ? { top: position.top, left: position.left } : { visibility: 'hidden' }}
      className="sl-popover fixed z-[var(--sl-z-dropdown)] flex w-[var(--sl-callout-column-width)] max-w-[calc(100dvw-var(--sl-space-6))] max-h-[var(--sl-dialog-max-height)] flex-col gap-2 overflow-y-auto rounded-md sl-floating border border-surface-3 p-3"
    >
      <Link
        prefetch={false}
        href={`/profile/${address}`}
        role="menuitem"
        tabIndex={-1}
        data-account-entry="profile"
        aria-label={`Profile, ${name}${displayName ? `, ${short}` : ''}`}
        onClick={closeAndRestore}
        className="flex h-14 shrink-0 items-center gap-3 rounded-sm px-2 transition-colors duration-fast hover:bg-surface-hover focus-visible:bg-surface-hover focus-visible:-outline-offset-2 active:bg-surface-active"
      >
        <Avatar
          src={avatarUrl}
          name={name}
          size="lg"
          decorative
          className="size-control-height-md"
          badge={connectorIcon || connectorName ? <WalletMark icon={connectorIcon} name={connectorName ?? 'Wallet'} size="sm" className="size-4 rounded-pill bg-surface-2" /> : undefined}
        />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-base font-semibold text-text">{name}</span>
          {displayName ? <span className="block truncate font-mono-sl text-sm text-text-muted">{short}</span> : null}
        </span>
        <ChevronRight aria-hidden="true" className="size-icon-lg shrink-0 text-text-muted rtl:rotate-180" />
      </Link>

      <div data-account-entry="rewards-card" className="flex min-h-14 items-center gap-3 rounded-sm bg-surface-3 px-3 py-2">
        <span className="min-w-0 flex-1">
          <span className="block text-base font-semibold text-text">Rewards</span>
          {rewardsLine ? <span data-numeric className={cn('block text-sm font-semibold tabular-nums whitespace-nowrap', claimable ? 'text-text' : 'text-text-muted')}>{rewardsLine}</span> : null}
        </span>
        <Link
          prefetch={false}
          href="/rewards"
          role="menuitem"
          tabIndex={-1}
          data-account-entry="rewards"
          data-subdued={claimable ? undefined : ''}
          aria-label={claimable ? 'Claim rewards' : 'Open rewards'}
          onClick={closeAndRestore}
          className={cn(
            'inline-flex min-h-control-height-sm shrink-0 items-center rounded-sm px-3 text-sm font-bold transition-colors duration-fast focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus',
            claimable ? 'bg-accent text-on-accent hover:bg-accent-hover active:bg-accent-active' : 'bg-surface-active text-text-muted hover:bg-surface-hover hover:text-text'
          )}
        >
          Claim
        </Link>
      </div>

      <div role="none" className="flex flex-col">
        {row('watchlist', <Star />, 'Watchlist', { href: '/watchlist' })}
        {row('receive', <ArrowDownToLine />, 'Deposit', { onSelect: () => openPanel('receive') })}
        {row('send', <ArrowUpFromLine />, 'Send', { onSelect: () => openPanel('send') })}
        {row('reconnect', <RefreshCw />, 'Reconnect wallet', { onSelect: () => openPanel('reconnect') })}
        {row('copy', <Copy />, 'Copy address', { onSelect: () => { void copyAddress(); } })}
        {copyFailed && (
          <p role="alert" className="px-2 py-1 text-sm text-text-muted">
            Couldn&apos;t copy. Select the address to copy it manually.
            <code className="mt-1 block select-all break-all text-text">{address}</code>
          </p>
        )}
        <div role="none" data-account-entry="color-mode" className="flex min-h-control-height-lg md:min-h-10 items-center gap-3 px-2">
          <span aria-hidden="true" className="inline-flex shrink-0 text-text-muted [&>svg]:size-icon-lg"><Palette /></span>
          <span aria-hidden="true" className="flex-1 whitespace-nowrap text-base font-semibold text-text">Theme</span>
          <ColorModeControl className="shrink-0 [&_[role=radio]]:px-2 [&_[role=radio]]:focus-visible:-outline-offset-2" />
        </div>
        {row('log-out', <LogOut />, 'Log out', { onSelect: () => { void logOut(); } }, 'danger', { busy: loggingOut })}
        {error ? <p role="alert" className="px-2 pt-1 text-sm text-danger">{error}</p> : null}
      </div>

      <div role="separator" className="sl-hairline -mx-3" />
      <div role="none" data-account-entry="footer" className="flex min-h-control-height-lg items-center gap-1">
        <Link prefetch={false} href="/docs" role="menuitem" tabIndex={-1} data-account-entry="help" onClick={closeAndRestore} className="inline-flex min-h-control-height-sm items-center rounded-xs px-2 text-xs text-text-muted transition-colors duration-fast hover:bg-surface-hover hover:text-text focus-visible:bg-surface-hover focus-visible:-outline-offset-2">Help</Link>
        <Link prefetch={false} href="/docs/terms" role="menuitem" tabIndex={-1} data-account-entry="legal" onClick={closeAndRestore} className="inline-flex min-h-control-height-sm items-center rounded-xs px-2 text-xs text-text-muted transition-colors duration-fast hover:bg-surface-hover hover:text-text focus-visible:bg-surface-hover focus-visible:-outline-offset-2">Legal</Link>
      </div>
    </div>,
    anchorRef.current?.closest('dialog[open]') ?? document.body
  );
}
