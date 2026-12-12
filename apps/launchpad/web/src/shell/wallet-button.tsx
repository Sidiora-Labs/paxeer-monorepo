'use client';

import { useEffect, useRef, useMemo, type ReactNode } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import type { Address } from 'viem';
import { usePathname } from 'next/navigation';
import { ArrowDownToLine, Star } from 'lucide-react';
import { useAccount, useDisconnect } from 'wagmi';
import { PAXEER_CONNECTOR_ID } from '@/core/wallet-sdk/embedded_sdk/embedded';
import { Avatar, Skeleton } from '@/ui/primitives';
import { cn } from '@/lib/utils';
import { formatUsdl, shortAddress } from '@/utils/format';
import { useProfile } from '@/core/market/use-profile';
import { signOutAccount } from '@/widgets/profile/account-transport';
import { useAccountSession } from '@/widgets/profile/use-account-session';
import { USDL_ADDRESS } from '@/core/network/contracts';
import { getPaxeerRpcUrl } from '@/core/rpc';
import { homeBalanceReader } from '@/widgets/trade/home-chain';
import { CreateLink, GuestActions, roundButton } from './guest-actions';
import { closeAccountMenu, openAccountMenu, useAccountMenu } from './account-menu-store';
import { WalletMark } from './sign-in-wallet-row';
import { useLiveBalances } from '@/widgets/trading/use-live-balances';

const WalletModal = dynamic(() => import('./wallet-modal'), { loading: () => null });

function useHeaderUsdlBalance(account: Address | null, epoch: number | undefined) {
  const reader = useMemo(() => account ? homeBalanceReader({
    registryNumber: 0, chainId: 125, rpcUrl: getPaxeerRpcUrl(), walletNetwork: null,
  }) : null, [account]);
  const { usdl, error } = useLiveBalances({
    reader, account, usdl: USDL_ADDRESS, token: null, enabled: !!account, header: true, scope: String(epoch),
  });
  return usdl === null && !error ? null : { balance: error ? null : usdl, failed: !!error };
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
  const { address, chainId, connector } = useAccount();
  const pathname = usePathname();
  const menu = useAccountMenu();
  const avatarRef = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    closeAccountMenu();
  }, [address, chainId, pathname]);

  const wallet = session?.session.wallet ?? null;
  const profile = useProfile(wallet);
  const balance = useHeaderUsdlBalance(session && address && wallet?.toLowerCase() === address.toLowerCase() ? address : null, session?.epoch);

  const { disconnectAsync } = useDisconnect();
  const embedded = connector?.id === PAXEER_CONNECTOR_ID;
  const logOut = async () => {
    await Promise.all([signOutAccount(), embedded && disconnectAsync({ connector })]);
  };

  if (!session || !wallet) return <GuestActions />;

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
    </div>
  );
}
