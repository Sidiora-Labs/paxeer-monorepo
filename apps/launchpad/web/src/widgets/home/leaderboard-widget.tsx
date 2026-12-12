'use client';
import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useQueryClient } from '@tanstack/react-query';
import { Trophy } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Avatar, EmptyState, ErrorState, UnavailableState } from '@/ui/primitives';
import { leaderboardLimit, useLeaderboard, type LeaderboardCategory, type LeaderboardWindow } from '@/core/market/use-leaderboard';
import { queryKeys } from '@/core/query-keys';
import { useWalletIdentities } from '@/core/market/use-wallet-identities';
import { shortAddress, formatCompactUsd } from '@/utils/format';
import { RankRowSkeleton } from '@/ui/shared/skeletons';
import type { WidgetProps } from './widget-registry';
import { columnNoticeClass } from './panel-state';
import { WordTabs } from './word-tabs';
import { WindowMenu } from './window-menu';

export const leaderboardCategories: { value: LeaderboardCategory; label: string }[] = [
  { value: 'trader', label: 'Traders' },
  { value: 'creator', label: 'Creators' },
  { value: 'volume', label: 'Volume' },
];

export const leaderboardWindows: { value: LeaderboardWindow; label: string }[] = [
  { value: '24h', label: '24h' },
  { value: '7d', label: '7d' },
  { value: '30d', label: '30d' },
];

/** Empty-snapshot copy per board; a successful empty board before the first trades is a normal state. */
export const leaderboardEmptyTitles: Record<LeaderboardCategory, string> = {
  trader: 'No traders yet',
  creator: 'No creators yet',
  volume: 'No volume yet',
};
export function leaderboardEmptyBody(window: LeaderboardWindow): string {
  return `Nothing in the last ${window} yet`;
}

export interface LeaderboardMetric {
  text: string;
  tone: 'success' | 'danger' | 'neutral';
}

/** Signed metric (PnL) when the entry carries one, otherwise the unsigned aggregate (volume, creations). */
export function leaderboardMetric(entry: { metricRaw: string; metricSigned?: string; quality: 'complete' | 'partial' | 'unavailable' }): LeaderboardMetric {
  if (entry.quality === 'unavailable') return { text: '—', tone: 'neutral' };
  const signed = entry.metricSigned ?? null;
  if (signed !== null) {
    const negative = signed.startsWith('-');
    return { text: formatCompactUsd(signed, { raw: true, compact: true, signed: true }), tone: negative ? 'danger' : 'success' };
  }
  return { text: formatCompactUsd(entry.metricRaw, { raw: true, compact: true }), tone: 'neutral' };
}

const toneClass: Record<LeaderboardMetric['tone'], string> = { success: 'text-success', danger: 'text-danger', neutral: 'text-text' };

/**
 * One ranked person: 56 px, no rule; the rank (13 px muted) in a 32 px column, a 40 px round avatar,
 * the name over the short address, the metric at the right in its tone.
 */
export function LeaderboardRow({ rank, wallet, name, avatarUrl, metric, partial }: {
  rank: number;
  wallet: string;
  name: string | null;
  avatarUrl: string | null;
  metric: LeaderboardMetric;
  partial: boolean;
}) {
  const short = shortAddress(wallet);
  return (
    <li className="relative flex h-list-row items-center gap-3 px-4 hover:bg-surface-2">
      {/* The row is the touch target: one link laid over it (under the copy and star controls), so the name stays plain text with its own line height. */}
      <Link prefetch={false} href={`/profile/${wallet}`} className="absolute inset-0 z-[var(--sl-z-raised)]">
        <span className="sr-only">{name ?? short}</span>
      </Link>
      <span data-numeric className="-mr-1 w-8 shrink-0 text-sm tabular-nums text-text-muted">{rank}</span>
      <Avatar src={avatarUrl} name={name ?? short} size="lg" decorative />
      <div data-row-text="" className="flex min-w-0 flex-1 flex-col max-lg:gap-0.5">
        <span className="truncate text-base font-semibold text-text">{name ?? short}</span>
        {name ? <span className="truncate text-xs text-text-muted">{short}</span> : null}
      </div>
      {partial ? <span className="text-2xs text-text-faint" title="Still counting">partial</span> : null}
      <span data-numeric className={cn('shrink-0 text-base font-semibold tabular-nums', toneClass[metric.tone])}>{metric.text}</span>
    </li>
  );
}

/**
 * Leaderboard column (WP-09, features.csv 158-161): traders, creators and
 * volume by window from IF_LEADERBOARDS. The real 404 renders as an
 * unavailable state; rows link to the wallet profile.
 */
export function LeaderboardWidget({ filter }: WidgetProps) {
  const [category, setCategory] = useState<LeaderboardCategory>('trader');
  const [window, setWindow] = useState<LeaderboardWindow>('24h');
  const limit = category === 'trader' && window === '24h' ? leaderboardLimit : 50;
  const board = useLeaderboard(category, window, limit);
  const client = useQueryClient();
  const retry = () => { void client.invalidateQueries({ queryKey: queryKeys.leaderboard(category, window, limit) }); };
  const entries = useMemo(() => (board.state === 'ready' ? board.data.data.snapshot.entries.slice(0, 50) : []), [board]);
  const wallets = useMemo(() => entries.map(entry => entry.wallet), [entries]);
  const identities = useWalletIdentities(wallets);
  const needle = filter.trim().toLowerCase();
  const visible = useMemo(() => entries.filter(entry => !needle || entry.wallet.toLowerCase().includes(needle) || identities.label(entry.wallet).toLowerCase().includes(needle)), [entries, needle, identities]);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <WordTabs label="Leaderboard" options={leaderboardCategories} value={category} onChange={setCategory} trailing={<WindowMenu label="Window" windows={leaderboardWindows} value={window} onChange={setWindow} />} />
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
        {board.state === 'loading' ? (
          <RankRowSkeleton count={8} />
        ) : board.state === 'unsupported' ? (
          <UnavailableState variant="chip" plural="auto" surface={1} wrap className={columnNoticeClass} title="Leaderboard" operation={board.operation} status={board.status} notServed={board.notServed} error={board.error} message={board.status === 404 ? 'The leaderboard is coming soon' : board.message} onRetry={board.retry ?? retry} />
        ) : board.state === 'error' ? (
          <ErrorState variant="chip" className={columnNoticeClass} message="Couldn't load the leaderboard" error={board.error} onRetry={board.retry} />
        ) : visible.length === 0 ? (
          <EmptyState icon={Trophy} className="my-auto" title={needle ? 'No wallets match this filter' : leaderboardEmptyTitles[category]} body={needle ? `Nothing matches "${filter.trim()}"` : leaderboardEmptyBody(window)} />
        ) : (
          <ol className="flex flex-col py-1">
            {visible.map(entry => {
              const identity = identities.identities[entry.wallet.toLowerCase()] ?? identities.identities[entry.wallet];
              return <LeaderboardRow key={entry.wallet} rank={entry.rank} wallet={entry.wallet} name={identity?.displayName ?? null} avatarUrl={identity?.avatarUrl ?? null} metric={leaderboardMetric(entry)} partial={entry.quality === 'partial'} />;
            })}
          </ol>
        )}
      </div>
    </div>
  );
}

export default LeaderboardWidget;
