'use client';

import { AccountSignedOut } from '@/app/account/AccountSignedOut';

import { HistoryView } from '@/account/HistoryView';
import { useWallet } from '@/wallet/WalletProvider';
import { useAccountWords } from '../accountPageTitle';

export default function AccountHistoryPage() {
  const wallet = useWallet();
  const words = useAccountWords();
  if (wallet.status !== 'ready' || !wallet.address) {
    return <AccountSignedOut title={words.signInHistory} />;
  }
  return <HistoryView account={wallet.address} />;
}
