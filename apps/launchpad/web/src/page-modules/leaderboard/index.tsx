'use client';

import { PageWithFooter } from '@/shell/platform-metrics';
import { LeaderboardCalloutsRail } from '@/widgets/leaderboard/leaderboard-callouts-rail';
import { LeaderboardView } from '@/widgets/leaderboard/leaderboard-view';

export default function LeaderboardModule({ initialTab, initialPeriod }: { initialTab?: string; initialPeriod?: string }) {
  return <PageWithFooter><LeaderboardView initialTab={initialTab} initialPeriod={initialPeriod} rail={<LeaderboardCalloutsRail />} className="[&_:focus-visible]:outline-focus" /></PageWithFooter>;
}
