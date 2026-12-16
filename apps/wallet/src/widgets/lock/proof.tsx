'use client';

import { type ReactNode, useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { Fingerprint } from 'lucide-react';
import { cn } from '@/lib/cn';
import { Button, IconDisc, Sheet } from '@/components/ui';
import { Dialog } from '@/components/ui/overlay';
import { TYPE } from '@/components/ui/kit-styles';
import { VaultError, type VaultProof } from '@/lib/wallet/v2/vault';
import { useInterface } from '@/theme/interface';
import { useWallet } from '@/wallet/WalletProvider';
import { usePasskeySupport } from './hooks';
import { PinEntry } from './PinEntry';
import { MIN_PIN_LENGTH, MAX_PIN_LENGTH, canSubmit, pinShape } from './pin-input';
import { accountHasPasskey, existingPinLength } from './provider-gaps';
import { useLockWords } from './wording';

export type ProofReason =
  | 'reveal-phrase'
  | 'reveal-key'
  | 'change-pin'
  | 'add-passkey'
  | 'remove-passkey'
  | 'remove-wallet'
  | 'device-lock';

/** Options of a request: the error of the caller's last call with a proof, to ask again showing it. */
export interface ProofOptions {
  readonly previousError?: unknown;
}

/* ------------------------------------------------------------------ the one prompt at a time */

interface ProofRequest {
  readonly id: number;
  readonly reason: ProofReason;
  readonly previousError?: unknown;
  readonly opener: HTMLElement | null;
  readonly resolve: (proof: VaultProof | null) => void;
}

let hosts = 0;
let current: ProofRequest | null = null;
let sequence = 0;
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const snapshot = () => current;
const serverSnapshot = () => null;

/**
 * Asks for a proof. Resolves with the proof the person gave, or null when they cancel, when no prompt host
 * is mounted, or when another prompt is already open (one prompt at a time).
 */
export function requestProof(
  reason: ProofReason,
  options?: ProofOptions
): Promise<VaultProof | null> {
  if (hosts === 0 || current) return Promise.resolve(null);
  return new Promise((resolve) => {
    const opener =
      typeof document !== 'undefined' && document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    current = { id: ++sequence, reason, previousError: options?.previousError, opener, resolve };
    emit();
  });
}

function settle(id: number, proof: VaultProof | null) {
  const request = current;
  if (!request || request.id !== id) return;
  current = null;
  emit();
  request.resolve(proof);
  const opener = request.opener;
  if (opener && typeof window !== 'undefined')
    window.setTimeout(() => {
      if (opener.isConnected) opener.focus({ preventScroll: true });
    }, 0);
}

/** For cases: drop an open request and every host count. */
export function resetProofForTests() {
  const request = current;
  current = null;
  hosts = 0;
  request?.resolve(null);
  emit();
}

/**
 * The function a protected action calls before it calls the provider with a proof. The proof is checked by
 * that call: a wrong PIN comes back from it as `VaultError` `PIN_REFUSED` (or `PIN_WAITING`); ask again with
 * `{ previousError }` and the prompt shows that state in place.
 */
export function useProof(): (
  reason: ProofReason,
  options?: ProofOptions
) => Promise<VaultProof | null> {
  return useCallback(
    (reason: ProofReason, options?: ProofOptions) => requestProof(reason, options),
    []
  );
}

/* ------------------------------------------------------------------ the host */

/** Mounted once by the shell: draws the proof prompt (a sheet on a phone, a 420 dialog on the desktop). */
export function ProofHost(): JSX.Element {
  useEffect(() => {
    hosts += 1;
    return () => {
      hosts -= 1;
      if (hosts === 0 && current) settle(current.id, null);
    };
  }, []);
  const request = useSyncExternalStore(subscribe, snapshot, serverSnapshot);
  return <>{request && <ProofPrompt key={request.id} request={request} />}</>;
}

function errorCode(error: unknown): string | null {
  if (error instanceof VaultError) return error.code;
  if (error && typeof error === 'object' && 'code' in error && typeof error.code === 'string')
    return error.code;
  return null;
}

function ProofPrompt({ request }: { request: ProofRequest }) {
  const words = useLockWords();
  const W = words.proof;
  const ui = useInterface();
  const desktop = ui === 'desktop';
  const wallet = useWallet();
  const { localState, refreshLocalState } = wallet;
  const supported = usePasskeySupport();
  const hasPasskey = accountHasPasskey(wallet, wallet.mode === 'embedded' ? 'embedded' : 'local');
  const passkeyAvailable = hasPasskey && supported === true;
  const previous = errorCode(request.previousError);
  const pinError = previous === 'PIN_REFUSED' || previous === 'PIN_WAITING';
  const [method, setMethod] = useState<'passkey' | 'pin' | null>(pinError ? 'pin' : null);
  const [pin, setPin] = useState('');
  const [error, setError] = useState<'wrong' | 'failed' | null>(
    previous === 'PIN_REFUSED'
      ? 'wrong'
      : previous && previous !== 'CANCELLED' && !pinError
        ? 'failed'
        : null
  );
  const known = existingPinLength(wallet);
  const length = known ?? MAX_PIN_LENGTH;
  const minLength = known ?? MIN_PIN_LENGTH;
  const shape = pinShape(length, minLength);

  // The wait comes from the provider: read its state once when the prompt opens.
  useEffect(() => {
    void refreshLocalState().catch(() => {});
  }, [refreshLocalState]);

  // Passkey first where the device has one, else the PIN from the start.
  const chosen = method ?? (passkeyAvailable ? 'passkey' : 'pin');

  const close = () => settle(request.id, null);
  const givePin = (value: string) => {
    setPin('');
    settle(request.id, { kind: 'pin', pin: value });
  };
  const givePasskey = () => settle(request.id, { kind: 'passkey' });

  const reason = W.reasons[request.reason];
  let body: ReactNode = null;
  let footer: ReactNode = null;

  if (chosen === 'passkey') {
    body = (
      <div className="flex flex-col items-center text-center" data-part="proof-passkey">
        <IconDisc size={56}>
          <Fingerprint className="size-8" />
        </IconDisc>
        <p className={cn('mt-4 text-pax-secondary', TYPE.callout)}>{reason}</p>
      </div>
    );
    footer = (
      <div className="flex w-full flex-col gap-2 desktop:flex-row-reverse desktop:justify-start">
        <Button size={desktop ? 'inline' : 'block'} onClick={givePasskey} data-part="proof-approve">
          {W.confirmPasskey}
        </Button>
        <Button variant="text" size={desktop ? 'inline' : 'block'} onClick={() => setMethod('pin')}>
          {W.usePin}
        </Button>
      </div>
    );
  } else if (chosen === 'pin') {
    body = (
      <div className="flex flex-col items-center text-center" data-part="proof-pin">
        <p className={cn('text-pax-secondary', TYPE.callout)}>{reason}</p>
        <PinEntry
          className="mt-6"
          value={pin}
          onChange={(next) => {
            setPin(next);
            if (error) setError(null);
          }}
          onComplete={givePin}
          length={length}
          minLength={minLength}
          label={W.enterDigits}
          error={error && words.pin[error]}
          submitControl={!desktop}
          waitSeconds={localState.waitSeconds}
          passkey={
            passkeyAvailable
              ? { label: W.usePasskey, onPress: () => setMethod('passkey') }
              : undefined
          }
          autoFocus
        />
      </div>
    );
    // On the desktop (and wherever the keypad is hidden) the confirm control is the main button of the footer.
    footer = desktop ? (
      <div className="flex w-full justify-end gap-2">
        <Button variant="secondary" onClick={close}>
          {W.cancel}
        </Button>
        <Button
          onClick={() => canSubmit(pin, shape) && givePin(pin)}
          disabled={!canSubmit(pin, shape) || localState.waitSeconds > 0}
          data-part="proof-approve"
        >
          {canSubmit(pin, shape) ? W.confirm : W.enterDigits}
        </Button>
      </div>
    ) : null;
  }

  if (desktop) {
    return (
      <Dialog
        open
        onClose={close}
        title={W.title}
        width={420}
        footer={footer}
        labels={{ close: W.close }}
      >
        <div data-view="proof" className="flex flex-col">
          {body}
        </div>
      </Dialog>
    );
  }
  return (
    <Sheet open onClose={close} title={W.title} closeLabel={W.close} footer={footer ?? undefined}>
      <div data-view="proof" className="flex flex-col pb-2">
        {body}
      </div>
    </Sheet>
  );
}
