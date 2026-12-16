'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useWalletState } from '@/providers/WalletProvider';
import { useWallet } from '@/wallet/WalletProvider';
import { showWalletShell } from '@/components/onboarding/shell-entry';
import { Onboarding } from '@/components/onboarding/Onboarding';
import { custodyChoiceRepository } from '@/platform/storage/repositories';
import { routeGuard, type ShellRoute } from '@/domains/shell';
import { LockGate, ProofHost } from '@/widgets/lock';
import { useSetupHold } from '@/widgets/walletSetup/hold';
import { ShellProvider } from './ShellProvider';
import { InterfaceGate } from './InterfaceGate';
import { ShellServices } from './ShellServices';
import { ShellSessionHosts } from './ShellSessionHosts';
import { NewWalletSwitch } from '@/widgets/portfolio/NewWalletSwitch';
import './routeRegistry';

function SignedInShell() {
  return (
    <>
      <ShellServices />
      <InterfaceGate />
      <ProofHost />
      <ShellSessionHosts />
      <NewWalletSwitch />
    </>
  );
}

export function ShellWidget() {
  const { activeAccount } = useWalletState();
  const { status, mode, busy, embeddedLock, hasLocalWallet, localState } = useWallet();
  const lastMode = useRef(mode);
  const hasDeviceWallet = hasLocalWallet || localState.hasWallet;
  const custodyChoice = custodyChoiceRepository.read();
  const returningToEmail =
    status === 'signed-out' &&
    !hasDeviceWallet &&
    (custodyChoice === 'embedded' || (custodyChoice === null && lastMode.current === 'embedded'));
  useEffect(() => {
    if (mode !== null) lastMode.current = mode;
    if (status !== 'signed-out' || busy) return;
    // Keep the sign-in choice after the provider finishes clearing its session records.
    if (returningToEmail && custodyChoiceRepository.read() === null) {
      custodyChoiceRepository.write('embedded');
    }
    lastMode.current = null;
  }, [status, mode, busy, returningToEmail]);
  const [protectionAnswered, setProtectionAnswered] = useState(false);
  useEffect(() => {
    if (status === 'signed-out') setProtectionAnswered(false);
  }, [status]);
  const finishOnboarding = useCallback(() => setProtectionAnswered(true), []);
  const hydrated = status !== 'loading';
  const hasAccount = Boolean(activeAccount);
  const router = useRouter();
  const routerPush = useCallback((path: string) => router.push(path), [router]);
  // A running setup flow switches the connection under itself; the branch it started in stays mounted.
  const setupHold = useSetupHold();

  const guard = useCallback(
    (route: ShellRoute): ShellRoute | null => {
      if (status !== 'ready' || mode === null) return null;
      const decision = routeGuard(route, { custody: mode, unlocked: true, hasAccount });
      return decision.allowed ? null : decision.recovery;
    },
    [hasAccount, mode, status]
  );

  if (!hydrated) {
    return (
      // Loader (task 171): the splash's mark at its final size on the same surface, still under reduced motion.
      <div
        role="status"
        className="flex min-h-dvh items-center justify-center bg-pax-surface desktop:bg-pax-page"
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src="/wallet/paxport_wallet.png"
          alt=""
          width={64}
          height={64}
          className="size-16 object-contain"
        />
        <span className="sr-only">Loading wallet</span>
      </div>
    );
  }

  // The lock wraps every branch: during an unlock the provider passes through signed-out, and the gate keeps
  // the lock (and the last unlocked view, inert) up until the unlock ends. Signed out it shows its children.
  // While a setup flow holds a branch, that branch stays whatever the status says (setup N3).
  const showShell = showWalletShell({
    hold: setupHold,
    status,
    mode,
    protectedDevice: embeddedLock !== null,
    protectionAnswered,
  });
  const content = showShell ? (
    <ShellProvider guard={guard} routerPush={routerPush}>
      <SignedInShell />
    </ShellProvider>
  ) : (
    <Onboarding
      initialStep={returningToEmail ? 'embedded-signin' : 'welcome'}
      onDone={finishOnboarding}
    />
  );
  return <LockGate>{content}</LockGate>;
}

// Re-export for consumers that reference AppRoute from this widget
export type { AppRoute } from './useAppRoute';
