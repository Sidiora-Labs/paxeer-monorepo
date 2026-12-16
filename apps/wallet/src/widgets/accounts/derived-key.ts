import { HDNodeWallet } from 'ethers';
import type { ListedAccount } from '@/wallet/WalletProvider';

export function deriveAccountKey(
  phrase: string,
  account: Pick<ListedAccount, 'path' | 'address'>
): string {
  if (!account.path) throw new Error('The account has no derivation path.');
  const derived = HDNodeWallet.fromPhrase(phrase, undefined, account.path);
  if (derived.address.toLowerCase() !== account.address.toLowerCase()) {
    throw new Error('The derived key does not match this account.');
  }
  return derived.privateKey;
}
