'use client';

/**
 * The one seam between the Security pages and the app: the wallet provider, the proof prompt of the lock
 * directory and the shell. The unit cases replace this module.
 */
import { useWallet } from '@/wallet/WalletProvider';
import { useProof } from '@/widgets/lock';
import { useShell, useShellHeader } from '@/widgets/shell/useShell';

export function useSecurityDeps() {
  const wallet = useWallet();
  const proof = useProof();
  const shell = useShell();
  return { wallet, proof, shell };
}

export type SecurityDeps = ReturnType<typeof useSecurityDeps>;

export { useShellHeader as useSecurityHeader };
