'use client';

import { useEffect, useRef, useState } from 'react';
import { Trash2 } from 'lucide-react';
import {
  ActionSheet,
  Button,
  ButtonPair,
  Checkbox,
  Dialog,
  IconDisc,
  Notice,
} from '@/components/ui';
import { AlertDialog } from '@/components/ui/overlay';
import { useSecurityDeps } from './deps';
import { reportFailure } from './errors';
import { clearSixDigitPinMarker } from '@/widgets/lock';
import { withProof } from './proof-retry';
import { useSecurityWording } from './wording';
import { resetStorageForLifecycle } from '@/platform/storage/registry';

type Step = 'closed' | 'sheet' | 'confirm';

/**
 * Remove wallet. Phone: the action sheet with the destructive action, then the 300 alert that names what is
 * lost and asks for the backup tick. Desktop: the 420 alertdialog with the same content. Then the proof
 * (nothing happens without it), `removeLocalWallet`, the marker cleared, a toast, and the shell back to its
 * root, where the signed-out wallet shows the first-run frame.
 */
export function RemoveWalletFlow({ open, onClose }: { open: boolean; onClose(): void }) {
  const W = useSecurityWording();
  const { wallet, proof, shell } = useSecurityDeps();
  const desktop = shell.interface === 'desktop';
  const [step, setStep] = useState<Step>('closed');
  const [haveBackup, setHaveBackup] = useState(false);
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  // The kit's action sheet calls onClose before onSelect; a choice must not end the flow.
  const chosen = useRef(false);
  const phrase = wallet.localState.kind !== 'single-key';

  useEffect(() => {
    setStep(open ? (desktop ? 'confirm' : 'sheet') : 'closed');
    setHaveBackup(false);
  }, [open, desktop]);

  const close = () => {
    if (running.current) return;
    setStep('closed');
    onClose();
  };

  const sheetClosed = () => {
    queueMicrotask(() => {
      if (!chosen.current) close();
      chosen.current = false;
    });
  };

  const remove = async () => {
    if (running.current || !haveBackup) return;
    running.current = true;
    const release = shell.hold('security-remove-wallet');
    try {
      const result = await withProof(proof, 'remove-wallet', (given) => {
        setBusy(true);
        return wallet.removeLocalWallet(given);
      });
      if (!result.done) return;
      resetStorageForLifecycle('account-removal');
      clearSixDigitPinMarker();
      shell.toast({ title: W.toastRemoved, variant: 'success' });
      running.current = false;
      setStep('closed');
      onClose();
      release();
      shell.closeSheet({ all: true });
      shell.popToRoot();
    } catch (error) {
      reportFailure(shell, error, undefined, W);
    } finally {
      setBusy(false);
      release();
      running.current = false;
    }
  };

  const backupLabel = phrase ? W.haveBackupPhrase : W.haveBackupKey;
  const body = (
    <div className="flex flex-col gap-3 text-left" data-remove-wallet="">
      <Notice tone="warning" title={W.removeLossTitle}>
        {W.removeLoss}
      </Notice>
      <Checkbox checked={haveBackup} onCheckedChange={setHaveBackup} disabled={busy}>
        {backupLabel}
      </Checkbox>
      {!haveBackup ? (
        <p className="text-footnote text-pax-secondary">{W.haveBackupNeeded}</p>
      ) : null}
    </div>
  );

  if (desktop) {
    return (
      <AlertDialog
        open={step === 'confirm'}
        onClose={close}
        title={W.removeTitle}
        cancelLabel={W.cancel}
        actionLabel={W.remove}
        tone="destructive"
        busy={busy}
        actionDisabled={!haveBackup}
        onAction={() => void remove()}
      >
        {body}
      </AlertDialog>
    );
  }

  return (
    <>
      <ActionSheet
        open={step === 'sheet'}
        onClose={sheetClosed}
        title={W.removeWallet}
        actions={[
          {
            label: W.removeWallet,
            icon: <Trash2 />,
            destructive: true,
            onSelect: () => {
              chosen.current = true;
              setStep('confirm');
            },
          },
        ]}
        cancelLabel={W.cancel}
      />
      <Dialog
        open={step === 'confirm'}
        onClose={close}
        title={W.removeTitle}
        closeDisabled={busy}
        icon={
          <IconDisc role="danger" size={56}>
            <Trash2 className="size-icon-28" />
          </IconDisc>
        }
      >
        {body}
        <ButtonPair destructive className="pt-4">
          <Button variant="secondary" disabled={busy} onClick={close}>
            {W.cancel}
          </Button>
          <Button
            variant="danger"
            disabled={!haveBackup}
            loading={busy}
            busyLabel={W.busy}
            onClick={() => void remove()}
          >
            {W.remove}
          </Button>
        </ButtonPair>
      </Dialog>
    </>
  );
}
