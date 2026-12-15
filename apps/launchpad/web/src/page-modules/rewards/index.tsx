'use client';
import { useAccount } from 'wagmi';
import { useContext } from 'react';
import { AccountRecovery } from '@/core/wallet-sdk/account-restore';
import { useArrival } from '@/core/referrals/arrival';
import WalletGate from '@/ui/shared/wallet-gate';
import RewardsView from '@/widgets/rewards/rewards-view';
export default function RewardsModule() {
  const arrival = useArrival();
  const { isConnected } = useAccount();
  const recovery = useContext(AccountRecovery);
  const restoring = recovery === 'checking-wallet' || recovery === 'reconnect';
  return (
    <div data-rewards-route className="min-w-0 px-4 md:px-6">
      {arrival || (!isConnected && restoring) ? <RewardsView /> : <WalletGate headingLevel={1} message="Connect wallet to see your rewards">
        <RewardsView />
      </WalletGate>}
    </div>
  );
}
