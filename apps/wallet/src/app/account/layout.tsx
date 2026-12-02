'use client';

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { ArrowLeft } from 'lucide-react';
import { TYPE } from '@/components/ui/kit-styles';
import { DesktopFooter } from '@/components/nav/DesktopFooter';
import { DesktopHeader } from '@/components/nav/DesktopHeader';
import { ShellHeader } from '@/components/nav/ShellHeader';
import { useInterface } from '@/theme/interface';
import { accountPageBack, accountPageTitle, useAccountWords } from './accountPageTitle';
import { AccountProvider } from '@/account/AccountProvider';
import { resolveAccountConfig } from '@/account/config';
import { IdentitySession } from '@/wallet/identity';
import { resolveWalletConfig } from '@/wallet/config';
import { ApprovedWalletProvider } from '@/wallet/approval/ApprovalHost';

/** True once the window has scrolled past the large title (its row height). */
function useScrolledPastTitle(): boolean {
  const [past, setPast] = useState(false);
  useEffect(() => {
    const measure = () => {
      const title = document.querySelector<HTMLElement>('[data-account-large-title]');
      setPast(title ? title.getBoundingClientRect().bottom <= title.offsetHeight : window.scrollY > 0);
    };
    measure();
    window.addEventListener('scroll', measure, { passive: true });
    return () => window.removeEventListener('scroll', measure);
  }, []);
  return past;
}

export default function AccountLayout({ children }: { children: ReactNode }) {
  const wallet = useMemo(() => resolveWalletConfig(), []);
  const account = useMemo(() => resolveAccountConfig(), []);
  const identity = useMemo(
    () =>
      wallet.ok && typeof window !== 'undefined' ? IdentitySession.create(wallet.config) : null,
    [wallet]
  );
  const pathname = usePathname();
  const words = useAccountWords();
  const title = accountPageTitle(pathname, words);
  const back = accountPageBack(pathname, words);
  const walletConfig = wallet.ok ? wallet.config : null;
  const authorization = useMemo(
    () => (identity ? async () => (await identity.gatewayToken()) ?? null : undefined),
    [identity]
  );
  const desktop = useInterface() === 'desktop';
  const collapsed = useScrolledPastTitle();

  const content = account.ok ? (
    <AccountProvider config={account.config} authorization={authorization}>
      {children}
    </AccountProvider>
  ) : (
    <div role="alert" className="rounded-card bg-pax-card p-4">
      <p className={`text-pax-error ${TYPE.rowSub}`}>{account.error.message}</p>
    </div>
  );

  if (desktop) {
    return (
      <ApprovedWalletProvider config={walletConfig} identity={identity}>
        <div className="flex min-h-screen w-full flex-col bg-pax-bg text-pax-light" data-account-desktop="">
          <DesktopHeader />
          <main className="mx-auto flex w-full max-w-grid-max flex-1 flex-col gap-6 px-8 pb-12 pt-8">
            <Link
              href={back.href}
              data-account-back=""
              className={`inline-flex min-h-control-sm items-center gap-2 self-start text-pax-subtle hover:text-pax-light ${TYPE.rowSubStrong}`}
            >
              <ArrowLeft aria-hidden="true" className="size-icon-sm" />
              {back.label}
            </Link>
            <h1 data-account-large-title="" className="text-large-title font-bold text-pax-off-white">
              {title}
            </h1>
            <div className="flex flex-col gap-6">{content}</div>
          </main>
          <DesktopFooter />
        </div>
      </ApprovedWalletProvider>
    );
  }

  return (
    <ApprovedWalletProvider config={walletConfig} identity={identity}>
      <div className="pax-column min-h-screen w-full bg-pax-bg text-pax-light">
        {/* The bar title appears once the large title has scrolled under the bar. */}
        <ShellHeader variant="pushed" title={collapsed ? title : undefined} />
        <main className="flex flex-col gap-6 px-4 pb-[calc(env(safe-area-inset-bottom)+16px)] pt-[calc(env(safe-area-inset-top)+var(--size-header))]">
          <h1 data-account-large-title="" className="text-large-title font-bold text-pax-off-white">
            {title}
          </h1>
          {content}
        </main>
      </div>
    </ApprovedWalletProvider>
  );
}
