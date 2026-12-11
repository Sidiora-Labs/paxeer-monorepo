'use client';
import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ChevronLeft, ChevronRight, Medal } from 'lucide-react';
import { cn } from '@/lib/utils';
import { loadable, toUnsupported, type Loadable } from '@/core/market/unsupported';
import { useWalletIdentities } from '@/core/market/use-wallet-identities';
import { Avatar, Button, EmptyState, ErrorState, IconButton, RankBadge, SectionHeader, UnavailableState } from '@/ui/primitives';
import { RankRowSkeleton } from '@/ui/shared/skeletons';
import { formatUsdl, relativeAge, shortAddress, formatCompactUsd } from '@/utils/format';
import { FollowButton } from '@/widgets/social/follow-button';
import { profileHref, RankRow } from '../rank-row';
import { LeaderboardCard } from '../leaderboard-parts';
import { RankingTable, type StandingsSort } from '../ranking-table';
import { cupHighlights, cupOperations, metricTone, prizeForRank, type Cup, type CupStanding } from './cups-contract';
import { useCupResults, useCupRetry, useCupStandingsPages } from './use-cup';

export interface CupResultsListProps {
  cup: Cup;
  /** Order of the loaded standings; the server ranks highest profit first. */
  sort?: StandingsSort;
  className?: string;
}

const toneClass = { success: 'text-success', danger: 'text-danger', neutral: 'text-text' } as const;

interface HighlightsProps { cup: Cup; items: CupStanding[]; identities: ReturnType<typeof useWalletIdentities>['identities'] }

/** Highlight carousel (components.md 39): top five results, avatar fallback variant since no editorial art exists. */
function Highlights({ cup, items, identities }: HighlightsProps) {
  const track = useRef<HTMLUListElement | null>(null);
  const [edges, setEdges] = useState({ start: true, end: true });
  useEffect(() => {
    const node = track.current;
    if (!node) return;
    const measure = () => setEdges({ start: node.scrollLeft <= 1, end: node.scrollLeft + node.clientWidth >= node.scrollWidth - 1 });
    measure();
    node.addEventListener('scroll', measure, { passive: true });
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => { node.removeEventListener('scroll', measure); observer.disconnect(); };
  }, [items.length]);
  const step = (direction: 1 | -1) => { track.current?.scrollBy({ left: direction * 192, behavior: 'smooth' }); };
  if (items.length === 0) return null;
  return (
    <LeaderboardCard as="section" role="region" aria-roledescription="carousel" aria-labelledby="cup-highlights-title" className="p-3 sm:p-4">
      <SectionHeader
        title={<span id="cup-highlights-title" className="text-base font-semibold text-text">Cup highlights</span>}
        level={3}
        action={(
          <div className="flex gap-1">
            <IconButton label="Previous highlights" icon={<ChevronLeft />} variant="round" size="sm" disabled={edges.start} onClick={() => step(-1)} />
            <IconButton label="Next highlights" icon={<ChevronRight />} variant="round" size="sm" disabled={edges.end} onClick={() => step(1)} />
          </div>
        )}
      />
      <ul ref={track} className="mt-3 flex snap-x snap-mandatory gap-3 overflow-x-auto pb-1 [scrollbar-width:none]">
        {items.map(row => {
          const wallet = row.wallet.toLowerCase();
          const identity = identities[wallet];
          const name = identity?.displayName?.trim() || shortAddress(wallet, 6, 4);
          return (
            <li key={wallet} className="w-45 shrink-0 snap-start">
              <Link prefetch={false} href={profileHref(wallet)} className="relative flex aspect-[3/4] flex-col justify-end overflow-hidden rounded-md bg-surface-2 transition-opacity duration-fast hover:opacity-95">
                <RankBadge rank={row.rank} variant="media" className="absolute left-2 top-2" />
                <div aria-hidden="true" className="absolute inset-x-0 top-0 flex h-2/3 items-center justify-center">
                  <Avatar src={identity?.avatarUrl ?? null} name={name} size="2xl" decorative />
                </div>
                <div className="relative flex flex-col gap-1 bg-surface-2 p-3">
                  <span className="truncate text-sm font-semibold text-text">{name}</span>
                  <span className={cn('text-sm font-bold tabular-nums', toneClass[metricTone(row.metricSigned)])} data-numeric>{formatCompactUsd(row.metricSigned, { raw: true, signed: true })}</span>
                  {prizeForRank(cup, row) !== null ? <span className="text-2xs text-text-muted">Prize {formatUsdl(prizeForRank(cup, row), { fractionDigits: 0 })}</span> : null}
                </div>
              </Link>
            </li>
          );
        })}
      </ul>
    </LeaderboardCard>
  );
}

interface StandingsPagination {
  nextCursor: string | null;
  loading: boolean;
  failure: Loadable<never> | null;
  onLoadMore: () => void;
}

interface StandingsPanelProps { cup: Cup; title: string; sort: StandingsSort; state: Loadable<{ items: CupStanding[]; generatedAt: string }>; onRetry: () => void; highlights: boolean; pagination?: StandingsPagination }

/** Last rank that wins a prize, from the ladder and the rows' own prizes. */
function paidThrough(cup: Cup, items: CupStanding[]): number | null {
  const ranks = [...cup.prizeLadder.map(tier => tier.rank), ...items.filter(row => prizeForRank(cup, row) !== null).map(row => row.rank)];
  return ranks.length > 0 ? Math.max(...ranks) : null;
}

function StandingsPanel({ cup, title, sort, state, onRetry, highlights, pagination }: StandingsPanelProps) {
  const items = state.state === 'ready' ? state.data.items : [];
  const { identities } = useWalletIdentities(items.map(row => row.wallet));
  return (
    <div className="flex flex-col gap-4">
      {highlights && state.state === 'ready' ? <Highlights cup={cup} items={cupHighlights(items)} identities={identities} /> : null}
      <section aria-labelledby="cup-standings-title" className="min-w-0">
        <h3 id="cup-standings-title" className="sr-only">{title}</h3>
        <div aria-busy={state.state === 'loading' || undefined}>
          <RankingTable label={title} sort={sort} paidThrough={paidThrough(cup, items)} state={
            state.state === 'loading' ? <RankRowSkeleton count={6} size="lg" /> :
            state.state === 'unsupported' ? <UnavailableState title="Cup standings" operation={state.operation} status={state.status} notServed={state.notServed} error={state.error} message="Check back soon" onRetry={state.retry ?? onRetry} /> :
            state.state === 'error' ? <ErrorState title="Couldn't load standings" message="Something went wrong, try again" onRetry={state.retry} /> :
            items.length === 0 ? <EmptyState icon={Medal} title={highlights ? 'No winners' : 'No one has qualified yet'} body={highlights ? 'Nobody qualified for this cup' : 'Standings fill in as people trade during the cup'} /> : null
          }>
            {(sort === 'asc' ? [...items].reverse() : items).map(row => {
              const wallet = row.wallet.toLowerCase();
              const identity = identities[wallet];
              return <RankRow key={wallet} rank={row.rank} wallet={wallet} identity={identity} metricSigned={row.metricSigned} prizeRaw={prizeForRank(cup, row)} size="lg" actions={<FollowButton wallet={wallet} handle={identity?.displayName ?? null} variant="icon" />} />;
            })}
          </RankingTable>
          {state.state === 'ready' && items.length > 0 ? <p className="mt-3 text-xs tabular-nums text-text-faint">Updated {relativeAge(state.data.generatedAt)} ago</p> : null}
          {state.state === 'ready' && pagination && pagination.nextCursor !== null ? (
            <div className="mt-3 flex flex-col gap-3" aria-busy={pagination.loading}>
              {pagination.failure?.state === 'unsupported' ? (
                <UnavailableState title="More cup standings" operation={pagination.failure.operation} status={pagination.failure.status} notServed={pagination.failure.notServed} error={pagination.failure.error} message="Check back soon" onRetry={pagination.onLoadMore} />
              ) : pagination.failure?.state === 'error' ? (
                <ErrorState title="Couldn't load more standings" message="Your loaded standings are still shown" onRetry={pagination.onLoadMore} />
              ) : (
                <Button onClick={pagination.onLoadMore} loading={pagination.loading} disabled={pagination.loading}>
                  {pagination.loading ? 'Loading standings' : 'Load more standings'}
                </Button>
              )}
            </div>
          ) : null}
        </div>
      </section>
    </div>
  );
}

function FinalResults({ cup, sort }: { cup: Cup; sort: StandingsSort }) {
  const results = useCupResults(cup.cupId);
  const retry = useCupRetry(cup.cupId);
  return <StandingsPanel cup={cup} title="Final results" sort={sort} state={results} onRetry={retry} highlights />;
}

function LiveStandings({ cup, sort }: { cup: Cup; sort: StandingsSort }) {
  const query = useCupStandingsPages(cup.cupId);
  const retry = useCupRetry(cup.cupId);
  const pages = query.data?.pages;
  const lastPage = pages?.[pages.length - 1];
  const result = loadable(query, cupOperations.standings);
  const standings = result.state === 'ready'
    ? { state: 'ready' as const, data: { items: result.data.pages.flatMap(page => page.items), generatedAt: result.data.pages[result.data.pages.length - 1].generatedAt } }
    : pages && lastPage && query.isFetchNextPageError
      ? { state: 'ready' as const, data: { items: pages.flatMap(page => page.items), generatedAt: lastPage.generatedAt } }
      : result;
  const loadMore = () => { void query.fetchNextPage({ cancelRefetch: false }); };
  const pagination: StandingsPagination = {
    nextCursor: lastPage?.nextCursor ?? null,
    loading: query.isFetching,
    failure: query.isFetchNextPageError && query.error
      ? toUnsupported(cupOperations.standings, query.error) ?? { state: 'error', error: query.error, retry: loadMore }
      : null,
    onLoadMore: loadMore,
  };
  return <StandingsPanel cup={cup} title="Live standings" sort={sort} state={standings} onRetry={retry} highlights={false} pagination={pagination} />;
}

/**
 * Cup body below the hero: finished cups show the frozen IF_CUP_RESULTS list
 * with the highlight carousel; live cups show IF_CUP_STANDINGS; scheduled cups
 * have nothing to rank yet.
 */
export function CupResultsList({ cup, sort = 'desc', className }: CupResultsListProps) {
  if (cup.status === 'scheduled') return null;
  return <div className={className}>{cup.status === 'finished' ? <FinalResults cup={cup} sort={sort} /> : <LiveStandings cup={cup} sort={sort} />}</div>;
}
