'use client';

import { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import { Fingerprint } from 'lucide-react';
import { cn } from '@/lib/cn';
import { ActionSheet, Avatar, Button, Dialog, IconDisc } from '@/components/ui';
import { getAvatarPath } from '@/lib/avatar';
import { KitAvatar } from '@/widgets/shell/kit';
import { TYPE } from '@/components/ui/kit-styles';
import { VaultError } from '@/lib/wallet/v2/vault';
import { useInterface } from '@/theme/interface';
import { useWallet, useWalletState } from '@/wallet/WalletProvider';
import { usePasskeySupport } from './hooks';
import { PinEntry } from './PinEntry';
import { MAX_PIN_LENGTH, MIN_PIN_LENGTH } from './pin-input';
import { accountHasPasskey, existingPinLength } from './provider-gaps';
import { LOCK_WORDS, useLockWords } from './wording';

/** Loaded on the Forgot PIN path only (setup imports the shell; a static import would close a cycle). */
const WalletSetup = lazy(() =>
  import('@/widgets/walletSetup').then((module) => ({ default: module.WalletSetup }))
);
const Onboarding = lazy(() =>
  import('@/components/onboarding/Onboarding').then((module) => ({ default: module.Onboarding }))
);

const PASSKEY_TRIES = 3;
type PinFeedback = 'wrong' | 'failed';
type PasskeyFeedback = 'passkeyUnavailable' | 'passkeyFallback' | 'passkeyFailed' | 'passkeyError';

function codeOf(error: unknown): string | null {
  if (error instanceof VaultError) return error.code;
  if (error && typeof error === 'object' && 'code' in error && typeof error.code === 'string')
    return error.code;
  return null;
}

function passkeyFeedback(error: unknown, previousFailures: number) {
  const code = codeOf(error);
  if (code === 'CANCELLED')
    return { method: 'passkey', line: null, failures: previousFailures } as const;
  if (code === 'UNAVAILABLE' || code === 'PRF_UNAVAILABLE' || code === 'PASSKEY_MISSING') {
    return { method: 'pin', line: 'passkeyUnavailable', failures: previousFailures } as const;
  }
  const failures = previousFailures + 1;
  return failures >= PASSKEY_TRIES
    ? ({ method: 'pin', line: 'passkeyFallback', failures } as const)
    : ({
        method: 'passkey',
        line: code === 'REFUSED' ? 'passkeyFailed' : 'passkeyError',
        failures,
      } as const);
}

export function passkeyFailure(error: unknown, previousFailures: number, W = LOCK_WORDS.lock) {
  const feedback = passkeyFeedback(error, previousFailures);
  return { ...feedback, line: feedback.line === null ? null : W[feedback.line] };
}

/**
 * The content of the lock: who is locked, the PIN entry or the passkey prompt, and the way out (Forgot PIN
 * for a wallet of this device, Sign in again for an embedded wallet). It asks the provider and shows what the
 * provider answers; it decides no wait and counts no attempt of the PIN.
 */
export function LockScreen({
  custody,
  onAttempt,
  onNavigate,
}: {
  custody: 'local' | 'embedded';
  /** The gate keeps the lock up while an attempt of this screen runs. */
  onAttempt(running: boolean): void;
  onNavigate?(running: boolean): void;
}): JSX.Element {
  const words = useLockWords();
  const W = words.lock;
  const P = words.pin;
  const desktop = useInterface() === 'desktop';
  const wallet = useWallet();
  const { activeAccount } = useWalletState();
  const { localState, refreshLocalState } = wallet;
  const supported = usePasskeySupport();
  const hasPasskey = accountHasPasskey(wallet, custody);
  const passkeyAvailable = hasPasskey && supported === true;

  const [method, setMethod] = useState<'pin' | 'passkey' | null>(null);
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<PinFeedback | PasskeyFeedback | null>(null);
  const [passkeyLine, setPasskeyLine] = useState<PasskeyFeedback | null>(null);
  const [passkeyFailures, setPasskeyFailures] = useState(0);
  const [forgot, setForgot] = useState(false);
  const [reset, setReset] = useState<'restore' | 'import' | null>(null);
  const [signInAgain, setSignInAgain] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [accountError, setAccountError] = useState(false);
  const [accounts, setAccounts] = useState(false);
  const [accountStep, setAccountStep] = useState<'welcome' | 'embedded-signin' | null>(null);
  const [remove, setRemove] = useState<'confirm' | 'pin' | null>(null);
  const [removePin, setRemovePin] = useState('');
  const [removeError, setRemoveError] = useState<'wrong' | 'removeFailed' | null>(null);
  const [removing, setRemoving] = useState(false);
  const live = useRef(true);

  useEffect(() => {
    live.current = true;
    void refreshLocalState().catch(() => {});
    return () => {
      live.current = false;
    };
  }, [refreshLocalState]);

  // The restore or import of Forgot PIN passes through a signed-out status: the lock stays up around it.
  useEffect(() => {
    if (!reset) return;
    onAttempt(true);
    return () => onAttempt(false);
  }, [onAttempt, reset]);

  const chosen = method ?? 'pin';
  const chooseAccount = (step: 'welcome' | 'embedded-signin' | null) => {
    setPin('');
    onNavigate?.(step !== null);
    setAccountStep(step);
  };

  const signInWithEmail = async () => {
    setLeaving(true);
    setAccountError(false);
    onNavigate?.(true);
    try {
      if (wallet.embeddedLock !== null) await wallet.forgetEmbeddedSession();
      if (live.current) chooseAccount('embedded-signin');
    } catch {
      if (live.current) setAccountError(true);
      onNavigate?.(false);
    } finally {
      if (live.current) setLeaving(false);
    }
  };

  const returnToLock = async () => {
    setLeaving(true);
    setAccountError(false);
    try {
      if (wallet.hasLocalWallet && wallet.status !== 'locked') await wallet.connectLocal();
      if (live.current) chooseAccount(null);
    } catch {
      if (live.current) setAccountError(true);
    } finally {
      if (live.current) setLeaving(false);
    }
  };

  const unlockPin = useCallback(
    async (value: string) => {
      setBusy(true);
      setError(null);
      onAttempt(true);
      try {
        if (custody === 'local') await wallet.unlockLocalPin(value);
        else await wallet.unlockEmbeddedPin(value);
      } catch (caught) {
        if (!live.current) return;
        const code = codeOf(caught);
        try {
          await refreshLocalState();
        } catch {
          if (live.current) setError('failed');
          return;
        }
        if (!live.current) return;
        if (code === 'PIN_REFUSED') setError('wrong');
        else if (code !== 'PIN_WAITING') setError('failed');
      } finally {
        if (live.current) {
          setPin('');
          setBusy(false);
        }
        onAttempt(false);
      }
    },
    [custody, onAttempt, refreshLocalState, wallet]
  );

  const unlockPasskey = useCallback(async () => {
    setBusy(true);
    setPasskeyLine(null);
    onAttempt(true);
    try {
      if (custody === 'local') await wallet.unlockLocalPasskey();
      else await wallet.unlockEmbeddedPasskey();
    } catch (caught) {
      if (!live.current) return;
      const feedback = passkeyFeedback(caught, passkeyFailures);
      setPasskeyFailures(feedback.failures);
      setMethod(feedback.method);
      if (feedback.method === 'pin') setError(feedback.line);
      else setPasskeyLine(feedback.line);
    } finally {
      if (live.current) setBusy(false);
      onAttempt(false);
    }
  }, [custody, onAttempt, passkeyFailures, wallet]);

  const known = existingPinLength(wallet);
  const name = activeAccount?.name ?? null;
  const address = activeAccount?.address ?? '';

  if (accountStep !== null) {
    return (
      <div data-view="lock-account" className="min-h-dvh bg-pax-page">
        {(wallet.status === 'locked' || wallet.hasLocalWallet) && (
          <Button variant="text" size="block" loading={leaving} onClick={() => void returnToLock()}>
            {W.returnToLock}
          </Button>
        )}
        {accountError && (
          <p role="alert" className="text-footnote text-pax-danger">
            {W.accountFailed}
          </p>
        )}
        <Suspense
          fallback={
            <p role="status" className="p-4 text-body text-pax-secondary">
              {W.unlocking}
            </p>
          }
        >
          <Onboarding initialStep={accountStep} />
        </Suspense>
      </div>
    );
  }

  if (reset) {
    return (
      <div
        data-view="lock"
        data-method="recovery"
        className="min-h-dvh bg-pax-page [&_[data-setup-host]]:min-h-0 [&_[data-setup-host]]:bg-transparent [&_[data-setup-host]>div.hidden]:hidden [&_[data-setup-host]>div.contents]:desktop:pt-8 [&_[data-setup-host]>div.contents]:desktop:pb-0"
      >
        <Suspense
          fallback={
            <p role="status" className="text-body text-pax-secondary">
              {W.unlocking}
            </p>
          }
        >
          <WalletSetup
            flow={reset}
            host="first-run"
            replace
            onDone={() => setReset(null)}
            onCancel={() => setReset(null)}
          />
        </Suspense>
      </div>
    );
  }

  const exit =
    custody === 'local' ? (
      <button
        type="button"
        data-part="lock-forgot"
        onClick={() => setForgot(true)}
        disabled={busy}
        className={cn('min-h-hit self-center px-4 text-pax-action-text', TYPE.body)}
      >
        {W.forgotPin}
      </button>
    ) : (
      <button
        type="button"
        data-part="lock-sign-in-again"
        onClick={() => setSignInAgain(true)}
        disabled={busy}
        className={cn('min-h-hit self-center px-4 text-pax-action-text', TYPE.body)}
      >
        {W.signInAgain}
      </button>
    );

  const who = (
    <div className="flex flex-col items-center gap-3">
      {address ? (
        <KitAvatar size={desktop ? 64 : 40} name={name ?? ''} src={getAvatarPath(address)} />
      ) : (
        // No address known while locked: the brand mark fills the disc.
        <Avatar
          size={desktop ? 64 : 40}
          art={
            <img src="/wallet/paxport_wallet.png" alt="" className="h-full w-full object-contain" />
          }
        />
      )}
      {name && <p className={cn('max-w-full truncate text-pax-secondary', TYPE.callout)}>{name}</p>}
    </div>
  );

  let body: JSX.Element | null = null;
  if (chosen === 'passkey') {
    body = (
      <div data-part="lock-passkey" className="flex flex-1 flex-col items-center text-center">
        <h1 className={cn('mt-6 text-pax-strong', TYPE.title2)}>{W.passkeyTitle}</h1>
        <IconDisc size={80} className="mt-8">
          <Fingerprint className="size-10" aria-hidden="true" />
        </IconDisc>
        <p
          aria-live="assertive"
          data-part="pin-line"
          className={cn('mt-4 flex min-h-5 items-center text-pax-warning', TYPE.footnote)}
        >
          {passkeyLine && W[passkeyLine]}
        </p>
        <div className="mt-auto flex w-full flex-col gap-2 pt-8 desktop:mt-6 desktop:pt-0">
          <Button
            size="block"
            onClick={() => void unlockPasskey()}
            loading={busy}
            busyLabel={W.unlocking}
          >
            {W.unlockWithPasskey}
          </Button>
          <Button
            variant="text"
            size="block"
            disabled={busy}
            onClick={() => {
              setPasskeyLine(null);
              setMethod('pin');
            }}
          >
            {W.usePin}
          </Button>
        </div>
      </div>
    );
  } else if (chosen === 'pin') {
    body = (
      <div data-part="lock-pin" className="flex flex-1 flex-col items-center text-center">
        <h1 className={cn('mt-6 text-pax-strong', TYPE.title2)}>{W.enterPin}</h1>
        <PinEntry
          className="mt-8 flex-1 desktop:flex-none"
          value={pin}
          onChange={(next) => {
            setPin(next);
            if (error) setError(null);
          }}
          onComplete={(value) => void unlockPin(value)}
          length={known ?? MAX_PIN_LENGTH}
          minLength={known ?? MIN_PIN_LENGTH}
          label={W.enterPin}
          submitLabel={W.unlock}
          error={error && (error === 'wrong' || error === 'failed' ? P[error] : W[error])}
          busy={busy}
          busyText={P.checking}
          waitSeconds={localState.waitSeconds}
          onWaitEnd={() => void refreshLocalState().catch(() => {})}
          passkey={
            passkeyAvailable
              ? {
                  label: W.usePasskey,
                  onPress: () => {
                    setError(null);
                    setMethod('passkey');
                    void unlockPasskey();
                  },
                }
              : undefined
          }
          autoFocus
        />
      </div>
    );
  }

  return (
    <div
      data-view="lock"
      data-method={chosen ?? 'loading'}
      className={cn(
        'flex min-h-dvh w-full flex-col bg-pax-page',
        desktop
          ? 'items-center justify-center px-gutter py-8'
          : 'px-gutter pb-[max(var(--space-4),var(--safe-area-bottom))] pt-[var(--safe-area-top)]'
      )}
    >
      <div
        className={cn(
          'flex w-full flex-1 flex-col',
          desktop && 'max-w-form-narrow flex-none rounded-card bg-pax-card p-6'
        )}
      >
        <p
          className={cn(
            'flex h-header items-center justify-center text-pax-secondary',
            TYPE.footnote
          )}
        >
          {W.brand}
        </p>
        {who}
        {body}
        <div className="mt-2 flex flex-col">
          {exit}
          <Button
            variant="text"
            size="block"
            disabled={busy || leaving}
            onClick={() => setAccounts(true)}
          >
            {W.useAnotherAccount}
          </Button>
          {accountError && (
            <p role="alert" className="text-footnote text-pax-danger">
              {W.accountFailed}
            </p>
          )}
        </div>
      </div>

      <ActionSheet
        open={accounts}
        onClose={() => setAccounts(false)}
        title={W.useAnotherAccount}
        cancelLabel={W.cancel}
        actions={[
          { label: W.signInWithEmail, onSelect: () => void signInWithEmail() },
          { label: W.useAnotherWallet, onSelect: () => chooseAccount('welcome') },
          ...(wallet.hasLocalWallet || localState.hasWallet
            ? [
                {
                  label: W.removeWallet,
                  destructive: true,
                  onSelect: () => {
                    setRemoveError(null);
                    setRemove('confirm');
                  },
                },
              ]
            : []),
        ]}
      />

      <Dialog
        open={remove !== null}
        onClose={() => {
          if (!removing) {
            setRemove(null);
            setRemovePin('');
          }
        }}
        title={remove === 'pin' ? W.removePin : W.removeTitle}
        description={W.removeBody}
        variant={desktop ? 'dialog' : 'sheet'}
        closeLabel={words.proof.close}
        closeDisabled={removing}
      >
        <div className="mt-6 flex flex-col gap-2">
          {remove === 'pin' && (
            <PinEntry
              value={removePin}
              onChange={(value) => {
                setRemovePin(value);
                setRemoveError(null);
              }}
              length={known ?? MAX_PIN_LENGTH}
              minLength={known ?? MIN_PIN_LENGTH}
              label={W.removePin}
              error={removeError && (removeError === 'wrong' ? P.wrong : W.removeFailed)}
              busy={removing}
              busyText={W.removing}
              submitLabel={W.removeConfirm}
              waitSeconds={localState.waitSeconds}
              onComplete={(value) => {
                if (removing) return;
                setRemoving(true);
                onAttempt(true);
                void wallet
                  .removeLocalWallet({ kind: 'pin', pin: value })
                  .then(() => {
                    if (!live.current) return;
                    setRemove(null);
                    chooseAccount('welcome');
                  })
                  .catch(async (cause: unknown) => {
                    try {
                      await refreshLocalState();
                    } catch {
                      if (live.current) setRemoveError('removeFailed');
                      return;
                    }
                    if (live.current)
                      setRemoveError(
                        codeOf(cause) === 'PIN_REFUSED'
                          ? 'wrong'
                          : codeOf(cause) === 'PIN_WAITING'
                            ? null
                            : 'removeFailed'
                      );
                  })
                  .finally(() => {
                    if (live.current) {
                      setRemoving(false);
                      setRemovePin('');
                    }
                    onAttempt(false);
                  });
              }}
              autoFocus
            />
          )}
          <Button
            variant="text"
            size="block"
            disabled={removing}
            onClick={() => {
              setRemove(null);
              setRemovePin('');
            }}
          >
            {W.cancel}
          </Button>
          {remove === 'confirm' && (
            <Button variant="danger" size="block" onClick={() => setRemove('pin')}>
              {W.removeConfirm}
            </Button>
          )}
        </div>
      </Dialog>

      <ActionSheet
        open={forgot}
        onClose={() => setForgot(false)}
        title={W.forgotTitle}
        cancelLabel={W.cancel}
        actions={[
          localState.kind === 'single-key'
            ? { label: W.importKey, onSelect: () => (setForgot(false), setReset('import')) }
            : { label: W.restorePhrase, onSelect: () => (setForgot(false), setReset('restore')) },
        ]}
      />

      {/* The confirm opens above the lock: the kit's dialog and sheet take the top layer after the lock's own; the
          overlay dialogs sit below the lock's layer and would stay hidden. */}
      <Dialog
        variant={desktop ? 'dialog' : 'sheet'}
        open={signInAgain}
        onClose={() => setSignInAgain(false)}
        title={W.signInAgainTitle}
        description={W.signInAgainBody}
        closeLabel={words.proof.close}
        closeDisabled={leaving}
      >
        <div className="mt-6 flex flex-col gap-2">
          <Button
            size="block"
            loading={leaving}
            data-part="lock-sign-in-again-confirm"
            onClick={() => {
              setLeaving(true);
              setAccountError(false);
              void wallet
                .forgetEmbeddedSession()
                .catch(() => {
                  if (live.current) setAccountError(true);
                })
                .finally(() => {
                  if (!live.current) return;
                  setLeaving(false);
                  setSignInAgain(false);
                });
            }}
          >
            {W.signInAgain}
          </Button>
          <Button
            variant="text"
            size="block"
            disabled={leaving}
            onClick={() => setSignInAgain(false)}
          >
            {W.cancel}
          </Button>
        </div>
      </Dialog>
    </div>
  );
}
