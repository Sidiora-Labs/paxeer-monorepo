'use client';

import { useEffect, useRef, useState } from 'react';
import { ExternalLink, KeyRound, Lock, ScrollText, Timer, Trash2 } from 'lucide-react';
import { Button, ListGroup, ListRow, Notice } from '@/components/ui';
import { useLocale } from '@/providers/LocaleProvider';
import { useSecurityDeps } from './deps';
import { reportFailure as report } from './errors';
import { clearSixDigitPinMarker } from '@/widgets/lock';
import { SecurityColumn } from './parts';
import { withProof } from './proof-retry';
import { devicePasskeyEnabled, devicePasskeySupport, useDeviceLockState } from './provider-gaps';
import { RemoveWalletFlow } from './RemoveWalletFlow';
import { useSecurityWording } from './wording';
import { useNativeMessages } from '@/lib/locale/native-messages';
import { codeOf } from './errors';

export type PasskeySupport = 'checking' | 'yes' | 'no' | 'not-available';

/** Inspect the injected facade before importing any native implementation. */
export function nativeShellPresent(): boolean {
  if (typeof window === 'undefined') return false;
  const capacitor = window.Capacitor;
  return Boolean(
    capacitor?.Plugins?.PaxeerNative &&
      capacitor.isNativePlatform?.() !== false &&
      (!capacitor.getPlatform || capacitor.getPlatform() === 'android')
  );
}

export function BiometricRow() {
  const W = useNativeMessages();
  const { wallet, proof, shell } = useSecurityDeps();
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const toggle = async (next: boolean) => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    const release = shell.hold('security-biometric');
    try {
      const result = await withProof(proof, 'device-lock', async (given) => {
        if (!nativeShellPresent()) throw new Error('Biometric unlock is unavailable');
        const native = await import('@/lib/native');
        const plugin = native.getNativeBridge();
        if (!plugin) throw new Error('Biometric unlock is unavailable');
        if (next) await native.addBiometricSlot(plugin, wallet, given, W.reason);
        else await native.removeBiometricSlot(plugin, wallet, given);
      });
      if (result.done) shell.toast({ title: next ? W.enabled : W.disabled, variant: 'success' });
    } catch (error) {
      const code = codeOf(error);
      if (code !== 'AUTH_CANCELLED')
        shell.toast({
          title:
            code === 'AUTH_UNAVAILABLE' || code === 'KEY_INVALIDATED' || code === 'KEY_NOT_FOUND'
              ? W.unavailable
              : W.failed,
          variant: 'destructive',
        });
    } finally {
      setBusy(false);
      running.current = false;
      release();
    }
  };
  return (
    <div data-settings-row="biometric">
      <ListRow
        kind="toggle"
        title={W.title}
        sub={W.description}
        checked={wallet.localExternalSecretEnabled === true}
        disabled={busy}
        onCheckedChange={(next) => void toggle(next)}
      />
    </div>
  );
}

function DeviceUnlockRow() {
  const [native, setNative] = useState<boolean | null>(null);
  useEffect(() => {
    setNative(nativeShellPresent());
  }, []);
  if (native === null) return null;
  return native ? <BiometricRow /> : <PasskeyRow />;
}

/** Reads the browser capability before offering passkey enrollment. */
export function usePasskeySupport(): PasskeySupport {
  const [support, setSupport] = useState<PasskeySupport>('checking');
  useEffect(() => {
    let live = true;
    devicePasskeySupport().then(
      (yes) => live && setSupport(yes ? 'yes' : 'no'),
      () => live && setSupport('not-available')
    );
    return () => {
      live = false;
    };
  }, []);
  return support;
}

/** The Security page: rows by custody mode; every protected step asks the proof first. */
export function SecurityPage() {
  const W = useSecurityWording();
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

export function PasskeyRow() {
  const W = useSecurityWording();
  const { wallet, proof, shell } = useSecurityDeps();
  const support = usePasskeySupport();
  const [passkeyBusy, setPasskeyBusy] = useState(false);
  const [passkeyRefused, setPasskeyRefused] = useState(false);
  const [observed, setObserved] = useState<boolean | null>(null);
  const running = useRef(false);
  const hasPasskey = devicePasskeyEnabled(wallet) ?? observed;
  const unavailable = support === 'no';
  const failed = support === 'not-available' || passkeyRefused;

  const togglePasskey = async (next: boolean) => {
    if (running.current) return;
    running.current = true;
    setPasskeyBusy(true);
    const release = shell.hold('security-passkey');
    try {
      const result = await withProof(proof, next ? 'add-passkey' : 'remove-passkey', (given) =>
        next ? wallet.addLocalPasskey(given) : wallet.removeLocalPasskey(given)
      );
      if (!result.done) return;
      setObserved(next);
      setPasskeyRefused(false);
      shell.toast({
        title: next ? W.toastPasskeyAdded : W.toastPasskeyRemoved,
        variant: 'success',
      });
    } catch (error) {
      if (report(shell, error, undefined, W) === 'unavailable') setPasskeyRefused(true);
    } finally {
      setPasskeyBusy(false);
      release();
      running.current = false;
    }
  };

  if (hasPasskey === null && !unavailable && !failed) {
    return (
      <div data-settings-row="passkey">
        <ListRow kind="value" title={W.passkey} value="—" />
        <p className="px-4 text-footnote text-pax-secondary">{W.passkeyUnknown}</p>
        <div className="flex flex-wrap gap-2 p-4">
          <Button
            variant="secondary"
            disabled={passkeyBusy || support === 'checking'}
            onClick={() => void togglePasskey(true)}
          >
            {W.addPasskey}
          </Button>
          <Button
            variant="secondary"
            disabled={passkeyBusy}
            onClick={() => void togglePasskey(false)}
          >
            {W.removePasskey}
          </Button>
        </div>
      </div>
    );
  }
  return (
    <div data-settings-row="passkey">
      <ListRow
        kind="toggle"
        title={W.passkey}
        sub={
          failed ? W.supportUnavailable : unavailable && !hasPasskey ? W.notAvailable : W.passkeySub
        }
        checked={hasPasskey === true}
        disabled={passkeyBusy || (!hasPasskey && (support === 'checking' || unavailable || failed))}
        onCheckedChange={(next) => void togglePasskey(next)}
      />
    </div>
  );
}

export function LocalLockRows() {
  const W = useSecurityWording();
  const { wallet, shell } = useSecurityDeps();
  return (
    <ListGroup variant="inset" surface="raised">
      <DeviceUnlockRow />
      <div data-settings-row="pin">
        <ListRow
          kind="nav"
          icon={<KeyRound />}
          title={W.changePin}
          onClick={() => shell.pushSheetPage('security/change-pin')}
        />
      </div>
      <div data-settings-row="auto-lock">
        <ListRow
          kind="nav"
          icon={<Timer />}
          title={W.autoLock}
          value={W.minutes(wallet.localIdleMinutes)}
          onClick={() => shell.pushSheetPage('security/auto-lock')}
        />
      </div>
    </ListGroup>
  );
}

function ExplorerRow() {
  const { t } = useLocale();
  const { wallet, shell } = useSecurityDeps();
  const address = wallet.activeAccount?.address || wallet.address;
  if (!address) return null;
  return (
    <ListGroup variant="inset" surface="raised">
      <div data-settings-row="explorer">
        <ListRow
          kind="nav"
          icon={<ExternalLink />}
          title={t.settings.viewOnExplorer}
          onClick={() => shell.openExplorer(`/address/${address}`)}
        />
      </div>
    </ListGroup>
  );
}

function LocalSecurity() {
  const W = useSecurityWording();
  const { wallet, shell } = useSecurityDeps();
  const [removing, setRemoving] = useState(false);
  const phraseKind = wallet.localState.kind !== 'single-key';
  return (
    <SecurityColumn name="security">
      <LocalLockRows />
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
          onClick={() =>
            shell.pushSheetPage(phraseKind ? 'security/recovery-phrase' : 'security/private-key')
          }
        />
      </ListGroup>
      <ListGroup variant="inset" surface="raised">
        <div data-settings-row="remove-wallet">
          <ListRow
            kind="destructive"
            icon={<Trash2 />}
            title={W.removeWallet}
            onClick={() => setRemoving(true)}
          />
        </div>
      </ListGroup>
      <ExplorerRow />
      <RemoveWalletFlow open={removing} onClose={() => setRemoving(false)} />
    </SecurityColumn>
  );
}

function ManagedSecurity() {
  const W = useSecurityWording();
  const { wallet, proof, shell } = useSecurityDeps();
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const [lockOn, observeLock] = useDeviceLockState(wallet);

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
        observeLock(false);
        clearSixDigitPinMarker();
        shell.toast({ title: W.toastDeviceLockOff, variant: 'success' });
      } catch (error) {
        report(shell, error, undefined, W);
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
          <PasskeyRow />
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
      <ExplorerRow />
    </SecurityColumn>
  );
}
