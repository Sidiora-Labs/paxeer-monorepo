'use client';

import { useEffect, useRef, useState } from 'react';
import { Trash2 } from 'lucide-react';
import { ActionSheet, Button, ButtonPair, Checkbox, Dialog, Notice } from '@/components/ui';
import { AlertDialog } from '@/components/ui/overlay';
import type { Locale } from '@/lib/locale';
import { REMOVE_ACCOUNT_NOTE_MESSAGES } from '@/lib/locale/remove-account-note-messages';
import { useLocale } from '@/providers/LocaleProvider';
import { useWallet, type ListedAccount } from '@/wallet/WalletProvider';
import { useProof } from '@/widgets/lock';
import { withProof } from '@/widgets/security/proof-retry';
import { useShell } from '@/widgets/shell/useShell';
import { ACCOUNT_WORDS as A, accountActionCancelled } from './accountFacts';

export function accountRemovalWarning(
  account: ListedAccount,
  lastOnDevice: boolean,
  locale: Locale = 'en'
) {
  const words = REMOVE_ACCOUNT_NOTE_MESSAGES[locale];
  const backupRequired =
    account.kind === 'single-key' || (account.kind === 'phrase' && account.lastOfSecret);
  const message =
    account.kind === 'single-key'
      ? words.keyLoss
      : account.lastOfSecret
        ? words.phraseLoss
        : words.reAdd;
  return {
    backupRequired,
    message,
    deviceMessage: lastOnDevice ? A.deviceAgain : '',
    backupLabel: account.kind === 'single-key' ? A.backupKey : A.backupPhrase,
  };
}

export function RemoveAccountFlow({
  open,
  account,
  lastOnDevice,
  onClose,
  onRemoved,
}: {
  open: boolean;
  account: ListedAccount;
  lastOnDevice: boolean;
  onClose(): void;
  onRemoved(): void;
}) {
  const wallet = useWallet();
  const { locale, t } = useLocale();
  const words = REMOVE_ACCOUNT_NOTE_MESSAGES[locale];
  const proof = useProof();
  const shell = useShell();
  const desktop = shell.interface === 'desktop';
  const [step, setStep] = useState<'closed' | 'sheet' | 'confirm' | 'proof'>('closed');
  const [haveBackup, setHaveBackup] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const running = useRef(false);
  const chosen = useRef(false);
  const warning = accountRemovalWarning(account, lastOnDevice, locale);
  useEffect(() => {
    setStep(open ? (desktop ? 'confirm' : 'sheet') : 'closed');
    setHaveBackup(false);
    setError('');
  }, [open, desktop, account.id]);
  const close = () => {
    if (running.current) return;
    setStep('closed');
    onClose();
  };
  const remove = async () => {
    if (running.current || (warning.backupRequired && !haveBackup) || account.mode !== 'local')
      return;
    running.current = true;
    setBusy(true);
    setError('');
    setStep('proof');
    const release = shell.hold('account-remove');
    try {
      const result = await withProof(proof, 'remove-wallet', (given) =>
        wallet.removeAccount(account.id, given)
      );
      if (!result.done) {
        setStep('confirm');
        return;
      }
      setStep('closed');
      shell.toast({ title: A.removed });
      onRemoved();
    } catch (cause) {
      if (!accountActionCancelled(cause)) setError(A.removeFailed);
      setStep('confirm');
    } finally {
      running.current = false;
      setBusy(false);
      release();
    }
  };
  const body = (
    <div
      className="flex flex-col gap-4 text-left"
      data-remove-account=""
      data-account-kind={account.kind}
    >
      <Notice tone="warning">
        <p>{warning.message}</p>
        {warning.deviceMessage ? <p>{warning.deviceMessage}</p> : null}
      </Notice>
      {warning.backupRequired ? (
        <>
          <Checkbox checked={haveBackup} onCheckedChange={setHaveBackup} disabled={busy}>
            {warning.backupLabel}
          </Checkbox>
          {!haveBackup ? (
            <p className="text-footnote text-pax-secondary">{A.backupNeeded}</p>
          ) : null}
        </>
      ) : null}
      {error ? <Notice tone="error">{error}</Notice> : null}
    </div>
  );
  if (desktop)
    return (
      <AlertDialog
        open={step === 'confirm'}
        onClose={close}
        title={`${words.title} (${account.name})`}
        cancelLabel={t.common.cancel}
        actionLabel={words.remove}
        tone="destructive"
        busy={busy}
        actionDisabled={warning.backupRequired && !haveBackup}
        onAction={() => void remove()}
      >
        {body}
      </AlertDialog>
    );
  return (
    <>
      <ActionSheet
        open={step === 'sheet'}
        onClose={() =>
          queueMicrotask(() => {
            if (!chosen.current) close();
            chosen.current = false;
          })
        }
        title={words.title}
        message={warning.message}
        actions={[
          {
            label: words.remove,
            icon: <Trash2 />,
            destructive: true,
            onSelect: () => {
              chosen.current = true;
              setStep('confirm');
            },
          },
        ]}
        cancelLabel={t.common.cancel}
      />
      <Dialog
        open={step === 'confirm'}
        onClose={close}
        title={`${words.title} (${account.name})`}
        closeDisabled={busy}
      >
        {body}
        <ButtonPair destructive className="pt-4">
          <Button variant="secondary" disabled={busy} onClick={close}>
            {t.common.cancel}
          </Button>
          <Button
            variant="danger"
            disabled={warning.backupRequired && !haveBackup}
            loading={busy}
            busyLabel={A.removing}
            onClick={() => void remove()}
          >
            {words.remove}
          </Button>
        </ButtonPair>
      </Dialog>
    </>
  );
}
