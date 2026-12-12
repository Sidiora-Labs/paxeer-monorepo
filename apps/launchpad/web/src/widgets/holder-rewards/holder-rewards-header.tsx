'use client';

import type { ReactNode } from 'react';
import { Button } from '@/ui/primitives';

export const launchHolderRewardsHref = '/create?strategy=airdrop';

/**
 * Page header spanning the content width: the title over one line of copy, the launch action level with the
 * title from sm up (full width under the copy on a phone), and (as children) the figures 24 px below.
 */
export default function HolderRewardsHeader({ children }: { children?: ReactNode }) {
  return (
    <header className="flex min-w-0 flex-col gap-6">
      <div className="flex min-w-0 flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex min-w-0 flex-col gap-1">
          <h1 className="text-xl font-semibold text-text">
            Holder rewards coins
          </h1>
          <p className="max-w-[var(--sl-prose-measure)] text-base text-text-muted">
            Coins that pay their trading fees out to holders. Rewards are paid in USDL
          </p>
        </div>
        <Button
          variant="primary"
          size="md"
          href={launchHolderRewardsHref}
          className="w-full shrink-0 rounded-xs sm:w-auto"
        >
          Launch a holder rewards coin
        </Button>
      </div>
      {children}
    </header>
  );
}
