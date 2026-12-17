'use client';
import { useEffect, useState } from 'react';
import { Trophy } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { Loadable } from '@/core/market/unsupported';
import { Button, EmptyState, ErrorState, StatusBadge, UnavailableState } from '@/ui/primitives';
import { formatUsdl } from '@/utils/format';
import { LeaderboardCard } from '../leaderboard-parts';
import { CupRulesDisclosure } from './cup-rules-disclosure';
import { cupBadge, cupModeLabel, cupScoringLabel, type Cup } from './cups-contract';

export interface CupHeroProps {
  cup: Loadable<Cup | null>;
  onRetry: () => void;
  className?: string;
}

const units = [
  { id: 'days', label: 'Days', ms: 86_400_000 },
  { id: 'hours', label: 'Hours', ms: 3_600_000 },
  { id: 'minutes', label: 'Minutes', ms: 60_000 },
  { id: 'seconds', label: 'Seconds', ms: 1_000 },
] as const;

/** Whole days, hours, minutes and seconds left until `target`. */
export function countdownParts(target: number, now: number): Array<{ id: string; label: string; value: number }> {
  let left = Math.max(0, target - now);
  return units.map(unit => {
    const value = Math.floor(left / unit.ms);
    left -= value * unit.ms;
    return { id: unit.id, label: unit.label, value };
  });
}

function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, [active]);
  return now;
}

/** "Ends in" over four tiles (56x64 reference, 12px corners): an 18px-step number over an 11px muted unit. */
function Countdown({ lead, target }: { lead: string; target: string }) {
  const now = useNow(true);
  const parts = countdownParts(Date.parse(target), now);
  return (
    <div data-cup-part="countdown" className="flex flex-col items-center gap-2">
      <span className="text-sm text-text-muted">{lead}</span>
      <div role="timer" aria-live="off" className="flex gap-2">
        {parts.map(part => (
          <span key={part.id} data-countdown-tile className="flex h-16 w-14 flex-col items-center justify-center rounded-sm bg-surface-2">
            <span suppressHydrationWarning className="text-lg font-semibold tabular-nums text-text" data-numeric>{part.value}</span>
            <span className="text-2xs text-text-muted"> {part.label}</span>
          </span>
        ))}
      </div>
    </div>
  );
}

const dateTime = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

/**
 * The competition in one card (16px corners) in every state, content centred:
 * tag, name, prize, countdown, dates, the main action, fine print and, at the
 * foot, the rules row. Without a competition the same card holds the empty state.
 */
export function CupHero({ cup, onRetry, className }: CupHeroProps) {
  const record = cup.state === 'ready' ? cup.data : null;
  const badge = record ? cupBadge(record.status) : null;
  const empty = cup.state === 'ready' && record === null || cup.state === 'unsupported' && cup.notServed;
  return (
    <LeaderboardCard
      as="section"
      radius="md"
      aria-label="Competition"
      aria-busy={cup.state === 'loading' || undefined}
      data-cup-state={record?.status ?? (cup.state === 'ready' ? 'none' : cup.state)}
      frameClassName={className}
      className="flex flex-col items-center text-center"
    >
      {cup.state === 'loading' ? (
        <div className="flex w-full min-w-0 flex-col items-center gap-2 px-4 py-8">
          <span className="sr-only">Loading competition</span>
          <span aria-hidden="true" className="sl-skeleton h-6 w-1/3" />
          <span aria-hidden="true" className="sl-skeleton h-8 w-1/2" />
          <span aria-hidden="true" className="sl-skeleton h-4 w-2/3" />
        </div>
      ) : empty ? (
        <EmptyState headingLevel={2} icon={Trophy} title="No competition scheduled" body="Prizes and results appear here when a competition starts" className="w-full" />
      ) : cup.state === 'error' ? (
        <ErrorState headingLevel={2} title="Couldn't load the cup" error={cup.error} onRetry={cup.retry} className="w-full" />
      ) : cup.state === 'unsupported' ? (
        <UnavailableState headingLevel={2} title="Competitions" plural operation={cup.operation} status={cup.status} notServed={cup.notServed} error={cup.error} onRetry={cup.retry ?? onRetry} className="w-full" />
      ) : record && badge ? (
        <>
          <div className="flex w-full min-w-0 flex-col items-center gap-3 px-4 pb-5 pt-6">
            <span data-cup-part="tag"><StatusBadge status={badge.status} size="sm">{badge.label}</StatusBadge></span>
            <h2 id="cup-hero-title" data-cup-part="name" className="text-md font-semibold text-text">{record.name}</h2>
            <dl data-cup-part="prize">
              <dt className="sr-only">Prize pool</dt>
              <dd className="text-2xl font-semibold tabular-nums text-text" data-numeric>{formatUsdl(record.prizePoolRaw, { fractionDigits: 0 })}</dd>
            </dl>
            {record.status === 'finished' ? (
              <p data-cup-part="countdown" className="text-sm tabular-nums text-text-muted">Ended {new Date(record.endsAt).toLocaleDateString(undefined, { dateStyle: 'medium' })}, final results below</p>
            ) : (
              <Countdown lead={record.status === 'live' ? 'Ends in' : 'Starts in'} target={record.status === 'live' ? record.endsAt : record.startsAt} />
            )}
            <p data-cup-part="dates" className="text-xs tabular-nums text-text-muted">{dateTime(record.startsAt)} – {dateTime(record.endsAt)}</p>
            {record.status === 'finished' ? null : (
              <div data-cup-part="action" className="flex w-full justify-center pt-1">
                <Button href="/explore" variant="primary" size="md" className="h-10 min-h-10 w-full max-w-80">Browse coins</Button>
              </div>
            )}
            <p data-cup-part="fineprint" className={cn('text-xs text-text-faint')}>
              {record.status === 'scheduled' ? 'Standings open when the cup starts. ' : null}
              {cupModeLabel[record.mode]}, ranked by {cupScoringLabel[record.scoring].toLowerCase()}
            </p>
          </div>
          <CupRulesDisclosure cup={record} />
        </>
      ) : null}
    </LeaderboardCard>
  );
}
