'use client';

/**
 * Facts of the active account shared by the accounts sheet, Account details and the
 * Settings profile row: name, address, custody word, avatar art, copy and sign out.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { getAvatarPath } from '@/lib/avatar';
import { copyText } from '@/lib/copy-text';
import { resetStorageForLifecycle } from '@/platform/storage/registry';
import { useWalletState } from '@/providers/WalletProvider';
import { useWallet, type ListedAccount } from '@/wallet/WalletProvider';
import { useProof } from '@/widgets/lock';
import { VaultError } from '@/lib/wallet/v2/vault';
import { withProof } from '@/widgets/security/proof-retry';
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
  useEffect(() => {
    setCopied(false);
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, [address]);
  const copy = useCallback(async () => {
    if (!address) return;
    if (!(await copyText(address))) return;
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

export const ACCOUNT_WORDS = {
  edit: 'Edit',
  editAccount: 'Edit account',
  done: 'Done',
  add: 'Add account',
  showHidden: 'Show hidden',
  hidden: 'Hidden',
  hide: 'Hide from list',
  email: 'Email',
  phrase: 'Recovery phrase',
  key: 'Imported key',
  path: 'Derivation path',
  move: 'Move account',
  moveUp: 'Move up',
  moveDown: 'Move down',
  reorderFailed: 'The account order could not be saved. Try again.',
  hiddenFailed: 'The account visibility could not be saved. Try again.',
  nameInvalid: 'Enter a name of 1 to 24 characters.',
  unavailable: 'Accounts are not available',
  tryAgain: 'Try again',
  missing: 'This account is no longer on this device.',
  remove: 'Remove account',
  removing: 'Removing',
  removed: 'Account removed',
  removeFailed: 'The account could not be removed. Try again.',
  phraseLoss:
    'This removes the recovery phrase from this device. Without your written phrase these funds are lost.',
  keyLoss:
    'This removes the private key from this device. Without a copy of the key these funds are lost.',
  deviceAgain: 'You will set up this device again.',
  backupPhrase: 'I have a written copy of my recovery phrase',
  backupKey: 'I have a copy of my private key',
  backupNeeded: 'Confirm that you have a backup to remove this account.',
  reveal: 'Reveal',
  hideSecret: 'Hide',
  secretFailed: 'The secret could not be shown. Try again.',
  neverShare: 'Never share your recovery phrase or private key.',
  copySecret: 'Copy',
  copied: 'Copied',
} as const;

export function accountKindLabel(
  account: ListedAccount,
  accounts: readonly ListedAccount[]
): string {
  if (account.kind === 'embedded') return ACCOUNT_WORDS.email;
  if (account.kind === 'single-key') return ACCOUNT_WORDS.key;
  if (account.kind !== 'phrase') return custodyWord(account.mode, account.name);
  const secrets = [
    ...new Set(accounts.filter((entry) => entry.kind === 'phrase').map((entry) => entry.secretId)),
  ];
  return `${ACCOUNT_WORDS.phrase} ${secrets.indexOf(account.secretId) + 1}`;
}

export function accountPageId(account: ListedAccount): string {
  return account.id.startsWith('local:')
    ? account.id.slice(6)
    : account.mode === 'embedded'
      ? 'embedded'
      : account.address.toLowerCase();
}

export function accountEditPage(account: ListedAccount): string {
  return `edit/${accountPageId(account)}`;
}

export function isAccountLocked(error: unknown): boolean {
  return Boolean(
    error && typeof error === 'object' && 'code' in error && error.code === 'SESSION_LOCKED'
  );
}

export function useAccountAccess() {
  const wallet = useWallet();
  const proof = useProof();
  return async (operation: () => Promise<void>): Promise<void> => {
    try {
      await operation();
      return;
    } catch (error) {
      if (!isAccountLocked(error)) throw error;
    }
    const result = await withProof(proof, 'device-lock', async (given) => {
      if (given.kind === 'pin') await wallet.unlockLocalPin(given.pin);
      else await wallet.unlockLocalPasskey();
      await operation();
    });
    if (!result.done) throw new VaultError('CANCELLED');
  };
}

export function accountActionCancelled(error: unknown): boolean {
  return Boolean(
    error && typeof error === 'object' && 'code' in error && error.code === 'CANCELLED'
  );
}
