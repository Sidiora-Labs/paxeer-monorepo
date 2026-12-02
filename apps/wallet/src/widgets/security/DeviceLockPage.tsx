'use client';

import { useRef, useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import { Button, IconDisc, ListGroup, Notice } from '@/components/ui';
import { SetPinFlow, clearSixDigitPinMarker, writeSixDigitPinMarker } from '@/widgets/lock';
import { useSecurityDeps } from './deps';
import { codeOf, reportFailure } from './errors';
import { SecurityColumn } from './parts';
import { withProof } from './proof-retry';
import { useSecurityWording } from './wording';
import { LocalLockRows, PasskeyRow } from './SecurityPage';
import { useDeviceLockState } from './provider-gaps';

/**
 * Device lock of a managed account. Off: the set-PIN steps, then `setEmbeddedLock`, the marker, a toast and
 * back. On: the state and a danger control that asks the proof first, then `removeEmbeddedLock`.
 */
export function DeviceLockPage() {
  const W = useSecurityWording();
  const { wallet, proof, shell } = useSecurityDeps();
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const [lockOn, observeLock] = useDeviceLockState(wallet);

  const run = async (step: () => Promise<boolean>, propagate = false) => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    const release = shell.hold('security-device-lock');
    try {
      if (await step()) shell.pop();
    } catch (error) {
      if (codeOf(error) === 'EMBEDDED_LOCK_EXISTS') {
        observeLock(true);
        shell.pop();
      } else {
        reportFailure(shell, error, undefined, W);
        if (propagate) throw error;
      }
    } finally {
      release();
      setBusy(false);
      running.current = false;
    }
  };

  const turnOn = (pin: string) =>
    run(async () => {
      await wallet.setEmbeddedLock(pin);
      observeLock(true);
      writeSixDigitPinMarker();
      shell.toast({ title: W.toastDeviceLockOn, variant: 'success' });
      return true;
    }, true);

  const turnOff = () =>
    run(async () => {
      const result = await withProof(proof, 'device-lock', (given) =>
        wallet.removeEmbeddedLock(given)
      );
      if (!result.done) return false;
      observeLock(false);
      clearSixDigitPinMarker();
      shell.toast({ title: W.toastDeviceLockOff, variant: 'success' });
      return true;
    });

  if (wallet.mode === 'local' && wallet.hasLocalWallet) {
    return (
      <SecurityColumn name="security/device-lock">
        <LocalLockRows />
      </SecurityColumn>
    );
  }

  if (wallet.mode !== 'embedded') {
    return (
      <SecurityColumn name="security/device-lock">
        <Notice tone="info">{wallet.mode === 'injected' ? W.injectedInfo : W.noWallet}</Notice>
      </SecurityColumn>
    );
  }

  if (!lockOn) {
    return (
      <SecurityColumn name="security/device-lock" fill>
        <div
          aria-busy={busy || undefined}
          data-security-state="set"
          className="flex flex-1 flex-col"
        >
          <SetPinFlow presentation="bare" onDone={turnOn} onCancel={shell.pop} />
        </div>
      </SecurityColumn>
    );
  }

  return (
    <SecurityColumn name="security/device-lock">
      <div className="flex flex-col items-center gap-3 text-center" data-security-state="on">
        <IconDisc role="success" size={56}>
          <ShieldCheck className="size-icon-28" />
        </IconDisc>
        <h2 className="text-title font-semibold text-pax-primary">{W.deviceLockOnTitle}</h2>
        <p className="text-subhead text-pax-secondary">{W.deviceLockOnBody}</p>
      </div>
      <ListGroup variant="inset" surface="raised">
        <PasskeyRow />
      </ListGroup>
      <Button variant="danger" size="block" loading={busy} onClick={() => void turnOff()}>
        {W.deviceLockOff}
      </Button>
    </SecurityColumn>
  );
}
