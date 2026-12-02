import { useCallback, useSyncExternalStore } from 'react';
import type { WalletContextValue } from '@/wallet/WalletProvider';
import { isPasskeySupported } from '@/lib/wallet/v2/passkey';

export type ProviderGap = 'devicePasskeySupport';

export class ProviderGapError extends Error {
  readonly code = 'NOT_AVAILABLE' as const;

  constructor(readonly gap: ProviderGap) {
    super(`${gap} is not available yet`);
    this.name = 'ProviderGapError';
  }
}

export function isProviderGap(error: unknown): error is ProviderGapError {
  return error instanceof ProviderGapError;
}

/**
 * Whether this device and browser can create a passkey for the self-custody wallet (true), cannot (false).
 * Needed beside `localState.hasPasskey` so the Passkey switch is offered only where it can work.
 */
export async function devicePasskeySupport(): Promise<boolean> {
  if (typeof window === 'undefined') return false;
  return isPasskeySupported({
    credentials: navigator.credentials,
    PublicKeyCredential: (
      window as {
        PublicKeyCredential?: Parameters<typeof isPasskeySupported>[0]['PublicKeyCredential'];
      }
    ).PublicKeyCredential,
  });
}

const lockObservations = new Map<
  string,
  { on: boolean; source: WalletContextValue['embeddedLock'] }
>();
const lockListeners = new Set<() => void>();
const subscribeLock = (listener: () => void) => {
  lockListeners.add(listener);
  return () => {
    lockListeners.delete(listener);
  };
};

export function useDeviceLockState(
  wallet: Pick<WalletContextValue, 'address' | 'embeddedLock'>
): readonly [boolean, (on: boolean) => void] {
  const address = wallet.address;
  const read = () => {
    const observed = address ? lockObservations.get(address) : undefined;
    return observed && observed.source === wallet.embeddedLock
      ? observed.on
      : wallet.embeddedLock !== null;
  };
  const on = useSyncExternalStore(subscribeLock, read, () => wallet.embeddedLock !== null);
  const observe = useCallback(
    (next: boolean) => {
      if (!address) return;
      lockObservations.set(address, { on: next, source: wallet.embeddedLock });
      for (const listener of lockListeners) listener();
    },
    [address, wallet.embeddedLock]
  );
  return [on, observe];
}

export function devicePasskeyEnabled(
  wallet: Pick<WalletContextValue, 'hasLocalWallet' | 'localState'>
): boolean | null {
  return wallet.hasLocalWallet ? wallet.localState.hasPasskey : null;
}
