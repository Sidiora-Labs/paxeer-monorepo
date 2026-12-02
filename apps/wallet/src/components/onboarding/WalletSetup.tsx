'use client';

import { AlertTriangle } from 'lucide-react';
import { Notice, Spinner } from '@/components/ui/feedback';
import { IconDisc } from '@/components/ui/identity';
import { Button } from '@/components/ui/primitives';
import { cn } from '@/lib/cn';
import { FRAME_TITLE, OnboardingFrame } from './OnboardingFrame';
import { useOnboardingCopy } from './onboarding-copy';

/**
 * Wallet setup: the status step shown while the managed-custody wallet binds its account. The disc keeps
 * its final size (96) in both states: a spinner while it waits, the danger glyph when it failed.
 */
export function WalletSetup({ error, onBackToStart }: { error: string | null; onBackToStart: () => void }) {
  const copy = useOnboardingCopy();
  const failed = Boolean(error);
  const role = failed ? 'danger' : 'accent';
  return (
    <OnboardingFrame
      view="embedded-setup"
      centred
      fixed
      pinned={
        failed ? (
          <Button size="block" onClick={onBackToStart}>
            {copy.backToStart}
          </Button>
        ) : undefined
      }
    >
      <div
        role="status"
        aria-live="polite"
        aria-busy={failed ? undefined : true}
        className="flex w-full flex-col items-center desktop:py-6"
      >
        <IconDisc role={role} size={96}>
          {failed ? <AlertTriangle /> : <Spinner size={32} />}
        </IconDisc>
        <h1 className={cn(FRAME_TITLE, 'mt-6')}>{failed ? copy.setupFailedTitle : copy.setupTitle}</h1>
        <p className="mt-2 max-w-copy-320 text-body text-pax-secondary">{copy.setupBody}</p>
        {failed && (
          <Notice tone="error" className="mt-6 text-left">
            {error}
          </Notice>
        )}
      </div>
    </OnboardingFrame>
  );
}
