'use client';

import { useMemo } from 'react';
import { isPasskeySupported } from '@/lib/wallet/v2/passkey';
import { useWallet } from '@/wallet/WalletProvider';
import { isSignInMethodEnabled } from '@/wallet/sign-in-methods';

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
    accounts,
    mode,
    addPhraseAccount,
    addKeyAccount,
    renameAccount,
    addDerivedAccount,
    switchAccount,
    resetWithSecret,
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
      embeddedAvailable: embeddedAvailable && mode !== 'embedded' && isSignInMethodEnabled('email'),
      accounts,
      locked: localState.locked,
      addDerivedAccount,
      switchAccount,
      busy,
      browserWallets: injected.map((detail): BrowserWalletChoice => ({
        uuid: detail.info.uuid,
        name: detail.info.name,
        icon: detail.info.icon || null,
      })),
      newPhrase: generateLocalPhrase,
      create: (
        phrase: string,
        pin: string | undefined,
        replace: boolean,
        confirmedLoss: boolean
      ) =>
        replace
          ? resetWithSecret({ phrase }, pin!, confirmedLoss)
          : addPhraseAccount({ phrase }, pin),
      restore: (
        phrase: string,
        pin: string | undefined,
        replace: boolean,
        confirmedLoss: boolean
      ) =>
        replace
          ? resetWithSecret({ phrase }, pin!, confirmedLoss)
          : addPhraseAccount({ phrase }, pin),
      importKey: async (
        key: string,
        pin: string | undefined,
        replace: boolean,
        confirmedLoss: boolean,
        name?: string
      ) => {
        const accountName = name?.trim() || undefined;
        if (!replace) {
          return accountName === undefined
            ? addKeyAccount(key, pin)
            : addKeyAccount(key, pin, accountName);
        }
        const account = await resetWithSecret({ privateKey: key }, pin!, confirmedLoss);
        if (accountName === undefined) return account;
        await renameAccount(account.id, accountName);
        return { ...account, name: accountName };
      },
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
      accounts,
      mode,
      localState.locked,
      addPhraseAccount,
      addKeyAccount,
      renameAccount,
      addDerivedAccount,
      switchAccount,
      resetWithSecret,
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
      PublicKeyCredential: (
        window as {
          PublicKeyCredential?: Parameters<typeof isPasskeySupported>[0]['PublicKeyCredential'];
        }
      ).PublicKeyCredential,
    });
  } catch {
    return false;
  }
}
