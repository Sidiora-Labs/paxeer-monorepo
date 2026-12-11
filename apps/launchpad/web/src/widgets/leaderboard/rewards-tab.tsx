'use client';
import { Lock } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useAuthModal } from '@/shell/auth-modal-store';
import { Button, EmptyState } from '@/ui/primitives';
import { useAccountSession } from '@/widgets/profile/use-account-session';
import RewardsView from '@/widgets/rewards/rewards-view';
import { LeaderboardCard } from './leaderboard-parts';

/**
 * The rewards list takes the standings anatomy from the outside: a sentence-case
 * head row without a fill, list-row height rows without rules, inner cards one
 * surface step lighter.
 */
const rewardsAnatomy =
  '[&_thead]:normal-case [&_thead]:tracking-normal [&_thead]:font-normal [&_thead]:text-xs [&_thead]:bg-transparent [&_thead_th]:h-8 [&_tbody_tr]:h-list-row [&_article]:rounded-sm [&_article]:bg-surface-2';

export interface RewardsTabProps { className?: string }

/** Rewards tab: the account session gates the entitlement view; signed-out viewers get the sign-in prompt. */
export function RewardsTab({ className }: RewardsTabProps) {
  const { session } = useAccountSession();
  const { openModal } = useAuthModal();
  if (!session) {
    return (
      <LeaderboardCard as="section" aria-label="Rewards" frameClassName={className} className={rewardsAnatomy}>
        <EmptyState
          icon={Lock}
          title="Sign in to see your rewards"
          body="Your cup prizes and creator rewards show up here"
          action={<Button variant="inverse" size="md" onClick={() => openModal('rewards')}>Sign in</Button>}
        />
      </LeaderboardCard>
    );
  }
  return (
    <LeaderboardCard as="section" aria-label="Rewards" frameClassName={className} className={cn(rewardsAnatomy, 'p-3 sm:p-4')}>
      <RewardsView headingLevel={2} />
    </LeaderboardCard>
  );
}
