import type { Metadata } from 'next';
import { NotFoundState } from '@/widgets/bounties/bounty-detail';

export const metadata: Metadata = { title: 'Bounty not found' };

/** A bounty route answered notFound() on the server: the same state the detail shows for an unknown bounty. */
export default function BountyNotFound() {
  return (
    <div className="mx-auto flex w-full max-w-content-narrow-max-width flex-col gap-6 px-4 py-6">
      <NotFoundState />
    </div>
  );
}
