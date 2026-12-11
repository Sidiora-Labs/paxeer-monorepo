'use client';

import { type ReactNode } from 'react';
import { Wallet } from 'lucide-react';
import { useAccount } from 'wagmi';
import { Button, EmptyState, type EmptyStateProps } from '@/ui/primitives';
import { useAuthModal } from '@/shell/auth-modal-store';
import SignInModal from '@/shell/sign-in-modal';

interface WalletGateProps {
  children: ReactNode;
  message?: string;
  headingLevel?: EmptyStateProps['headingLevel'];
}

/**
 * The gate's one main action, as the top bar's sign-in: 40 px, accent fill and dark text, also while the
 * dialog it opened waits for a choice (then at reduced strength).
 */
const GATE_ACTION = 'h-10 min-h-10 rounded-sm px-4 py-0 text-base disabled:bg-accent disabled:text-on-accent disabled:opacity-60 aria-disabled:bg-accent aria-disabled:text-on-accent aria-disabled:opacity-60 data-waiting:opacity-60';

/** Blocks a page until a wallet is connected; the call to action opens the shared sign-in dialog. */
export default function WalletGate({
  children,
  message = 'Connect your wallet to continue',
  headingLevel,
}: WalletGateProps) {
  const { isConnected } = useAccount();
  const { openModal, open: waiting } = useAuthModal();

  if (!isConnected) {
    return (
      <div className="flex items-center justify-center px-4">
        <EmptyState
          className="px-8"
          icon={Wallet}
          title={message}
          headingLevel={headingLevel}
          body="No account or password needed"
          action={
            <Button
              variant="primary"
              className={GATE_ACTION}
              data-waiting={waiting ? '' : undefined}
              onClick={() => openModal(message)}
            >
              Connect wallet
            </Button>
          }
        />
        <SignInModal />
      </div>
    );
  }

  return <>{children}</>;
}
