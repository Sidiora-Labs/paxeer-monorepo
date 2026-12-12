'use client';

import { useContext } from 'react';
import Link from 'next/link';
import { Plus, TriangleAlert } from 'lucide-react';
import { useAccount } from 'wagmi';
import { Button, Sheet } from '@/ui/primitives';
import { cn } from '@/lib/utils';
import { AccountRecovery } from '@/core/wallet-sdk/account-restore';
import { useAuthModal } from './auth-modal-store';
import { SIGN_IN_FRAME_CLASS, SignInHeader } from './sign-in-layout';

/** Round icon button in the bar: 36 px on a phone, 40 px from md, one step lighter than the bar. */
export const roundButton =
  'inline-flex size-9 shrink-0 items-center justify-center rounded-pill bg-surface-2 text-text transition-colors duration-fast hover:bg-surface-hover active:bg-surface-active md:size-10 [&_svg]:size-icon-lg';

export function CreateLink({ className }: { className?: string }) {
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

export function GuestActions({ pending = false }: { pending?: boolean }) {
  const recovery = useContext(AccountRecovery);
  const { isConnected, isReconnecting, address, chainId } = useAccount();
  const { openModal, open: signInWaiting, close } = useAuthModal();
  if (recovery === 'pending' || (isReconnecting && address)) {
    return <span role="status" aria-label="Restoring account" className="sl-skeleton block size-avatar-lg rounded-pill" />;
  }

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
      {pending && signInWaiting && (
        <Sheet open onClose={close} size="sm" title="Sign in" hideTitle
          closeLabel="Close sign-in" className={SIGN_IN_FRAME_CLASS}>
          <SignInHeader title="Sign in" subtitle="Connect a wallet to sign in" />
          <div className="sl-skeleton h-12" role="status" aria-label="Loading wallets" />
        </Sheet>
      )}
    </div>
  );
}
