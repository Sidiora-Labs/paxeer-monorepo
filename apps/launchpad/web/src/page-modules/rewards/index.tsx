'use client';
import { useArrival } from '@/core/referrals/arrival';
import WalletGate from '@/ui/shared/wallet-gate';
import RewardsView from '@/widgets/rewards/rewards-view';
export default function RewardsModule() {
  const arrival = useArrival();
  return (
    <div data-rewards-route className="min-w-0 px-4 md:px-6">
      {arrival ? <RewardsView /> : <WalletGate headingLevel={1} message="Connect wallet to see your rewards">
        <RewardsView />
      </WalletGate>}
    </div>
  );
}
