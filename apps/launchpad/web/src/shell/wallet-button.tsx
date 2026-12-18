'use client';

import { useContext, useEffect, useRef, useMemo, type ReactNode } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import type { Address } from 'viem';
import { usePathname } from 'next/navigation';
import { ArrowDownToLine, Check, Plus, Star, TriangleAlert } from 'lucide-react';
import { useAccount, useDisconnect } from 'wagmi';
import { PAXEER_CONNECTOR_ID } from '@/core/wallet-sdk/embedded_sdk/embedded';
import { Avatar, Button, Skeleton } from '@/ui/primitives';
import { cn } from '@/lib/utils';
import { formatUsdl, shortAddress } from '@/utils/format';
import { skipToken, useQuery } from '@tanstack/react-query';
import { queryKeys } from '@/core/query-keys';
import { useOwnedAssetUrl, type ProfileIdentity } from '@/widgets/profile/use-profile-data';
import { useProfile } from '@/core/market/use-profile';
import { signOutAccount } from '@/widgets/profile/account-transport';
import { RecoveryAddress } from '@/core/wallet-sdk/account-restore';
import { useAccountSession } from '@/widgets/profile/use-account-session';
import { USDL_ADDRESS } from '@/core/network/contracts';
import { getPaxeerRpcUrl } from '@/core/rpc';
import { homeBalanceReader } from '@/widgets/trade/home-chain';
import { useAuthModal } from './auth-modal-store';
import SignInModal from './sign-in-modal';
import { closeAccountMenu, openAccountMenu, useAccountMenu } from './account-menu-store';
import { WalletMark } from './sign-in-wallet-row';
import { useLiveBalances } from '@/widgets/trading/use-live-balances';
import { useBalanceVisibility } from '@/widgets/profile/balance-visibility';
import { useTradeExecutionDeployment } from '@/widgets/trading/transaction-controls/deployment-context';

const loadWalletMenu = () => import('./wallet-modal');
const WalletModal = dynamic(loadWalletMenu, { loading: () => null });

function useHeaderUsdlBalance(account: Address | null, epoch: number | undefined) {
  const settlement = useTradeExecutionDeployment()?.usdl ?? USDL_ADDRESS;
  const reader = useMemo(() => account ? homeBalanceReader({
    registryNumber: 0, chainId: 125, rpcUrl: getPaxeerRpcUrl(), walletNetwork: null,
  }) : null, [account]);
  const { usdl, error } = useLiveBalances({
    reader, account, usdl: settlement, token: null, enabled: !!account, header: true, scope: String(epoch),
  });
  return usdl === null && !error ? null : { balance: error ? null : usdl, failed: !!error };
}

/** Round icon button in the bar: 36 px on a phone, 40 px from md, one step lighter than the bar. */
const roundButton =
  'inline-flex size-9 shrink-0 items-center justify-center rounded-pill bg-surface-2 text-text-muted transition-colors duration-fast hover:bg-surface-hover active:bg-surface-active md:size-10 [&_svg]:size-icon-lg';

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
  const hint = useContext(RecoveryAddress);
  const { session, recovery } = useAccountSession();
  const { address, isConnected, chainId, connector } = useAccount();
  const { openModal, open: signInWaiting } = useAuthModal();
  const pathname = usePathname();
  const menu = useAccountMenu();
  const { hidden } = useBalanceVisibility();
  const avatarRef = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    closeAccountMenu();
  }, [address, chainId, pathname]);

  const wallet = session?.session.wallet ?? null;
  // The owner page already loads the same v3 presentation. Observe its
  // result without issuing a second request under the market query key.
  const ownPage = !!wallet && (pathname === '/profile' || pathname?.toLowerCase() === '/profile/' + wallet.toLowerCase());
  const profile = useProfile(ownPage ? null : wallet);
  const ownerProfile = useQuery<ProfileIdentity | null>({
    queryKey: queryKeys.userProfile(ownPage ? wallet : ''), queryFn: skipToken,
  });
  const avatarId = (ownPage ? ownerProfile.data : profile.data)?.avatarAssetId;
  const balance = useHeaderUsdlBalance(session && address && wallet?.toLowerCase() === address.toLowerCase() ? address : null, session?.epoch);

  const { disconnectAsync } = useDisconnect();
  const embedded = connector?.id === PAXEER_CONNECTOR_ID;
  const logOut = async () => {
    await Promise.all([signOutAccount(), embedded && disconnectAsync({ connector })]);
  };

  if (!session && recovery === 'pending') {
    if (hint && /^0x[0-9a-f]{40}$/i.test(hint) &&
        (!address || (chainId === 125 && address.toLowerCase() === hint.toLowerCase()))) {
      return (
        <span role="status">
          <span data-recovery-avatar="" className="relative block [[data-session-refused]_&]:hidden">
            <span className="sr-only">{shortAddress(hint)}</span>
            <Avatar src={null} name={shortAddress(hint)} size="lg" decorative />
            <span className="absolute bottom-0 right-0 hidden size-4 rounded-pill bg-accent text-on-accent [[data-session-verified]_&]:grid">
              <Check size={16} aria-hidden />
              <span className="sr-only">Session verified</span>
            </span>
          </span>
          <span className="hidden [[data-session-refused]_&]:inline">Sign in</span>
        </span>
      );
    }
    return <span role="status" aria-label="Restoring account" className="sl-skeleton block size-avatar-lg rounded-pill" />;
  }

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
          onPointerDown={() => { void import('@/core/wallet-sdk/auth').catch(() => {}); void loadWalletMenu().catch(() => {}); }}
          data-waiting={signInWaiting ? '' : undefined}
          onClick={() => openModal()}
        >
          Sign in
        </Button>
        {menu === 'receive' && address && chainId === 125 ? (
          <WalletModal open tab="receive" onTabChange={closeAccountMenu} onClose={closeAccountMenu}
            address={address} displayName={null} avatarUrl={null} connectorName={connector?.name ?? null}
            connectorIcon={connector?.icon} onLogOut={logOut} />
        ) : null}
        <SignInModal />
      </div>
    );
  }

  if (recovery === 'reconnect') {
    return (
      <>
        <Button variant="primary" size="sm" onClick={() => openModal('reconnect')}>Reconnect wallet</Button>
        <SignInModal />
      </>
    );
  }

  const balanceFigure = hidden ? '••••••' : balance?.balance !== null && balance?.balance !== undefined
    ? formatUsdl(balance.balance, { compact: true, unit: false })
    : null;
  const balanceText = hidden ? 'hidden' : balanceFigure !== null ? `${balanceFigure} USDL` : null;
  const balanceTitle = balanceText !== null
    ? `USDL balance ${balanceText}`
    : balance?.failed
      ? "Can't load your balance right now"
      : 'Loading USDL balance';
  const displayName = (ownPage ? ownerProfile.data : profile.data)?.displayName ?? null;

  const renderAccount = (avatarUrl: string | null) => (
    <div className="inline-flex max-w-full items-center gap-4 max-md:gap-2">
      <button
        type="button"
        onClick={() => openAccountMenu('account')}
        title={balanceTitle}
        aria-label={`USDL balance ${balanceText ?? 'not available yet'}, open account menu`}
        data-balance-pair=""
        className="flex min-h-10 flex-col items-end justify-center rounded-sm px-1 py-0 text-end whitespace-nowrap transition-colors duration-fast hover:bg-surface-hover active:bg-surface-active"
        data-numeric
      >
        <span data-balance-label="" className="text-xs font-medium text-text-muted">
          {embedded ? shortAddress(wallet) : 'Balance'}
        </span>
        <span
          data-balance-value=""
          dir="ltr"
          className="flex items-baseline gap-1 text-num-md font-semibold tabular-nums text-text"
        >
          <span data-currency-mark="" aria-hidden="true" className="text-xs font-medium text-text-muted">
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
            src={avatarUrl}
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
        usdlBalance={balance?.balance}
        displayName={displayName}
        avatarUrl={avatarUrl}
        connectorName={connector?.name ?? null}
        connectorIcon={connector?.icon}
        onLogOut={logOut}
        anchorRef={avatarRef}
      />
      <SignInModal />
    </div>
  );
  // Even a disabled private query looks like inherited state to the recovery barrier.
  return avatarId
    ? <AccountPicture wallet={wallet} assetId={avatarId}>{renderAccount}</AccountPicture>
    : renderAccount(null);
}

function AccountPicture({ wallet, assetId, children }: {
  wallet: string;
  assetId: string;
  children: (url: string | null) => ReactNode;
}) {
  const { url } = useOwnedAssetUrl(wallet, assetId);
  return children(url);
}
