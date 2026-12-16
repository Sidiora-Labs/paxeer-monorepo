'use client';

import { useEffect, useRef, useState } from 'react';
import { Notice } from '@/components/ui/feedback';
import { Button, ButtonPair, TextField } from '@/components/ui/primitives';
import { isValidPin } from '@/lib/wallet/v2/pin';
import { useWallet, type ListedAccount } from '@/wallet/WalletProvider';
import {
  disposeLegacySecret,
  importLegacyAccounts,
  openLegacyWallet,
  removeLegacyRecord,
  useLegacyImportCopy,
  useLegacyWalletRecords,
  type LegacyWallet,
  type LegacyWalletRecord,
} from '@/wallet/legacy-wallet';
import type { LegacyImportMessages } from '@/lib/locale/security-messages';
import { holdSetup } from './hold';
import { currentStep, reduce, startMachine } from './machine';
import { SetupFrame, STEP_BODY, STEP_TITLE } from './SetupFrame';
import type { SetupHost } from './types';

export function LegacyImport({
  host = 'first-run',
  onDone,
  onCancel,
}: {
  host?: SetupHost;
  onDone(): void;
  onCancel(): void;
}) {
  const wallet = useWallet();
  const copy = useLegacyImportCopy();
  const records = useLegacyWalletRecords();
  const [selected, setSelected] = useState(0);
  const [machine, setMachine] = useState(() => startMachine('legacy', { passkey: false }));
  const [oldPin, setOldPin] = useState('');
  const [pin, setPin] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<keyof LegacyImportMessages | null>(null);
  const opened = useRef<LegacyWallet | null>(null);
  const source = useRef<LegacyWalletRecord | null>(null);
  const completed = useRef(new Map<string, ListedAccount>());
  const working = useRef(false);
  const live = useRef(true);
  // Keep the original PIN choice when the first account makes the provider ready.
  const [existingPin, setExistingPin] = useState(false);
  const step = currentStep(machine);
  const ended = machine.exit !== null;

  useEffect(() => (ended ? undefined : holdSetup(host)), [host, ended]);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
      if (opened.current) disposeLegacySecret(opened.current);
      opened.current = null;
      source.current = null;
      completed.current.clear();
    };
  }, []);

  const finish = (cancel = false) => {
    live.current = false;
    if (opened.current) disposeLegacySecret(opened.current);
    opened.current = null;
    source.current = null;
    setOldPin('');
    setPin('');
    setConfirmation('');
    completed.current.clear();
    setMachine((state) => ({ ...state, exit: cancel ? 'cancel' : 'done' }));
    if (cancel) onCancel();
    else onDone();
  };

  const open = async () => {
    const record = records?.[selected];
    if (!record || working.current || !oldPin || wallet.status === 'loading') return;
    setExistingPin(
      wallet.hasLocalWallet || wallet.localState.hasWallet || Boolean(wallet.embeddedLock)
    );
    working.current = true;
    setBusy(true);
    setFailure(null);
    const entered = oldPin;
    setOldPin('');
    try {
      const secret = await openLegacyWallet(record, entered);
      if (!live.current) {
        disposeLegacySecret(secret);
        return;
      }
      opened.current = secret;
      source.current = record;
      setMachine((state) => reduce(state, { type: 'forward' }));
    } catch (error) {
      if (live.current)
        setFailure((error as { code?: string }).code === 'WRONG_PIN' ? 'wrongPin' : 'openFailed');
    } finally {
      working.current = false;
      if (live.current) setBusy(false);
    }
  };

  const save = async () => {
    if (!opened.current || working.current) return;
    if (!existingPin && !isValidPin(pin)) {
      setFailure('pinRule');
      return;
    }
    if (!existingPin && pin !== confirmation) {
      setFailure('mismatch');
      return;
    }
    working.current = true;
    setBusy(true);
    setFailure(null);
    const entered = pin;
    setPin('');
    setConfirmation('');
    let proving = true;
    try {
      if (wallet.hasLocalWallet || wallet.localState.hasWallet) {
        await wallet.unlockLocalPin(entered);
      } else if (wallet.embeddedLock) {
        await wallet.checkProof({ kind: 'pin', pin: entered });
      }
      if (!live.current || !opened.current) return;
      proving = false;
      await importLegacyAccounts(
        opened.current,
        wallet,
        entered,
        completed.current,
        () => live.current
      );
      if (!live.current) return;
      disposeLegacySecret(opened.current);
      opened.current = null;
      setMachine((state) => reduce(state, { type: 'written' }));
    } catch {
      if (live.current) setFailure(proving ? 'devicePinFailed' : 'importFailed');
    } finally {
      working.current = false;
      if (live.current) setBusy(false);
    }
  };

  const remove = async () => {
    if (!source.current || !machine.written || working.current) return;
    working.current = true;
    setBusy(true);
    setFailure(null);
    try {
      await removeLegacyRecord(source.current, true);
      if (live.current) finish();
    } catch {
      if (live.current) setFailure('removalFailed');
    } finally {
      working.current = false;
      if (live.current) setBusy(false);
    }
  };

  if (ended) return null;
  const removal = step === 'remove-legacy';
  const empty = records !== null && records.length === 0;
  return (
    <SetupFrame
      host={host}
      view="legacy-import"
      pinned={
        <ButtonPair vertical>
          {removal ? (
            <>
              <Button size="block" disabled={busy} onClick={() => finish()}>
                {copy.keep}
              </Button>
              <Button
                size="block"
                variant="secondary"
                loading={busy}
                busyLabel={copy.busy}
                onClick={() => void remove()}
              >
                {copy.remove}
              </Button>
            </>
          ) : (
            <>
              {!empty && (
                <Button
                  size="block"
                  loading={busy}
                  busyLabel={copy.busy}
                  disabled={
                    step === 'entry'
                      ? !records?.length || !oldPin || wallet.status === 'loading'
                      : !pin
                  }
                  onClick={() => void (step === 'entry' ? open() : save())}
                >
                  {step === 'entry' ? copy.open : copy.save}
                </Button>
              )}
              <Button
                size="block"
                variant="text"
                disabled={busy && step !== 'entry'}
                onClick={() => finish(true)}
              >
                {copy.cancel}
              </Button>
            </>
          )}
        </ButtonPair>
      }
    >
      <h1 className={STEP_TITLE}>{removal ? copy.removeTitle : copy.offer}</h1>
      <p className={STEP_BODY}>{removal ? copy.removeBody : copy.intro}</p>
      {step === 'entry' && (
        <>
          {records === null && (
            <p role="status" className={STEP_BODY}>
              {copy.loading}
            </p>
          )}
          {empty && (
            <p role="status" className={STEP_BODY}>
              {copy.unavailable}
            </p>
          )}
          {records && records.length > 1 && (
            <label className="mt-6 text-callout">
              {copy.chooseRecord}
              <select
                aria-label={copy.chooseRecord}
                disabled={busy}
                value={selected}
                onChange={(event) => {
                  setSelected(Number(event.target.value));
                  setOldPin('');
                  setFailure(null);
                }}
                className="mt-2 block w-full rounded-control bg-pax-control p-3"
              >
                {records.map((_, index) => (
                  <option key={index} value={index}>
                    {copy.record.replace('{number}', String(index + 1))}
                  </option>
                ))}
              </select>
            </label>
          )}
          {!!records?.length && (
            <TextField
              className="mt-6"
              label={copy.oldPin}
              type="password"
              autoComplete="off"
              spellCheck={false}
              value={oldPin}
              disabled={busy}
              onChange={(event) => {
                setOldPin(event.target.value);
                setFailure(null);
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  void open();
                }
              }}
            />
          )}
        </>
      )}
      {step === 'pin' && (
        <>
          <TextField
            className="mt-6"
            label={existingPin ? copy.currentPin : copy.newPin}
            type="password"
            inputMode="numeric"
            autoComplete="off"
            maxLength={12}
            value={pin}
            disabled={busy}
            onChange={(event) => {
              setPin(event.target.value.replace(/\D/g, ''));
              setFailure(null);
            }}
          />
          {!existingPin && (
            <>
              <p className={STEP_BODY}>{copy.pinRule}</p>
              <TextField
                className="mt-4"
                label={copy.confirmPin}
                type="password"
                inputMode="numeric"
                autoComplete="off"
                maxLength={12}
                value={confirmation}
                disabled={busy}
                onChange={(event) => {
                  setConfirmation(event.target.value.replace(/\D/g, ''));
                  setFailure(null);
                }}
              />
            </>
          )}
        </>
      )}
      {failure && (
        <Notice tone="error" className="mt-4">
          {copy[failure]}
        </Notice>
      )}
    </SetupFrame>
  );
}
