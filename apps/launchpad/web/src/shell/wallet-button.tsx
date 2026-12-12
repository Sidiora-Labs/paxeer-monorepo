'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import type { Address } from 'viem';
import { usePathname } from 'next/navigation';
import { ArrowDownToLine, Plus, Star, TriangleAlert } from 'lucide-react';
import { useAccount, useDisconnect } from 'wagmi';
import { PAXEER_CONNECTOR_ID } from '@/core/wallet-sdk/embedded_sdk/embedded';
import { Avatar, Button, Skeleton } from '@/ui/primitives';
import { cn } from '@/lib/utils';
import { formatUsdl, shortAddress } from '@/utils/format';
import { useProfile } from '@/core/market/use-profile';
import { signOutAccount } from '@/widgets/profile/account-transport';
import { useAccountSession } from '@/widgets/profile/use-account-session';
import { USDL_ADDRESS } from '@/core/network/contracts';
import { getPaxeerRpcUrl } from '@/core/rpc';
import { homeBalanceReader } from '@/widgets/trade/home-chain';
import { useAuthModal } from './auth-modal-store';
import SignInModal from './sign-in-modal';
import WalletModal from './wallet-modal';
import { closeAccountMenu, openAccountMenu, useAccountMenu } from './account-menu-store';
import { WalletMark } from './sign-in-wallet-row';

import { onReceipt } from '@/core/market/live-fill';

function useHeaderUsdlBalance(account: Address | null, epoch: number | undefined) {
  const key = account ? `${account.toLowerCase()}|${epoch}` : null;
  const [state, setState] = useState<{
    key: string;
    balance: bigint | null;
    failed: boolean;
  } | null>(null);

  useEffect(() => {
    if (!account || !key) {
      setState(null);
      return;
    }
    const reader = homeBalanceReader({
      registryNumber: 0,
      chainId: 125,
      rpcUrl: getPaxeerRpcUrl(),
      walletNetwork: null,
    });
    let live = true;
    let pending = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let controller: AbortController | undefined;
    const visible = () => document.visibilityState !== 'hidden';
    const poll = async () => {
      if (!live || pending || !visible()) return;
      clearTimeout(timer);
      pending = true;
      controller = new AbortController();
      try {
        const balance = await reader.readBalance(USDL_ADDRESS, account, undefined, controller.signal);
        if (live && !controller.signal.aborted) setState({ key, balance, failed: false });
      } catch {
        if (live && !controller.signal.aborted) setState({ key, balance: null, failed: true });
      } finally {
        pending = false;
        controller = undefined;
        if (live && visible()) timer = setTimeout(() => void poll(), 1000);
      }
    };
    const release = onReceipt(({ row, price }) => {
      if (row.sender.toLowerCase() !== account.toLowerCase() || price.quoteAsset.address?.toLowerCase() !== USDL_ADDRESS.toLowerCase()) return;
      controller?.abort();
      setState(previous => {
        if (previous?.key !== key || previous.balance === null) return previous;
        const balance = previous.balance + (row.side === 'buy' ? -1n : 1n) * BigInt(row.usdlAmountRaw);
        return { ...previous, balance: balance < 0n ? null : balance };
      });
    });
    const onVisibility = () => {
      if (visible()) void poll();
      else clearTimeout(timer);
    };
    window.addEventListener('incipio:fees-claimed', onVisibility);
    document.addEventListener('visibilitychange', onVisibility);
    void poll();
    return () => {
      live = false;
      release();
      clearTimeout(timer);
      controller?.abort();
      window.removeEventListener('incipio:fees-claimed', onVisibility);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [account, key]);

  return key !== null && state?.key === key ? state : null;
}

/** Round icon button in the bar: 36 px on a phone, 40 px from md, one step lighter than the bar. */
const roundButton =
  'inline-flex size-9 shrink-0 items-center justify-center rounded-pill bg-surface-2 text-text transition-colors duration-fast hover:bg-surface-hover active:bg-surface-active md:size-10 [&_svg]:size-icon-lg';

function CreateLink({ className }: { className?: string }) {
  return (
    <Link
      prefetch={false}
      href="/create"
      aria-label="Create coin"
      title="Create coin"
      className={cn(roundButton, 'hidden md:inline-flex', className)}
    >
      <Plus aria-hidden="true" />
    </Link>
  );
}

/**
 * Header account cluster, at the bar's right.
 * Guest: a quiet round create (from md), then sign in, the accent main action. Sign in keeps
 * the accent and its dark text while the dialog it opened waits for a choice, at reduced
 * strength. The colour mode choice a guest used to reach from here lives at the rail's foot
 * and in the phone More sheet.
 * Signed in: the USDL balance as a label over its value, then round icon buttons (the search
 * slot below lg, deposit, and watchlist and create from md), then the avatar with the
 * connector badge. The balance and the avatar open the account menu under the avatar;
 * deposit opens the deposit panel.
 */
export default function WalletButton({ search }: { search?: ReactNode } = {}) {
  const { session } = useAccountSession();
  const { address, isConnected, chainId, connector } = useAccount();
  const { openModal, open: signInWaiting } = useAuthModal();
  const pathname = usePathname();
  const menu = useAccountMenu();
  const avatarRef = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    closeAccountMenu();
  }, [address, chainId, pathname]);

  const wallet = session?.session.wallet ?? null;
  const profile = useProfile(wallet);
  const balance = useHeaderUsdlBalance(session && address ? address : null, session?.epoch);

  const { disconnectAsync } = useDisconnect();
  const embedded = connector?.id === PAXEER_CONNECTOR_ID;
  const logOut = async () => {
    await Promise.all([signOutAccount(), embedded && disconnectAsync({ connector })]);
  };

  if (!session || !wallet) {
    return (
      <div className="inline-flex max-w-full items-center gap-2">
        <CreateLink />
        {isConnected && chainId !== 125 ? (
          <Button
            variant="secondary"
            size="sm"
            className="py-0"
            icon={<TriangleAlert className="text-warning" />}
            onClick={() =>
              openModal('Your wallet is on another network. Switch to Paxeer to continue')
            }
          >
            Wrong network
          </Button>
        ) : null}
        <Button
          variant="primary"
          className="h-10 min-h-10 rounded-sm px-4 py-0 text-base disabled:bg-accent disabled:text-on-accent disabled:opacity-60 aria-disabled:bg-accent aria-disabled:text-on-accent data-waiting:opacity-60"
          data-waiting={signInWaiting ? '' : undefined}
          onClick={() => openModal()}
        >
          Sign in
        </Button>
        <SignInModal />
      </div>
    );
  }

  const balanceFigure = balance?.balance !== null && balance?.balance !== undefined
    ? formatUsdl(balance.balance, { compact: true, unit: false })
    : null;
  const balanceText = balanceFigure !== null ? `${balanceFigure} USDL` : null;
  const balanceTitle = balanceText !== null
    ? `USDL balance ${balanceText}`
    : balance?.failed
      ? "Can't load your balance right now"
      : 'Loading USDL balance';
  const displayName = profile.data?.displayName ?? null;

  return (
    <div className="inline-flex max-w-full items-center gap-4">
      <button
        type="button"
        onClick={() => openAccountMenu('account')}
        title={balanceTitle}
        aria-label={`USDL balance ${balanceText ?? 'not available yet'}, open account menu`}
        data-balance-pair=""
        className="flex min-h-10 flex-col items-end justify-center rounded-sm px-1 py-0 text-right transition-colors duration-fast hover:bg-surface-hover active:bg-surface-active"
        data-numeric
      >
        <span data-balance-label="" className="text-xs font-medium text-text-muted">
          {embedded ? shortAddress(wallet) : 'Balance'}
        </span>
        <span
          data-balance-value=""
          className="flex items-baseline gap-1 text-num-md font-semibold tabular-nums text-text"
        >
          <span data-currency-mark="" aria-hidden="true" className="text-2xs font-semibold text-text-muted">
            USDL
          </span>
          {!balance ? (
            <Skeleton variant="text" width="var(--sl-chart-mini-width)" label="Loading balance" />
          ) : balanceFigure !== null ? (
            <span data-balance-figure="">{balanceFigure}</span>
          ) : (
            <span data-balance-figure="" className="text-text-faint">—</span>
          )}
        </span>
      </button>
      <div data-bar-buttons="" className="flex items-center gap-2">
        {search}
        <button
          type="button"
          aria-label="Deposit"
          title="Deposit"
          onClick={() => openAccountMenu('receive')}
          className={roundButton}
        >
          <ArrowDownToLine aria-hidden="true" />
        </button>
        <Link
          prefetch={false}
          href="/watchlist"
          aria-label="Watchlist"
          title="Watchlist"
          className={cn(roundButton, 'hidden md:inline-flex')}
        >
          <Star aria-hidden="true" />
        </Link>
        <CreateLink />
        <button
          ref={avatarRef}
          type="button"
          onClick={() => (menu === 'account' ? closeAccountMenu() : openAccountMenu('account'))}
          aria-label={`Account ${displayName ?? shortAddress(wallet)}; open account menu`}
          aria-haspopup="menu"
          aria-expanded={menu === 'account'}
          data-account-avatar=""
          className="inline-flex size-avatar-lg shrink-0 items-center justify-center rounded-pill transition-opacity duration-fast hover:opacity-90"
        >
          <Avatar
            src={profile.data?.avatarUrl ?? null}
            name={displayName ?? shortAddress(wallet)}
            size="lg"
            decorative
            badge={
              <WalletMark
                icon={connector?.icon}
                name={connector?.name ?? 'Wallet'}
                size="sm"
                className="size-4 rounded-pill bg-surface-1"
              />
            }
          />
        </button>
      </div>
      <WalletModal
        open={menu !== null}
        tab={menu ?? 'account'}
        onTabChange={openAccountMenu}
        onClose={closeAccountMenu}
        address={wallet}
        displayName={displayName}
        avatarUrl={profile.data?.avatarUrl ?? null}
        connectorName={connector?.name ?? null}
        connectorIcon={connector?.icon}
        onLogOut={logOut}
        anchorRef={avatarRef}
      />
      <SignInModal />
    </div>
  );
}
