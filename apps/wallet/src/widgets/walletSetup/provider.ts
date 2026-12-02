'use client';

import { useMemo } from 'react';
import { generatePhrase } from '@/lib/wallet/v2/phrase';
import { isPasskeySupported } from '@/lib/wallet/v2/passkey';
import { useWallet } from '@/wallet/WalletProvider';

/** A browser wallet the user can connect (EIP-6963 announcement), without its provider object. */
export interface BrowserWalletChoice {
  readonly uuid: string;
  readonly name: string;
  readonly icon: string | null;
}

/**
 * The only adapter of the setup flows onto the wallet provider. It forwards calls; every vault, PIN and key
 * rule stays in the provider. Secrets pass through as arguments and are never kept here.
 */
export function useSetupProvider() {
  const wallet = useWallet();
  const {
    localAvailable,
    hasLocalWallet,
    localState,
    localIdleMinutes,
    embeddedLock,
    embeddedAvailable,
    injected,
    busy,
    generateLocalPhrase,
    createLocalWallet,
    restoreLocalWallet,
    importLocalKey,
    connectLocal,
    connectInjected,
  } = wallet;
  return useMemo(
    () => ({
      localAvailable,
      hasLocalWallet: hasLocalWallet || localState.hasWallet,
      idleMinutes: localIdleMinutes as number,
      /** The device already has a PIN (the embedded wallet's lock): a new wallet takes that PIN. */
      deviceLock: embeddedLock !== null,
      embeddedAvailable,
      busy,
      browserWallets: injected.map(
        (detail): BrowserWalletChoice => ({
          uuid: detail.info.uuid,
          name: detail.info.name,
          icon: detail.info.icon || null,
        })
      ),
      /**
       * A new phrase. With a wallet on the device the provider refuses to generate (it guards its create path),
       * so the replace path draws the phrase from the same phrase library and writes it through restore.
       */
      newPhrase: (words: 12 | 24, replacing: boolean): Promise<string> =>
        replacing ? Promise.resolve(generatePhrase(words)) : generateLocalPhrase(words),
      /** Writes a new phrase wallet; the replace path goes through restore with the provider's confirmations. */
      create: (phrase: string, pin: string, replace: boolean, confirmedLoss: boolean): Promise<void> =>
        replace ? restoreLocalWallet(phrase, pin, true, confirmedLoss) : createLocalWallet(phrase, pin),
      restore: (phrase: string, pin: string, replace: boolean, confirmedLoss: boolean): Promise<void> =>
        restoreLocalWallet(phrase, pin, replace, confirmedLoss),
      importKey: (key: string, pin: string, replace: boolean, confirmedLoss: boolean): Promise<void> =>
        importLocalKey(key, pin, replace, confirmedLoss),
      unlockExisting: (): Promise<void> => connectLocal(),
      connectBrowserWallet: async (uuid: string): Promise<void> => {
        await connectInjected(uuid);
      },
    }),
    [
      localAvailable,
      hasLocalWallet,
      localState.hasWallet,
      localIdleMinutes,
      embeddedLock,
      embeddedAvailable,
      busy,
      injected,
      generateLocalPhrase,
      createLocalWallet,
      restoreLocalWallet,
      importLocalKey,
      connectLocal,
      connectInjected,
    ]
  );
}

export type SetupProvider = ReturnType<typeof useSetupProvider>;

/** Whether this browser can keep a passkey for the wallet (decides the passkey step). */
export async function passkeySupported(): Promise<boolean> {
  if (typeof window === 'undefined') return false;
  try {
    return await isPasskeySupported({
      credentials: navigator.credentials,
      PublicKeyCredential: (window as { PublicKeyCredential?: Parameters<typeof isPasskeySupported>[0]['PublicKeyCredential'] })
        .PublicKeyCredential,
    });
  } catch {
    return false;
  }
}
