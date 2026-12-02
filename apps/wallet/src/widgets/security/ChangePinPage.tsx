'use client';

import { useEffect, useRef, useState } from 'react';
import type { VaultProof } from '@/lib/wallet/v2/vault';
import { Spinner } from '@/components/ui';
import { SetPinFlow, writeSixDigitPinMarker } from '@/widgets/lock';
import { useSecurityDeps } from './deps';
import { reportFailure } from './errors';
import { SecurityColumn } from './parts';
import { W } from './wording';

/**
 * Change PIN: the proof of the current PIN first (nothing happens without it; a cancel leaves the page),
 * then the lock directory's set-PIN steps, then `changeLocalPin`, the marker, a toast and back. The vault
 * locks the session after the change. The proof lives in a ref for the time of the step only.
 */
export function ChangePinPage() {
  const { wallet, proof, shell } = useSecurityDeps();
  const given = useRef<VaultProof | null>(null);
  const asked = useRef(false);
  const [ready, setReady] = useState(false);
  const [saving, setSaving] = useState(false);
  const { pop, hold, toast } = shell;

  useEffect(() => {
    if (asked.current) return;
    asked.current = true;
    let live = true;
    void proof('change-pin').then((result) => {
      if (!live) return;
      if (!result) {
        pop();
        return;
      }
      given.current = result;
      setReady(true);
    });
    return () => {
      live = false;
    };
  }, [proof, pop]);

  useEffect(
    () => () => {
      given.current = null;
    },
    []
  );

  const finish = async (pin: string) => {
    const current = given.current;
    if (!current || saving) return;
    setSaving(true);
    const release = hold('security-change-pin');
    try {
      await wallet.changeLocalPin(current, pin);
      given.current = null;
      writeSixDigitPinMarker();
      toast({ title: W.toastPinChanged, description: W.toastPinChangedSub, variant: 'success' });
      pop();
    } catch (error) {
      reportFailure(shell, error, pop);
    } finally {
      release();
      setSaving(false);
    }
  };

  return (
    <SecurityColumn name="security/change-pin" fill>
      {ready ? (
        <div aria-busy={saving || undefined} className="flex flex-1 flex-col">
          <SetPinFlow presentation="bare" onDone={finish} onCancel={pop} />
        </div>
      ) : (
        <div className="flex min-h-row-tall items-center justify-center text-pax-subtle" data-security-state="proof">
          <Spinner size={20} label={W.busy} />
        </div>
      )}
    </SecurityColumn>
  );
}
