'use client';
import '@/widgets/rewards/rewards-presentation.css';
import { useCallback, useEffect, useId, useState, type ReactNode } from 'react';
import { Trophy } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Toggle } from '@/ui/primitives';
import { CupHero } from './cups/cup-hero';
import { CupResultsList } from './cups/cup-results-list';
import { useCupRetry, useCurrentCup } from './cups/use-cup';
import { LeaderboardMenu, SectionChips } from './leaderboard-parts';
import { parsePeriod, periodLabels, type LeaderboardPeriod, type RollingPeriod } from './period-control';
import type { StandingsSort } from './ranking-table';
import { RewardsTab } from './rewards-tab';
import { TradersBoard } from './traders-board';

export type LeaderboardTab = 'traders' | 'rewards';

const tabIdPrefix = 'leaderboard';

const sectionTabs = [
  { id: 'traders' as const, label: 'Traders' },
  { id: 'rewards' as const, label: 'Rewards' },
];

const windowOptions: Array<{ value: RollingPeriod; label: string }> = [
  { value: '1d', label: periodLabels['1d'] },
  { value: '1w', label: periodLabels['1w'] },
  { value: '1m', label: periodLabels['1m'] },
];
const windowShort: Record<RollingPeriod, string> = { '1d': '1D', '1w': '1W', '1m': '1M' };
const sortOptions: Array<{ value: StandingsSort; label: string }> = [
  { value: 'desc', label: 'Highest profit' },
  { value: 'asc', label: 'Lowest profit' },
];

export function isLeaderboardTab(value: string | null | undefined): value is LeaderboardTab {
  return value === 'traders' || value === 'rewards';
}

/**
 * The side list is a column of its own at every width (beside the main column
 * from xl, under it below), so an old `?tab=callouts` opens the traders section.
 */
export function parseTab(value: string | null | undefined, _wideViewport = false): LeaderboardTab {
  return isLeaderboardTab(value) ? value : 'traders';
}

function readSearch(): URLSearchParams {
  return new URLSearchParams(window.location.search);
}

function writeSearch(values: Record<string, string>) {
  const url = new URL(window.location.href);
  for (const [key, value] of Object.entries(values)) url.searchParams.set(key, value);
  window.history.replaceState(window.history.state, '', url);
}

export interface LeaderboardViewProps {
  /** Side list (the callouts rail): a second column from xl, under the main column below that. */
  rail?: ReactNode;
  initialTab?: string;
  initialPeriod?: string;
  className?: string;
}

/**
 * /leaderboard: a main column (about 736px) and the side column (360px), 32px
 * apart and centred. The main column has the title, one control row (sections
 * as chips; the competition switch, window menu and sort menu at its right),
 * the competition card and the standings card. Tab and period are mirrored
 * into ?tab= and ?period=.
 */
export function LeaderboardView({ rail, initialTab, initialPeriod, className }: LeaderboardViewProps) {
  const [tab, setTab] = useState<LeaderboardTab>(() => parseTab(initialTab));
  const [period, setPeriod] = useState<LeaderboardPeriod>(() => parsePeriod(initialPeriod));
  const [rolling, setRolling] = useState<RollingPeriod>(() => {
    const parsed = parsePeriod(initialPeriod);
    return parsed === 'cup' ? '1d' : parsed;
  });
  const [explicitPeriod, setExplicitPeriod] = useState(initialPeriod !== undefined);
  const [sort, setSort] = useState<StandingsSort>('desc');
  const cup = useCurrentCup();
  const retryCup = useCupRetry();
  const switchLabelId = useId();

  useEffect(() => {
    const restore = () => {
      const search = readSearch();
      setTab(parseTab(search.get('tab')));
      const chosen = search.get('period');
      setExplicitPeriod(chosen !== null);
      const parsed = parsePeriod(chosen);
      setPeriod(parsed);
      if (parsed !== 'cup') setRolling(parsed);
    };
    restore();
    window.addEventListener('popstate', restore);
    window.addEventListener('kindle:restore-navigation', restore);
    return () => {
      window.removeEventListener('popstate', restore);
      window.removeEventListener('kindle:restore-navigation', restore);
    };
  }, []);

  useEffect(() => {
    if (explicitPeriod || cup.state !== 'ready' || cup.data === null) return;
    if (cup.data.status === 'live' || cup.data.status === 'finished') setPeriod('cup');
  }, [cup, explicitPeriod]);

  const changeTab = useCallback((next: LeaderboardTab) => {
    setTab(next);
    writeSearch({ tab: next });
  }, []);
  const changePeriod = useCallback((next: LeaderboardPeriod) => {
    setPeriod(next);
    if (next !== 'cup') setRolling(next);
    setExplicitPeriod(true);
    writeSearch({ period: next });
  }, []);

  const cupReady = cup.state === 'ready' && cup.data !== null;
  const cupDisabled = !cupReady;
  // A cup period with no cup record falls back to the rolling board; nothing is ranked without a record.
  const shownPeriod: LeaderboardPeriod = period === 'cup' && cupDisabled ? rolling : period;

  const panelProps = (id: LeaderboardTab) => ({
    id: `${tabIdPrefix}-panel-${id}`,
    role: 'tabpanel' as const,
    'aria-labelledby': `${tabIdPrefix}-tab-${id}`,
    tabIndex: 0,
  });

  return (
    <div
      className={cn(
        'rewards-presentation @container/leaderboard mx-auto w-full max-w-content-narrow-max-width px-4 pb-16 pt-4 sm:px-6',
        className
      )}
    >
      <div
        className={cn(
          'grid gap-6',
          rail && 'xl:grid-cols-[minmax(0,46rem)_var(--spacing-right-rail-width-wide)] xl:justify-center xl:gap-8'
        )}
      >
        <div data-leaderboard-main className="min-w-0">
          <div className="flex min-h-9 items-center">
            <h1 className="text-base font-semibold text-text">Leaderboard</h1>
          </div>
          <div data-control-row className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2">
            <SectionChips
              tabs={sectionTabs}
              active={tab}
              onChange={changeTab}
              label="Leaderboard sections"
              idPrefix={tabIdPrefix}
              className="flex-1 basis-40"
            />
            {tab === 'traders' ? (
              <div className="ms-auto flex min-w-0 max-w-full flex-wrap items-center justify-end gap-2">
                <span className="inline-flex items-center gap-2" title={cupDisabled ? 'No competition to rank right now' : undefined}>
                  <Toggle size="sm" checked={shownPeriod === 'cup'} disabled={cupDisabled} labelledBy={switchLabelId} onChange={on => changePeriod(on ? 'cup' : rolling)} />
                  <span className="inline-flex items-center gap-1 text-sm text-text-muted">
                    <Trophy aria-hidden="true" className="size-icon-md" />
                    <span id={switchLabelId}>Competition</span>
                  </span>
                </span>
                <LeaderboardMenu label="Ranking window" value={rolling} options={windowOptions} short={windowShort} onChange={changePeriod} />
                <LeaderboardMenu label="Sort" value={sort} options={sortOptions} onChange={setSort} />
              </div>
            ) : null}
          </div>
          <div className="mt-3">
            {tab === 'traders' ? (
              <div {...panelProps('traders')} className="flex flex-col gap-3 max-xl:min-h-96!">
                <CupHero cup={cup} onRetry={retryCup} />
                {shownPeriod === 'cup' ? (
                  cup.state === 'ready' && cup.data !== null ? <CupResultsList cup={cup.data} sort={sort} /> : null
                ) : (
                  <TradersBoard key={shownPeriod} period={shownPeriod} sort={sort} />
                )}
              </div>
            ) : (
              <div {...panelProps('rewards')}>
                <RewardsTab />
              </div>
            )}
          </div>
        </div>
        {rail ? (
          <div className="min-w-0 self-start max-xl:min-h-64 xl:sticky xl:top-[calc(var(--shell-top)+var(--sl-space-4))]">{rail}</div>
        ) : null}
      </div>
    </div>
  );
}
