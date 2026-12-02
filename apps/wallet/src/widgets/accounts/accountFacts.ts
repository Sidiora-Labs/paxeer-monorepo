'use client';

/**
 * Facts of the active account shared by the accounts sheet, Account details and the
 * Settings profile row: name, address, custody word, avatar art, copy and sign out.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { getAvatarPath } from '@/lib/avatar';
import { resetStorageForLifecycle } from '@/platform/storage/registry';
import { useWalletState } from '@/providers/WalletProvider';
import { useWallet } from '@/wallet/WalletProvider';
import { clearAccountsPalette, usePaletteAccount } from './paletteAccount';
import { W } from './wording';

/** Address in rows: first 6 + "…" + last 4. */
export function addressInRows(address: string): string {
  return address.length > 11 ? `${address.slice(0, 6)}\u2026${address.slice(-4)}` : address;
}

/** Address short form: first 8 + "…" + last 6. */
export function addressShort(address: string): string {
  return address.length > 15 ? `${address.slice(0, 8)}\u2026${address.slice(-6)}` : address;
}

/** How long a copy control shows its check. */
export const COPIED_TICK_MS = 1200;

export function custodyWord(mode: string | null, browserWalletName?: string | null): string {
  if (mode === 'embedded') return 'Managed';
  if (mode === 'local') return 'Self-custody';
  return browserWalletName || 'Browser wallet';
}

export interface AccountFacts {
  ready: boolean;
  loading: boolean;
  name: string;
  address: string;
  custody: string;
  avatarSrc: string;
  mode: string | null;
  email: string | null;
}

export function useAccountFacts(): AccountFacts {
  const { ready, activeAccount } = useWalletState();
  const wallet = useWallet();
  const address = activeAccount?.address ?? '';
  usePaletteAccount(address);
  return {
    ready,
    loading: wallet.status === 'loading' || wallet.status === 'connecting',
    name: activeAccount?.name || 'Account 1',
    address,
    custody: custodyWord(wallet.mode, wallet.wallet?.info?.name),
    avatarSrc: getAvatarPath(address),
    mode: wallet.mode,
    email: wallet.identity?.email ?? null,
  };
}

/** Copies an address; `copied` is true for `COPIED_TICK_MS` after a copy. */
export function useCopyAddress(address: string, onCopied?: () => void) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    []
  );
  const copy = useCallback(async () => {
    if (!address) return;
    await navigator.clipboard.writeText(address);
    setCopied(true);
    onCopied?.();
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), COPIED_TICK_MS);
  }, [address, onCopied]);
  return { copied, copy };
}

/** Locks a device wallet; an email sign-out also clears session-specific activity. */
export function useSignOut() {
  const wallet = useWallet();
  const [error, setError] = useState('');
  const signOut = useCallback(async () => {
    setError('');
    if (wallet.mode === 'local') {
      wallet.lockLocal();
      return;
    }
    if (wallet.mode !== 'embedded') return;
    clearAccountsPalette();
    try {
      await wallet.signOut();
      resetStorageForLifecycle('logout');
    } catch {
      setError(W.signOutFailed);
    }
  }, [wallet]);
  return { signOut, busy: wallet.busy, error };
}
