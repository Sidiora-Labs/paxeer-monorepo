'use client';

import Link from 'next/link';
import { ChevronRight } from 'lucide-react';
import { FOCUS_INSET, TYPE } from '@/components/ui/kit-styles';
import { AccountSignedOut } from '@/app/account/AccountSignedOut';
import { AccountView } from '@/account/AccountView';
import { AssetList } from '@/account/AssetList';
import { useWallet } from '@/wallet/WalletProvider';
import { useAccountWords } from './accountPageTitle';

const LINKS = [
  { href: '/account/history', label: 'accountHistory' },
  { href: '/account/plan', label: 'accountMove' },
] as const;

export default function AccountPage() {
  const wallet = useWallet();
  const words = useAccountWords();
  if (wallet.status !== 'ready' || !wallet.address) {
    return <AccountSignedOut title={words.signInUnified} />;
  }
  return (
    <>
      <AccountView account={wallet.address} />
      <AssetList account={wallet.address} />
      {/* Kit gap 6.15: a navigation row's href is a plain anchor (no base path), so the rows are Next links. */}
      <nav aria-label={words.accountTitle} className="flex flex-col gap-px overflow-hidden rounded-inset bg-pax-surface">
        {LINKS.map((link) => (
          <Link
            key={link.href}
            href={link.href}
            data-ui="list-row"
            className={`flex min-h-14 w-full items-center gap-3 bg-pax-card px-4 text-left text-pax-light active:bg-pax-control ${FOCUS_INSET} ${TYPE.body}`}
          >
            <span className="min-w-0 flex-1 truncate">{words[link.label]}</span>
            <ChevronRight aria-hidden="true" className="size-chevron shrink-0 text-pax-mid" />
          </Link>
        ))}
      </nav>
    </>
  );
}
