'use client';
import { useAccountSession } from '@/widgets/profile/use-account-session';
import { UserRound } from 'lucide-react';
import { SignedOutState } from '@/ui/shared/signed-out-state';
import { Skeleton } from '@/ui/primitives';
import ProfileLayout, { ownerCardSizes } from '@/widgets/profile/profile-layout';
import ProfileView from '@/widgets/profile/profile-view';
import { profileBlocks } from './profile-blocks';
export default function ProfileModule() {
  const { session, recovery } = useAccountSession();
  // The wallet can stay connected after sign-out. Only /profile/[address]
  // can show a public profile without an account session.
  if (!session && recovery === 'pending') return (
    <div aria-busy="true" aria-label="Loading profile">
      <ProfileLayout
        className={ownerCardSizes}
        person={<><Skeleton variant="block" className="h-25 md:h-37.5" />
          <Skeleton variant="circle" className="z-[1] mx-auto -mt-9 size-18 md:-mt-12 md:size-24" />
          <div className="p-4"><Skeleton variant="rows" rows={9} /></div></>}
        money={<div className="p-4"><Skeleton variant="block" className="mb-4 h-40" /><Skeleton variant="rows" rows={4} /></div>}
        rightLabel="Account and top trades"
        right={<div className="p-4"><Skeleton variant="rows" rows={7} /></div>}
      />
    </div>
  );
  const address = session?.session.wallet;
  if (address) return <ProfileView walletAddress={address} blocks={profileBlocks} />;
  return (
    <div data-profile-route className="mx-auto w-full max-w-content-narrow-max-width px-4 py-6">
      <SignedOutState headingLevel={1} icon={UserRound} title="Sign in to see your profile" body="Your positions, activity and replies live on your wallet's public profile." className="rounded-md border border-surface-3 bg-surface-1 [&_button]:min-h-control-height-md [&_button]:bg-accent [&_button]:text-on-accent [&_button:hover]:bg-accent-hover" />
    </div>
  );
}
