'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { AlertTriangle } from 'lucide-react';
import { useOnboardingCopy } from '@/components/onboarding/onboarding-copy';
import { StatusPage } from '@/components/onboarding/StatusPage';
import { Spinner } from '@/components/ui/feedback';
import { Button } from '@/components/ui/primitives';
import { custodyChoiceRepository } from '@/platform/storage/repositories';
import { useWallet } from '@/wallet/WalletProvider';
import { signInDestination, signInReturnRepository, walletRouterAddress } from '../return-address';
import { ApprovedWalletProvider } from '@/wallet/approval/ApprovalHost';

const TIMEOUT_MS = 8_000;

export function finishSignInCallback(replace: (address: string) => void): void {
  const destination = signInDestination();
  signInReturnRepository.remove();
  replace(walletRouterAddress(destination));
}

export const SIGN_IN_RETRY = '/?onboarding=embedded-signin';

export default function CallbackClient() {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    custodyChoiceRepository.write('embedded');
    setArmed(true);
  }, []);
  return armed ? (
    <ApprovedWalletProvider>
      <CallbackInner />
    </ApprovedWalletProvider>
  ) : null;
}

function CallbackInner() {
  const router = useRouter();
  const copy = useOnboardingCopy();
  const { status, configError, error: walletError } = useWallet();
  const [timedOut, setTimedOut] = useState(false);

  const handleRetry = useCallback(() => {
    router.replace(SIGN_IN_RETRY);
  }, [router]);

  useEffect(() => {
    if (status === 'ready') {
      finishSignInCallback((address) => router.replace(address));
    }
  }, [status, router]);

  useEffect(() => {
    const timer = setTimeout(() => setTimedOut(true), TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, []);

  const error = configError
    ? copy.callbackUnconfigured
    : walletError || status === 'signed-out' || timedOut
      ? copy.callbackIncomplete
      : null;

  return <CallbackStatus error={error} onRetry={handleRetry} />;
}

export function CallbackStatus({ error, onRetry }: { error: string | null; onRetry: () => void }) {
  const copy = useOnboardingCopy();
  const focusTitle = useCallback((element: HTMLHeadingElement | null) => element?.focus(), []);
  if (error) {
    return (
      <StatusPage
        view="auth-callback"
        role="danger"
        glyph={<AlertTriangle />}
        title={copy.signInFailed}
        titleRef={focusTitle}
        message={error}
        messageRole="alert"
        action={
          <Button size="block" onClick={onRetry}>
            {copy.tryAgain}
          </Button>
        }
      />
    );
  }

  return (
    <StatusPage
      view="auth-callback"
      busy
      glyph={<Spinner size={32} />}
      title={copy.callbackLoading}
    />
  );
}
