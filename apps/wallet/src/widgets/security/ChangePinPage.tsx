'use client';

import { useEffect, useRef, useState } from 'react';
import type { VaultProof } from '@/lib/wallet/v2/vault';
import { Notice, Spinner } from '@/components/ui';
import { SetPinFlow, writeSixDigitPinMarker } from '@/widgets/lock';
import { useSecurityDeps } from './deps';
import { reportFailure } from './errors';
import { SecurityColumn } from './parts';
import { useSecurityWording } from './wording';
import { withProof } from './proof-retry';

export function ChangePinPage() {
  const { wallet, shell } = useSecurityDeps();
  const W = useSecurityWording();
  const eligible = wallet.mode === 'local' && wallet.hasLocalWallet;
  const { closeSheet, toast } = shell;
  useEffect(() => {
    if (eligible || wallet.status === 'loading') return;
    toast({ title: W.noPin });
    closeSheet({ all: true });
  }, [eligible, wallet.status, closeSheet, toast, W.noPin]);
  if (!eligible) {
    return (
      <SecurityColumn name="security/change-pin">
        <Notice tone="info" data-security-state="no-pin">
          {W.noPin}
        </Notice>
      </SecurityColumn>
    );
  }
  return <LocalChangePin />;
}

function LocalChangePin() {
  const { wallet, proof, shell } = useSecurityDeps();
  const W = useSecurityWording();
  const running = useRef(false);
  const given = useRef<VaultProof | null>(null);
  const request = useRef<Promise<VaultProof | null> | null>(null);
  const [ready, setReady] = useState(false);
  const [saving, setSaving] = useState(false);
  const { pop, hold, toast } = shell;

  useEffect(() => {
    let live = true;
    request.current ??= proof('change-pin');
    void request.current.then((result) => {
      if (!live) return;
      request.current = null;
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
    if (!current || running.current) return;
    running.current = true;
    setSaving(true);
    const release = hold('security-change-pin');
    try {
      const result = await withProof(
        proof,
        'change-pin',
        (next) => {
          given.current = next;
          return wallet.changeLocalPin(next, pin);
        },
        current
      );
      if (!result.done) {
        given.current = null;
        release();
        pop();
        return;
      }
      given.current = null;
      writeSixDigitPinMarker();
      toast({ title: W.toastPinChanged, variant: 'success' });
      release();
      pop();
    } catch (error) {
      reportFailure(shell, error, pop, W);
      throw error;
    } finally {
      release();
      setSaving(false);
      running.current = false;
    }
  };

  return (
    <SecurityColumn name="security/change-pin" fill>
      {ready ? (
        <div aria-busy={saving || undefined} className="flex flex-1 flex-col">
          <SetPinFlow presentation="bare" onDone={finish} onCancel={pop} />
        </div>
      ) : (
        <div
          className="flex min-h-row-tall items-center justify-center text-pax-subtle"
          data-security-state="proof"
        >
          <Spinner size={20} label={W.busy} />
        </div>
      )}
    </SecurityColumn>
  );
}
