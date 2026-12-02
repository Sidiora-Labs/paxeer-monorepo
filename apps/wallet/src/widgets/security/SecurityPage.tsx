'use client';

import { useEffect, useRef, useState } from 'react';
import { KeyRound, Lock, ScrollText, Timer, Trash2 } from 'lucide-react';
import { ListGroup, ListRow, Notice } from '@/components/ui';
import { useSecurityDeps } from './deps';
import { reportFailure as report } from './errors';
import { clearSixDigitPinMarker } from '@/widgets/lock';
import { SecurityColumn } from './parts';
import { withProof } from './proof-retry';
import { devicePasskeySupport, isProviderGap } from './provider-gaps';
import { RemoveWalletFlow } from './RemoveWalletFlow';
import { W } from './wording';

export type PasskeySupport = 'checking' | 'yes' | 'no' | 'not-available';

/** Reads the passkey support gap once; a gap error is the state "not available on this device yet". */
export function usePasskeySupport(): PasskeySupport {
  const [support, setSupport] = useState<PasskeySupport>('checking');
  useEffect(() => {
    let live = true;
    devicePasskeySupport().then(
      (yes) => live && setSupport(yes ? 'yes' : 'no'),
      (error: unknown) => live && setSupport(isProviderGap(error) ? 'not-available' : 'no')
    );
    return () => {
      live = false;
    };
  }, []);
  return support;
}

/** The Security page: rows by custody mode; every protected step asks the proof first. */
export function SecurityPage() {
  const { wallet } = useSecurityDeps();
  if (wallet.mode === 'local' && wallet.hasLocalWallet) return <LocalSecurity />;
  if (wallet.mode === 'embedded') return <ManagedSecurity />;
  return (
    <SecurityColumn name="security">
      <Notice tone="info" data-security-state={wallet.mode === 'injected' ? 'injected' : 'none'}>
        {wallet.mode === 'injected' ? W.injectedInfo : W.noWallet}
      </Notice>
    </SecurityColumn>
  );
}

function LocalSecurity() {
  const { wallet, proof, shell } = useSecurityDeps();
  const support = usePasskeySupport();
  const [passkeyBusy, setPasskeyBusy] = useState(false);
  const [passkeyRefused, setPasskeyRefused] = useState(false);
  const [removing, setRemoving] = useState(false);
  const running = useRef(false);
  const state = wallet.localState;
  const hasPasskey = state.hasPasskey;
  const phraseKind = state.kind !== 'single-key';
  const passkeyUnavailable = !hasPasskey && (support === 'not-available' || support === 'no' || passkeyRefused);

  const togglePasskey = async (next: boolean) => {
    if (running.current) return;
    running.current = true;
    const release = shell.hold('security-passkey');
    try {
      try {
        const result = await withProof(proof, next ? 'add-passkey' : 'remove-passkey', (given) => {
          setPasskeyBusy(true);
          return next ? wallet.addLocalPasskey(given) : wallet.removeLocalPasskey(given);
        });
        if (!result.done) return;
        shell.toast({ title: next ? W.toastPasskeyAdded : W.toastPasskeyRemoved, variant: 'success' });
      } catch (error) {
        if (report(shell, error) === 'unavailable') setPasskeyRefused(true);
      }
    } finally {
      setPasskeyBusy(false);
      release();
      running.current = false;
    }
  };

  return (
    <SecurityColumn name="security">
      <ListGroup variant="inset" surface="raised">
        <ListRow
          kind="toggle"
          title={W.passkey}
          sub={passkeyUnavailable ? W.notAvailable : W.passkeySub}
          checked={hasPasskey}
          disabled={passkeyBusy || support === 'checking' || passkeyUnavailable}
          onCheckedChange={(next) => void togglePasskey(next)}
        />
        <ListRow
          kind="nav"
          icon={<KeyRound />}
          title={W.changePin}
          onClick={() => shell.pushSheetPage('security/change-pin')}
        />
        <ListRow
          kind="nav"
          icon={<Timer />}
          title={W.autoLock}
          value={W.minutes(wallet.localIdleMinutes)}
          onClick={() => shell.pushSheetPage('security/auto-lock')}
        />
      </ListGroup>
      <ListGroup variant="inset" surface="raised">
        <ListRow
          kind="action"
          icon={<Lock />}
          title={W.lockNow}
          onClick={() => {
            wallet.lockLocal();
            shell.toast({ title: W.toastLocked });
          }}
        />
      </ListGroup>
      <ListGroup variant="inset" surface="raised">
        <ListRow
          kind="nav"
          icon={<ScrollText />}
          title={phraseKind ? W.showPhrase : W.showKey}
          onClick={() => shell.pushSheetPage(phraseKind ? 'security/recovery-phrase' : 'security/private-key')}
        />
      </ListGroup>
      <ListGroup variant="inset" surface="raised">
        <ListRow kind="destructive" icon={<Trash2 />} title={W.removeWallet} onClick={() => setRemoving(true)} />
      </ListGroup>
      <RemoveWalletFlow open={removing} onClose={() => setRemoving(false)} />
    </SecurityColumn>
  );
}

function ManagedSecurity() {
  const { wallet, proof, shell } = useSecurityDeps();
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const lockOn = wallet.embeddedLock !== null;

  const toggleLock = async (next: boolean) => {
    if (next) {
      shell.pushSheetPage('security/device-lock');
      return;
    }
    if (running.current) return;
    running.current = true;
    const release = shell.hold('security-device-lock');
    try {
      try {
        const result = await withProof(proof, 'device-lock', (given) => {
          setBusy(true);
          return wallet.removeEmbeddedLock(given);
        });
        if (!result.done) return;
        clearSixDigitPinMarker();
        shell.toast({ title: W.toastDeviceLockOff, variant: 'success' });
      } catch (error) {
        report(shell, error);
      }
    } finally {
      setBusy(false);
      release();
      running.current = false;
    }
  };

  return (
    <SecurityColumn name="security">
      <ListGroup variant="inset" surface="raised" footnote={W.managedFootnote}>
        {wallet.identity?.email ? (
          <ListRow kind="stacked" title={W.signedInAs} value={wallet.identity.email} />
        ) : null}
        <ListRow
          kind="toggle"
          title={W.deviceLock}
          sub={W.deviceLockSub}
          checked={lockOn}
          disabled={busy}
          onCheckedChange={(next) => void toggleLock(next)}
        />
      </ListGroup>
      {lockOn ? (
        <ListGroup variant="inset" surface="raised">
          <ListRow
            kind="action"
            icon={<Lock />}
            title={W.lockNow}
            onClick={() => {
              wallet.lockEmbedded();
              shell.toast({ title: W.toastLocked });
            }}
          />
        </ListGroup>
      ) : null}
    </SecurityColumn>
  );
}
