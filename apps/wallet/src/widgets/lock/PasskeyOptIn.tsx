'use client';

import { useEffect, useRef, useState } from 'react';
import { Check, Fingerprint } from 'lucide-react';
import { cn } from '@/lib/cn';
import { Button, IconDisc } from '@/components/ui';
import { TYPE } from '@/components/ui/kit-styles';
import type { VaultProof } from '@/lib/wallet/v2/vault';
import { useWallet } from '@/wallet/WalletProvider';
import { usePasskeySupport } from './hooks';
import { requestProof } from './proof';
import { holdLock } from './suspension';
import { useLockWords } from './wording';

type Phase = 'offer' | 'adding' | 'failed' | 'unlock-failed';

export function requestPasskeyProof(proof?: VaultProof): Promise<VaultProof | null> {
  return proof ? Promise.resolve(proof) : requestProof('add-passkey');
}

/**
 * The passkey opt-in after a PIN is set: "Use passkey" adds a passkey to the wallet of this device, "Not now"
 * skips. Adding a passkey locks the session (the provider's rule); with a PIN proof the opt-in unlocks again
 * with that PIN, holding the lock screen back for the step. Without a proof it asks for one through the proof
 * prompt. On a device without passkeys it skips by itself. The proof lives only in this component's props.
 */
export function PasskeyOptIn(p: {
  onDone(): void;
  onSkip(): void;
  presentation?: 'page' | 'bare';
  /** The proof of the PIN just set; without it the opt-in asks through the proof prompt. */
  proof?: VaultProof;
}): JSX.Element {
  const W = useLockWords().passkey;
  const { onDone, onSkip, presentation = 'page', proof } = p;
  const { addLocalPasskey, unlockLocalPin } = useWallet();
  const supported = usePasskeySupport();
  const [phase, setPhase] = useState<Phase>('offer');
  const live = useRef(true);
  const skipped = useRef(false);

  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);

  useEffect(() => {
    if (supported === false && !skipped.current) {
      skipped.current = true;
      onSkip();
    }
  }, [onSkip, supported]);

  const add = async () => {
    const given = await requestPasskeyProof(proof);
    if (!given || !live.current) return;
    setPhase('adding');
    const release = holdLock();
    try {
      try {
        await addLocalPasskey(given);
      } catch {
        if (live.current) setPhase('failed');
        return;
      }
      if (given.kind === 'pin') {
        try {
          await unlockLocalPin(given.pin);
        } catch {
          if (live.current) setPhase('unlock-failed');
          return;
        }
      }
      if (live.current) onDone();
    } finally {
      release();
    }
  };

  const page = presentation === 'page';
  const Heading = page ? 'h1' : 'h2';
  const adding = phase === 'adding';
  const line = phase === 'failed' ? W.failed : phase === 'unlock-failed' ? W.unlockFailed : null;

  return (
    <section
      data-view="passkey-opt-in"
      data-phase={phase}
      aria-labelledby="passkey-opt-in-title"
      className={cn(
        'flex w-full flex-col items-center text-center',
        page &&
          'min-h-dvh bg-pax-page px-gutter pb-[max(var(--space-4),var(--safe-area-bottom))] pt-[var(--safe-area-top)] desktop:mx-auto desktop:min-h-0 desktop:max-w-form-narrow desktop:bg-transparent desktop:px-0 desktop:pt-form-top'
      )}
    >
      <div
        className={cn(
          'flex w-full flex-1 flex-col items-center',
          page && 'pt-16 desktop:flex-none desktop:rounded-card desktop:bg-pax-card desktop:p-6'
        )}
      >
        <IconDisc size={80}>
          <Fingerprint className="size-10" aria-hidden="true" />
        </IconDisc>
        <Heading
          id="passkey-opt-in-title"
          className={cn('mt-6 text-pax-strong', page ? TYPE.title2 : TYPE.title)}
        >
          {W.title}
        </Heading>
        <p className={cn('mt-2 max-w-copy-320 text-pax-secondary', TYPE.callout)}>{W.body}</p>
        <ul className="mt-6 flex w-full max-w-copy-320 flex-col gap-3 text-start">
          {[W.backup, W.device].map((item) => (
            <li key={item} className={cn('flex items-start gap-3 text-pax-primary', TYPE.body)}>
              <Check className="mt-0.5 size-5 shrink-0 text-pax-action-text" aria-hidden="true" />
              <span>{item}</span>
            </li>
          ))}
        </ul>
        <p
          aria-live="assertive"
          data-part="opt-in-line"
          className={cn('mt-4 flex min-h-5 items-center text-pax-warning', TYPE.footnote)}
        >
          {supported === false ? W.unsupported : line}
        </p>
        <div className="mt-auto flex w-full flex-col gap-2 pt-8 desktop:mt-6 desktop:pt-0">
          {phase === 'unlock-failed' ? (
            <Button size="block" onClick={onDone}>
              {W.continue}
            </Button>
          ) : (
            <Button
              size="block"
              onClick={() => void add()}
              loading={adding}
              busyLabel={W.adding}
              disabled={supported !== true}
            >
              {phase === 'failed' ? W.tryAgain : W.use}
            </Button>
          )}
          <Button variant="text" size="block" disabled={adding} onClick={onSkip}>
            {W.notNow}
          </Button>
        </div>
      </div>
    </section>
  );
}
