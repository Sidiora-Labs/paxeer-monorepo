/**
 * Calls the lock views need and the wallet provider does not offer yet. Each one throws
 * `ProviderGapError`; the views catch it and fall back to the form the provider does support (the entry of
 * a PIN of 6 to 12 digits, no count of tries, the proof checked by the caller's own call). Nothing here
 * stores, derives or checks a secret.
 */
import type { VaultProof } from '@/lib/wallet/v2/vault';
import type { WalletContextValue } from '@/wallet/WalletProvider';
import { hasSixDigitPinMarker } from './pin-marker';

export type ProviderGap = 'stored-pin-length' | 'pin-attempts-remaining' | 'check-proof';

export class ProviderGapError extends Error {
  constructor(readonly gap: ProviderGap) {
    super(`not available on this device yet: ${gap}`);
    this.name = 'ProviderGapError';
  }
}

export function isProviderGap(error: unknown): error is ProviderGapError {
  return error instanceof ProviderGapError;
}

/** The number of digits of the PIN the device's lock was set with (6 to 12), without the PIN. */
export function storedPinLength(): number {
  throw new ProviderGapError('stored-pin-length');
}

/** How many wrong PINs are left before the provider makes the person wait. */
export function pinAttemptsRemaining(): number {
  throw new ProviderGapError('pin-attempts-remaining');
}

/** Checks a proof against the device's lock without any other operation (wrong PIN shown in place). */
export async function checkProof(_proof: VaultProof): Promise<void> {
  throw new ProviderGapError('check-proof');
}

/** The provider's stored format selects six-digit completion or an explicit submit of 6 to 12 digits. */
export function existingPinLength(wallet?: Pick<WalletContextValue, 'pinFormat'>): number | null {
  return (wallet ? wallet.pinFormat() === 'six' : hasSixDigitPinMarker()) ? 6 : null;
}

export function accountHasPasskey(
  wallet: Pick<WalletContextValue, 'localState'> & {
    readonly embeddedLock:
      | (NonNullable<WalletContextValue['embeddedLock']> & { readonly hasPasskey?: boolean })
      | null;
  },
  custody: 'local' | 'embedded'
): boolean {
  if (custody === 'local') return wallet.localState.hasPasskey;
  const lock = wallet.embeddedLock;
  return lock !== null && 'hasPasskey' in lock && lock.hasPasskey === true;
}

/** Tries left, or null while the provider gives no count. */
export function attemptsLeft(): number | null {
  try {
    return pinAttemptsRemaining();
  } catch (error) {
    if (isProviderGap(error)) return null;
    throw error;
  }
}
