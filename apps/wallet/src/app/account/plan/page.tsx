'use client';

import { AccountSignedOut } from '@/app/account/AccountSignedOut';

import { KernelPlan } from '@/account/KernelPlan';
import { useWallet } from '@/wallet/WalletProvider';
import { useAccountWords } from '../accountPageTitle';

export default function AccountPlanPage() {
  const wallet = useWallet();
  const words = useAccountWords();
  if (wallet.status !== 'ready' || !wallet.address) {
    return <AccountSignedOut title={words.signInMove} />;
  }
  return <KernelPlan account={wallet.address} address={wallet.address} />;
}
