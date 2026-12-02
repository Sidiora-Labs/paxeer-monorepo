'use client';

/**
 * The account control at the end of the desktop header. Inside the shell it opens the accounts
 * popover (it is that popover's anchor); outside it, it leads to the wallet's accounts, or, for
 * a visitor without a wallet, it is a "Sign in" link to the wallet's first-run frame.
 */
import { useContext, useRef } from 'react';
import { ChevronDown } from 'lucide-react';
import { serializeRoute } from '@/domains/shell';
import { getAvatarPath } from '@/lib/avatar';
import { useWalletState } from '@/providers/WalletProvider';
import { ShellCoreContext } from '@/widgets/shell/context';
import { KitAvatar } from '@/widgets/shell/kit';
import { useDesktopAnchor } from '@/widgets/shell/desktop/anchors';
import { useDesktopCopy } from '@/widgets/shell/desktop/copy';
import { FOCUS, HEADER_PILL, OPEN_EDGE } from '@/widgets/shell/desktop/styles';
import { addressInRows } from '@/widgets/accounts/accountFacts';
import { usePaletteAccount } from '@/widgets/accounts/paletteAccount';

interface AccountView {
  hasWallet: boolean;
  name: string;
  address: string;
}

function useAccount(): AccountView | null {
  try {
    const state = useWalletState();
    if (!state.ready) return null;
    return {
      hasWallet: state.hasWallet,
      name: state.activeAccount?.name ?? '',
      address: state.activeAccount?.address ?? '',
    };
  } catch {
    // Pages outside the wallet's provider: shown as signed out.
    return { hasWallet: false, name: '', address: '' };
  }
}

function Face({ account, fallback }: { account: AccountView; fallback: string }) {
  const name = account.name || fallback;
  return (
    <>
      <KitAvatar
        size={32}
        name={name}
        src={account.address ? getAvatarPath(account.address) : undefined}
      />
      <span className="hidden min-w-0 max-w-account-name flex-col text-left xl:flex">
        <span data-account-name="" title={name} className="truncate">
          {name}
        </span>
        <span className="whitespace-nowrap font-mono text-caption text-pax-secondary">
          {addressInRows(account.address)}
        </span>
      </span>
    </>
  );
}

function ShellAccountControl({ account }: { account: AccountView }) {
  const core = useContext(ShellCoreContext);
  const copy = useDesktopCopy();
  const ref = useRef<HTMLButtonElement>(null);
  useDesktopAnchor('accounts', ref);
  const top = core?.location.sheets.at(-1);
  const open = Boolean(top && top[top.length - 1]?.route.name === 'accounts');
  return (
    <button
      ref={ref}
      type="button"
      data-account-control=""
      aria-haspopup="dialog"
      aria-expanded={open}
      aria-label={`${copy.desktop.accounts}: ${account.name || copy.desktop.accounts}${account.address ? ` · ${addressInRows(account.address)}` : ''}`}
      onClick={() => (open ? core?.closeSheet() : core?.openSheet({ name: 'accounts' }))}
      className={`${HEADER_PILL} ps-2 ${open ? `bg-pax-control ${OPEN_EDGE}` : ''}`}
    >
      <Face account={account} fallback={copy.desktop.accounts} />
      <ChevronDown aria-hidden="true" className="size-icon-sm shrink-0 text-pax-secondary" />
    </button>
  );
}

export function AccountControl(): JSX.Element | null {
  const core = useContext(ShellCoreContext);
  const copy = useDesktopCopy();
  const account = useAccount();
  usePaletteAccount(account?.address ?? '');
  if (!account) return null;
  if (core && account.hasWallet) return <ShellAccountControl account={account} />;
  if (!account.hasWallet) {
    return (
      <a
        href={serializeRoute({ name: 'portfolio' })}
        data-sign-in=""
        className={`inline-flex h-hit items-center whitespace-nowrap rounded-full bg-pax-fill px-5 text-callout font-semibold text-pax-on-fill active:bg-pax-fill-pressed ${FOCUS}`}
      >
        {copy.desktop.signIn}
      </a>
    );
  }
  return (
    <a
      href={serializeRoute({ name: 'accounts' })}
      data-account-control=""
      aria-label={`${copy.desktop.accounts}: ${account.name || copy.desktop.accounts}${account.address ? ` · ${addressInRows(account.address)}` : ''}`}
      className={`${HEADER_PILL} ps-2`}
    >
      <Face account={account} fallback={copy.desktop.accounts} />
    </a>
  );
}
