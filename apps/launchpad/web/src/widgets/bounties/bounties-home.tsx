'use client';
import { useCallback, useMemo, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { useAccount } from 'wagmi';
import { BadgeCheck, ClipboardCheck, SearchX, Target, Wallet } from 'lucide-react';
import { Button, EmptyState, ErrorState, LoadMore, UnavailableState } from '@/ui/primitives';
import { useAuthModal } from '@/shell/auth-modal-store';
import { statsByPool, useStatsBatch } from '@/core/market/use-stats-batch';
import { useWalletIdentities } from '@/core/market/use-wallet-identities';
import { marketLimits } from '@/page-modules/token/market-session';
import { bountiesContract, type Bounty } from './bounties-contract';
import { BountiesHeader, CreateBountyButton, useCreateBountyGate } from './bounties-header';
import { BountiesControls, arrangeBounties, defaultBountyListControls, type BountyListControls } from './bounties-controls';
import { BountyListHeader, BountyRow } from './bounty-row';
import { useBountyValuations } from './bounty-reward';
import { BountiesStats } from './bounties-stats';
import { BountiesTabs, bountiesTabPrefix, bountyTabCopy, bountyTabCounts, isBountyTab, type BountyTab } from './bounties-tabs';
import { BountyCard, BountyCardSkeleton } from './bounty-card';
import { BountyHighlights } from './highest-value-rail';
import { useBounties, useBountiesAvailability, useBountiesStats } from './use-bounties';
import { useSessionWallet } from './use-bounty-mutations';
import { useGatewaySessionOperations } from '@/core/market/operations';

const emptyIcon: Record<BountyTab, typeof Target> = { open: Target, reviewing: ClipboardCheck, paid: BadgeCheck, mine: Target };
const emptyBody: Record<BountyTab, string> = {
  open: 'Post a task with a USDL reward and let the community deliver',
  reviewing: 'Bounties show up here once submissions close and the creator picks winners',
  paid: 'Paid bounties and their winners show up here',
  mine: 'Bounties you create show up here',
};

const gridClass = 'grid grid-cols-1 gap-4 mmd:grid-cols-2 xl:grid-cols-3';
/** A state in the list's place: a hairline card. */
const stateCard = 'rounded-sm border border-surface-3 bg-surface-1';
/** The create action heading the side column from xl: full width, 40 px, 8 px radius. */
const sideActionClass = 'w-full h-10 rounded-xs';

function SkeletonGrid({ count = 1 }: { count?: number }) {
  return (
    <div className={gridClass} aria-busy="true">
      <span className="sr-only">Loading bounties</span>
      {Array.from({ length: count }).map((_, index) => <BountyCardSkeleton key={index} />)}
    </div>
  );
}

/**
 * The loaded bounties after search, filter and order, as list rows (cards on
 * phones) or as the card grid. Reads the batched pool stats, the creator
 * identities and the reward valuations once for the whole list.
 */
function BountyResults({ items, controls, onClear, now }: { items: Bounty[]; controls: BountyListControls; onClear(): void; now?: number }) {
  const valuations = useBountyValuations(items);
  const arranged = useMemo(() => arrangeBounties(items, controls, valuations.valuationOf, now), [items, controls, valuations, now]);
  const pools = useMemo(() => [...new Set(arranged.flatMap(item => (item.poolAddress ? [item.poolAddress.toLowerCase()] : [])))].slice(0, marketLimits.rankingPage), [arranged]);
  const batch = useStatsBatch(pools);
  const stats = useMemo(() => statsByPool(batch.data), [batch.data]);
  const identities = useWalletIdentities(arranged.map(item => item.creatorWallet));
  if (arranged.length === 0) {
    return (
      <div className={stateCard}>
        <EmptyState icon={SearchX} title="No bounties match" body="Try another word or clear the filters" action={<Button variant="secondary" size="md" onClick={onClear}>Clear search and filters</Button>} announce />
      </div>
    );
  }
  const props = (item: Bounty) => {
    const identity = identities.identities[item.creatorWallet.toLowerCase()];
    return {
      bounty: item,
      creator: { label: identities.label(item.creatorWallet), avatarUrl: identity?.avatarUrl ?? null },
      stats: item.poolAddress ? stats.get(item.poolAddress.toLowerCase()) ?? null : null,
      now,
    };
  };
  if (controls.view === 'grid') {
    return (
      <div data-view="grid" className={gridClass}>
        {arranged.map(item => <BountyCard key={item.bountyId} {...props(item)} />)}
      </div>
    );
  }
  return (
    <div data-view="list" data-region="bounty-rows" className="flex flex-col gap-3 lg:gap-0 lg:rounded-sm lg:border lg:border-surface-3 lg:bg-surface-1">
      <BountyListHeader />
      {arranged.map(item => <BountyRow key={item.bountyId} {...props(item)} />)}
    </div>
  );
}

export default function BountiesHome({ requestedTab }: { requestedTab: string | null }) {
  const router = useRouter();
  const pathname = usePathname();
  const tab: BountyTab = isBountyTab(requestedTab) ? requestedTab : 'open';
  const { address } = useAccount();
  const { openModal } = useAuthModal();

  const availability = useBountiesAvailability();
  const serviceUp = availability.loadable.state === 'ready';
  const openList = useBounties({ state: 'open' }, { enabled: serviceUp });
  const activeList = useBounties(tab === 'mine' ? {} : { state: tab }, { enabled: serviceUp });
  const serviceDown = availability.loadable.state === 'unsupported' || availability.loadable.state === 'error';
  const paidList = useBounties({ state: 'paid' }, { enabled: serviceUp });
  const reviewingList = useBounties({ state: 'reviewing' }, { enabled: serviceUp });
  const stats = useBountiesStats(serviceUp);
  const sessionOperations = useGatewaySessionOperations();
  const sessionWallet = useSessionWallet();
  const gate = useCreateBountyGate(availability.loadable, sessionOperations !== null && sessionWallet !== null);

  const items = useMemo(() => (tab === 'mine' ? bountiesContract.mine(activeList.items, address) : activeList.items), [tab, activeList.items, address]);
  const statsOpenCount = stats.state === 'ready' ? stats.data.data.openCount : null;
  const counts = bountyTabCounts({ statsOpenCount, open: openList, paid: paidList, reviewing: reviewingList, active: { tab, complete: activeList.complete, count: items.length } });

  const selectTab = useCallback((next: BountyTab) => {
    if (next === 'mine' && !address) { openModal('Connect wallet to see your bounties'); return; }
    router.replace(next === 'open' ? pathname : `${pathname}?tab=${next}`, { scroll: false });
  }, [address, openModal, pathname, router]);

  const panelIds = { panel: `${bountiesTabPrefix}-panel-${tab}`, tab: `${bountiesTabPrefix}-tab-${tab}` };
  const copy = bountyTabCopy[tab];
  const [controls, setControls] = useState<BountyListControls>(defaultBountyListControls);
  const clearControls = useCallback(() => setControls(current => ({ ...current, query: '', reward: 'all' })), []);
  const showControls = serviceUp && !(tab === 'mine' && !address);

  let content: React.ReactNode;
  if (availability.loadable.state === 'loading') content = <SkeletonGrid />;
  else if (availability.loadable.state === 'unsupported') {
    content = <div className={stateCard}><UnavailableState title="Bounties" plural operation={availability.loadable.operation} status={availability.loadable.status} notServed={availability.loadable.notServed} error={availability.loadable.error} message="Check back soon" onRetry={availability.retry} /></div>;
  } else if (availability.loadable.state === 'error') {
    content = <div className={stateCard}><ErrorState title="Bounties can't load right now" message="Something went wrong, try again" onRetry={availability.retry} /></div>;
  } else if (tab === 'mine' && !address) {
    content = <div className={stateCard}><EmptyState icon={Wallet} title="Connect wallet to see your bounties" body="Bounties you create show up here" action={<Button variant="inverse" size="md" onClick={() => openModal('Connect wallet to see your bounties')}>Connect wallet</Button>} /></div>;
  } else if (activeList.loadable.state === 'loading') content = <SkeletonGrid />;
  else if (activeList.loadable.state === 'unsupported') {
    content = <div className={stateCard}><UnavailableState title="Bounties" plural operation={activeList.loadable.operation} status={activeList.loadable.status} notServed={activeList.loadable.notServed} error={activeList.loadable.error} onRetry={activeList.refetch} /></div>;
  } else if (activeList.loadable.state === 'error') {
    content = <div className={stateCard}><ErrorState title="Bounties can't load right now" message="Something went wrong, try again" onRetry={activeList.loadable.retry} /></div>;
  } else if (items.length === 0 && !activeList.hasMore) {
    content = (
      <div className={stateCard}>
        <EmptyState
          icon={emptyIcon[tab]}
          title={copy.empty}
          body={emptyBody[tab]}
          action={tab === 'open' || tab === 'mine' ? <CreateBountyButton gate={gate} label="Create bounty" variant="secondary" /> : undefined}
          announce
        />
      </div>
    );
  } else {
    content = (
      <div className="flex flex-col gap-4">
        <BountyResults items={items} controls={controls} onClear={clearControls} />
        <LoadMore onLoadMore={activeList.loadMore} hasMore={activeList.hasMore} loading={activeList.loadingMore} auto={false} endLabel="No more bounties" />
      </div>
    );
  }

  const statsProps = { stats, openCount: openList.complete ? openList.items.length : null, openLoading: serviceUp && openList.loadable.state === 'loading', serviceDown };

  return (
    <div className="@container/bounties mx-auto flex w-full max-w-content-narrow-max-width flex-col px-4 pb-24 pt-5 md:pb-6">
      {/*
        One grid: the main column (title band, tabs, controls, list) and from
        xl a side column that starts with the create action level with the
        figure tiles, then the highlight cards. Below xl the action sits full
        width under the tiles and the highlight cards follow the list.
      */}
      <div className="grid grid-cols-1 gap-4 md:gap-5 xl:grid-cols-[minmax(0,1fr)_var(--spacing-right-rail-width)] xl:gap-x-7">
        <BountiesHeader
          tab={tab}
          gate={gate}
          stats={<BountiesStats {...statsProps} variant="chips" />}
          actionClassName="xl:hidden"
          className="min-w-0 xl:col-start-1 xl:row-start-1"
        />
        <div data-region="bounty-side-action" className="hidden min-w-0 xl:col-start-2 xl:row-start-1 xl:flex xl:self-end xl:pb-1.5">
          <CreateBountyButton gate={gate} label="Create bounty" className={sideActionClass} />
        </div>
        <BountiesTabs active={tab} onChange={selectTab} counts={counts} mineLocked={!address} className="min-w-0 max-sm:[&_[role=tablist]]:justify-between max-sm:[&_[role=tablist]]:gap-1 max-sm:[&_[role=tab]]:px-0 max-sm:[&_[role=tab]]:gap-1 max-sm:[&_[role=tab]]:text-sm xl:col-start-1 xl:row-start-2" />
        <div role="tabpanel" id={panelIds.panel} aria-labelledby={panelIds.tab} tabIndex={0} data-region="bounty-list" className="flex min-w-0 flex-col gap-4 xl:col-start-1 xl:row-start-3">
          {showControls ? <BountiesControls value={controls} onChange={setControls} /> : null}
          {content}
        </div>
        <aside aria-label="Bounty highlights" data-region="bounty-highlights" className="min-w-0 xl:sticky xl:top-4 xl:col-start-2 xl:row-span-2 xl:row-start-2 xl:self-start">
          <BountyHighlights enabled={serviceUp} serviceDown={serviceDown} />
        </aside>
      </div>
    </div>
  );
}
