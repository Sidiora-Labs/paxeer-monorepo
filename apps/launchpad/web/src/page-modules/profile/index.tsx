'use client';
import { useAccountSession } from '@/widgets/profile/use-account-session';
import { UserRound } from 'lucide-react';
import { useAccount } from 'wagmi';
import { SignedOutState } from '@/ui/shared/signed-out-state';
import { Skeleton } from '@/ui/primitives';
import ProfileLayout, { ownerCardSizes } from '@/widgets/profile/profile-layout';
import ProfileView from '@/widgets/profile/profile-view';
import { outageMessage } from '@/widgets/profile/portfolio-availability';
import { profileBlocks } from './profile-blocks';
export default function ProfileModule() {
  const wallet = useAccount();
  const { session, recovery } = useAccountSession();
  // A reconnecting wagmi address is not a visitor. Wait for the cookie
  // verdict before choosing between the public and owner projections.
  if (!session && recovery === 'pending') return (
    <div aria-busy="true" aria-label="Loading profile">
      <ProfileLayout
        className={ownerCardSizes}
        person={<><Skeleton variant="block" className="h-25 md:h-37.5" />
          <Skeleton variant="circle" className="z-[1] mx-auto -mt-9 size-18 md:-mt-12 md:size-24" />
          <div className="p-4"><Skeleton variant="rows" rows={9} /></div></>}
        money={(
          <div className="p-4" data-portfolio-head>
            <div className="hidden text-sm [[data-portfolio-waiting]_&]:block">
              <h2 className="text-xs font-medium text-text-muted">Portfolio value</h2>
              <p role="status" className="text-warning">{outageMessage} <button type="button" className="underline" onClick={() => location.reload()}>Try again</button></p>
            </div>
            <div className="[[data-portfolio-waiting]_&]:hidden">
              <Skeleton variant="block" className="mb-4 h-40" />
              <Skeleton variant="rows" rows={4} />
            </div>
          </div>
        )}
        rightLabel="Account and top trades"
        right={<div className="p-4"><Skeleton variant="rows" rows={7} /></div>}
      />
    </div>
  );
  const address = session?.session.wallet ?? wallet.address;
  if (address) return <ProfileView walletAddress={address} blocks={profileBlocks} />;
  return (
    <div data-profile-route className="mx-auto w-full max-w-content-narrow-max-width px-4 py-6">
      <SignedOutState headingLevel={1} icon={UserRound} title="Sign in to see your profile" body="Your positions, activity and replies live on your wallet's public profile." className="rounded-lg bg-surface-1" />
    </div>
  );
}
