'use client';

import { useEffect, useState } from 'react';
import { AlertTriangle, ShieldCheck } from 'lucide-react';
import { Spinner } from '@/components/ui/feedback';
import { IconDisc } from '@/components/ui/identity';
import { Button, ButtonPair } from '@/components/ui/primitives';
import { SetPinFlow } from '@/widgets/lock';
import { cn } from '@/lib/cn';
import { FRAME_TITLE, OnboardingFrame } from './OnboardingFrame';
import { useOnboardingCopy } from './onboarding-copy';
import { useFirstRunHold } from './first-run-hold';
import { SETUP_TIMEOUT_MS } from './sign-in-state';

export function WalletSetup({
  error,
  onBackToStart,
  onRetry,
  ready = false,
  onProtect,
  onDone,
}: {
  error: string | null;
  onBackToStart: () => void;
  onRetry: () => void;
  ready?: boolean;
  onProtect?: (pin: string) => Promise<void>;
  onDone?: () => void;
}) {
  const copy = useOnboardingCopy();
  const [timedOut, setTimedOut] = useState(false);
  const [settingPin, setSettingPin] = useState(false);
  useFirstRunHold('embedded-setup', true);
  useEffect(() => {
    if (ready || error) return;
    const timer = setTimeout(() => setTimedOut(true), SETUP_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [ready, error]);

  if (ready && settingPin && onProtect) {
    return (
      <OnboardingFrame view="embedded-protect" onBack={() => setSettingPin(false)}>
        <h1 className="sr-only">{copy.protectDevice}</h1>
        <SetPinFlow
          presentation="bare"
          onCancel={() => setSettingPin(false)}
          onDone={async (pin) => {
            await onProtect(pin);
            onDone?.();
          }}
        />
      </OnboardingFrame>
    );
  }

  const failed = Boolean(error) || timedOut;
  return (
    <OnboardingFrame
      view={ready ? 'embedded-protect' : 'embedded-setup'}
      centred
      fixed
      pinned={
        ready ? (
          <ButtonPair vertical>
            <Button size="block" onClick={() => setSettingPin(true)}>
              {copy.protectDevice}
            </Button>
            <Button size="block" variant="text" onClick={onDone}>
              {copy.notNow}
            </Button>
          </ButtonPair>
        ) : failed ? (
          <ButtonPair vertical>
            <Button size="block" onClick={onRetry}>
              {copy.tryAgain}
            </Button>
            <Button size="block" variant="text" onClick={onBackToStart}>
              {copy.backToSignIn}
            </Button>
          </ButtonPair>
        ) : (
          <Button size="block" variant="text" onClick={onBackToStart}>
            {copy.backToSignIn}
          </Button>
        )
      }
    >
      <div
        role="status"
        aria-live="polite"
        aria-busy={(!ready && !failed) || undefined}
        className="flex w-full flex-col items-center desktop:py-6"
      >
        <IconDisc role={ready ? 'accent' : failed ? 'danger' : 'accent'} size={96}>
          {ready ? <ShieldCheck /> : failed ? <AlertTriangle /> : <Spinner size={32} />}
        </IconDisc>
        <h1
          tabIndex={-1}
          ref={(node) => {
            if (failed) node?.focus();
          }}
          className={cn(FRAME_TITLE, 'mt-6')}
        >
          {ready ? copy.protectDevice : failed ? copy.setupFailedTitle : copy.setupTitle}
        </h1>
        <p className="mt-2 max-w-copy-320 text-body text-pax-secondary">
          {ready
            ? copy.protectBody
            : timedOut
              ? copy.setupSlow
              : failed
                ? copy.setupReason
                : copy.setupBody}
        </p>
      </div>
    </OnboardingFrame>
  );
}
