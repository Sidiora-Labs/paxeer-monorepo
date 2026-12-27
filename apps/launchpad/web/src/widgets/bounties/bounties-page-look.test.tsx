// @vitest-environment jsdom
import React, { act } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { Loadable } from '@/core/market/unsupported';
import { bountiesContract, type BountiesStatsResponse, type Bounty } from './bounties-contract';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/bounties',
}));
vi.mock('wagmi', () => ({ useAccount: () => ({ address: undefined }) }));
vi.mock('@/core/market/use-stats-batch', () => ({ useStatsBatch: () => ({ data: undefined }), statsByPool: () => new Map() }));
vi.mock('@/core/market/use-wallet-identities', () => ({ useWalletIdentities: () => ({ identities: {}, label: (wallet: string) => `${wallet.slice(0, 6)}…` }) }));
vi.mock('@/core/market/use-pool-snapshot', () => ({ usePoolSnapshot: () => ({ data: undefined, isPending: false }) }));
vi.mock('@/core/market/operations', () => ({
  useGatewaySessionOperations: () => null,
  useOperations: () => ({ call: () => new Promise(() => {}) }),
  useGatewayOperations: () => ({ call: () => new Promise(() => {}) }),
}));
vi.mock('@/page-modules/token/market-session', () => ({ marketLimits: { rankingPage: 24 } }));
vi.mock('./use-bounty-mutations', () => ({ useSessionWallet: () => null }));

const lists: Record<string, Bounty[]> = { open: [], paid: [], all: [] };
const statsState: { value: Loadable<BountiesStatsResponse> } = { value: { state: 'loading' } };
vi.mock('./use-bounties', () => ({
  useBountiesAvailability: () => ({ loadable: { state: 'ready', data: { generatedAt: '2026-12-11T00:00:00Z' } }, retry: () => {} }),
  useBounties: (filter: { state?: string }) => {
    const items = lists[filter.state ?? 'all'] ?? [];
    return { items, loadable: { state: 'ready', data: items }, complete: true, hasMore: false, loadMore: () => {}, loadingMore: false, refetch: () => {} };
  },
  useBountiesStats: () => statsState.value,
}));

const { default: BountiesHome } = await import('./bounties-home');
const { BountiesHeader, useCreateBountyGate } = await import('./bounties-header');
const { BountiesStats } = await import('./bounties-stats');
const { BountyRow } = await import('./bounty-row');
const { arrangeBounties } = await import('./bounties-controls');
const { HighestValueRail, RecentlyPaidCard } = await import('./highest-value-rail');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

const NOW = Date.parse('2026-12-11T12:00:00Z');
const HOUR = 3600_000;
const pool = '0x2222222222222222222222222222222222222222';
function bounty(index: number, overrides: Partial<Bounty> = {}): Bounty {
  return {
    bountyId: `b-${index}`,
    title: `Bounty number ${index}`,
    description: `Task ${index}`,
    creatorWallet: `0x${String(index).padStart(40, '1')}`,
    assetAddress: bountiesContract.usdlAddress,
    budgetRaw: String((index + 1) * 1_000_000),
    rewardUsdlRaw: String((index + 1) * 1_000_000),
    poolAddress: null,
    state: 'open',
    deadlineAt: new Date(NOW + (100 - index) * HOUR).toISOString(),
    submissionsCount: index * 2,
    likesCount: index + 3,
    ...overrides,
  };
}

const mounted: Array<{ root: Root; container: HTMLDivElement }> = [];
function mount(node: React.ReactElement): HTMLDivElement {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  act(() => root.render(<QueryClientProvider client={client}>{node}</QueryClientProvider>));
  mounted.push({ root, container });
  return container;
}
afterEach(() => {
  for (const { root, container } of mounted.splice(0)) {
    act(() => root.unmount());
    container.remove();
  }
  lists.open = [];
  lists.paid = [];
  lists.all = [];
  statsState.value = { state: 'loading' };
});

const classesOf = (element: Element | null | undefined) => (element?.getAttribute('class') ?? '').split(/\s+/);

const statsReady: Loadable<BountiesStatsResponse> = {
  state: 'ready',
  data: {
    data: { openCount: 8, submissionsCount: 42, unclaimedPoolUsdlRaw: '13000000000', paidOutUsdlRaw: '1000000000000' },
    generatedAt: '2026-12-11T00:00:00Z', nextCursor: null, quality: 'complete', requestId: 'r', revision: null, watermark: null,
  } as BountiesStatsResponse,
};

function HeaderHarness() {
  const gate = useCreateBountyGate({ state: 'ready', data: { generatedAt: 'x' } }, true);
  return <BountiesHeader tab="open" gate={gate} stats={<BountiesStats stats={statsReady} openCount={null} />} />;
}

describe('bounties screen look', () => {
  it('headBandShowsTheTitleAt32pxAndTheFiguresAsTiles', () => {
    const container = mount(<HeaderHarness />);
    const h1 = container.querySelector('h1');
    expect(classesOf(h1)).toEqual(expect.arrayContaining(['text-2xl', 'font-bold']));
    const tiles = [...container.querySelectorAll('[data-stat]')];
    expect(tiles).toHaveLength(4);
    for (const tile of tiles) {
      expect(classesOf(tile)).toEqual(expect.arrayContaining(['rounded-xs', 'border', 'border-surface-3', 'px-3', 'min-h-13']));
      expect(classesOf(tile.querySelector('dd'))).toEqual(expect.arrayContaining(['text-md', 'font-semibold']));
      expect(classesOf(tile.querySelector('dt'))).toEqual(expect.arrayContaining(['uppercase', 'text-text-muted']));
    }
    // Money figures carry the gain colour.
    expect(classesOf(tiles[1].querySelector('[data-numeric]'))).toContain('text-success');
    expect(classesOf(tiles[3].querySelector('[data-numeric]'))).toContain('text-success');
    expect(classesOf(tiles[0].querySelector('[data-numeric]'))).not.toContain('text-success');
    // Phones: two by two.
    expect(classesOf(container.querySelector('dl'))).toEqual(expect.arrayContaining(['grid', 'grid-cols-2', 'gap-2']));
  });

  it('sideColumnStartsWithTheFullWidthCreateAction', () => {
    const container = mount(<BountiesHome requestedTab={null} />);
    const side = container.querySelector('[data-region="bounty-side-action"]');
    expect(classesOf(side)).toEqual(expect.arrayContaining(['xl:col-start-2', 'xl:row-start-1']));
    const action = side?.querySelector('a, button');
    expect(action?.textContent).toBe('Create bounty');
    expect(classesOf(action)).toEqual(expect.arrayContaining(['w-full', 'h-10', 'rounded-xs', 'bg-accent', 'text-on-accent']));
    // Below xl the same action sits full width under the tiles; the floating pill is gone.
    const headerAction = container.querySelector('[data-region="bounty-header-action"]');
    expect(classesOf(headerAction)).toContain('xl:hidden');
    expect(classesOf(headerAction?.querySelector('a, button'))).toEqual(expect.arrayContaining(['w-full', 'md:w-auto']));
    expect(container.querySelector('[data-testid="post-bounty-fab"]')).toBeNull();
    const grid = side?.parentElement;
    expect(grid?.className).toContain('xl:gap-x-7');
  });

  it('controlRowShowsWhileTheTabIsEmpty', () => {
    const container = mount(<BountiesHome requestedTab={null} />);
    const row = container.querySelector('[data-region="bounty-controls"]');
    expect(row).not.toBeNull();
    const search = row?.querySelector('input[type="search"]');
    expect(search?.closest('.sl-field')).not.toBeNull();
    expect(classesOf(search?.closest('.sl-field'))).toEqual(expect.arrayContaining(['min-h-control-height-md', 'rounded-xs']));
    const sorts = [...(row?.querySelectorAll('[role="group"][aria-label="Sort bounties"] button') ?? [])];
    expect(sorts.map(button => button.textContent)).toEqual(['Default', 'Highest reward', 'Ending soon']);
    expect(sorts[0].getAttribute('aria-pressed')).toBe('true');
    expect(classesOf(sorts[0])).toEqual(expect.arrayContaining(['border-accent', 'bg-accent-soft', 'text-accent', 'rounded-xs', 'min-h-control-height-md']));
    expect(classesOf(sorts[1])).toEqual(expect.arrayContaining(['border-surface-3']));
    const filters = row?.querySelector('[data-filters-toggle]');
    expect(filters?.textContent).toContain('Filters');
    expect(filters?.querySelector('svg')).not.toBeNull();
    expect(row?.querySelector('[role="radiogroup"][aria-label="Bounty layout"]')?.querySelectorAll('[role="radio"]')).toHaveLength(2);
  });

  it('emptyStateSitsInAHairlineCard', () => {
    const container = mount(<BountiesHome requestedTab={null} />);
    const panel = container.querySelector('[data-region="bounty-list"]');
    const card = [...(panel?.children ?? [])].find(child => child.textContent?.includes('No open bounties yet'));
    expect(classesOf(card)).toEqual(expect.arrayContaining(['border', 'border-surface-3', 'bg-surface-1', 'rounded-sm']));
    expect(card?.textContent).toContain('Create bounty');
  });

  it('rowsCarryStatusPillRewardAuthorChipAndLikes', () => {
    const open = bounty(1, { deadlineAt: new Date(NOW + 200 * HOUR).toISOString(), poolAddress: pool });
    const ending = bounty(2, { deadlineAt: new Date(NOW + 5 * HOUR).toISOString() });
    const container = mount(<>
      <BountyRow bounty={open} creator={{ label: 'maker', avatarUrl: null }} now={NOW} />
      <BountyRow bounty={ending} now={NOW} />
    </>);
    const rows = [...container.querySelectorAll('[data-bounty-row]')];
    expect(rows).toHaveLength(2);
    expect(classesOf(rows[0])).toEqual(expect.arrayContaining(['lg:grid', 'lg:min-h-22', 'lg:items-start', 'border-surface-3']));
    const pill = rows[0].querySelector('[data-status]');
    expect(pill?.textContent).toBe('Open');
    expect(classesOf(pill)).toEqual(expect.arrayContaining(['h-5', 'rounded-pill', 'uppercase', 'font-bold', 'bg-success', 'text-on-success', 'self-start', 'lg:justify-self-start']));
    expect(classesOf(rows[1].querySelector('[data-status]'))).toEqual(expect.arrayContaining(['bg-warning', 'text-on-warning']));
    expect(classesOf(rows[0].querySelector('h3'))).toEqual(expect.arrayContaining(['line-clamp-2', 'text-md', 'font-semibold']));
    expect(rows[0].textContent).toContain('maker');
    expect(rows[0].querySelector('a[href^="/coin/"]')).not.toBeNull();
    const reward = rows[0].querySelector('[data-reward-layout="stacked"]');
    expect(classesOf(reward?.firstElementChild)).toEqual(expect.arrayContaining(['text-success', 'font-semibold']));
    expect(reward?.textContent).toContain('USDL');
    expect(rows[0].querySelector('[data-likes] svg')).not.toBeNull();
    expect(rows[0].querySelector('[data-likes]')?.textContent).toContain('4');
    expect(rows[0].querySelector('[data-submissions]')?.textContent).toContain('2');
    expect(rows[0].querySelector('time')).not.toBeNull();
  });

  it('listShowsCaptionsAndRowsAndTheControlsReorderThem', ({ onTestFinished }) => {
    vi.useFakeTimers({ toFake: ['Date'], now: NOW });
    onTestFinished(() => { vi.useRealTimers(); });
    lists.open = [bounty(1), bounty(2, { assetAddress: '0x3333333333333333333333333333333333333333', rewardUsdlRaw: '90000000' }), bounty(3)];
    const container = mount(<BountiesHome requestedTab={null} />);
    const header = container.querySelector('[data-list-header]');
    expect([...(header?.children ?? [])].map(cell => cell.textContent)).toEqual(['Status', 'Bounty', 'Reward', 'Time left', 'Submissions', 'Likes']);
    expect(classesOf(header)).toContain('sl-hairline');
    const titles = () => [...container.querySelectorAll('[data-bounty-row] h3')].map(h3 => h3.textContent);
    expect(titles()).toEqual(['Bounty number 1', 'Bounty number 2', 'Bounty number 3']);
    const sort = (label: string) => [...container.querySelectorAll('[aria-label="Sort bounties"] button')].find(button => button.textContent === label) as HTMLButtonElement;
    act(() => sort('Highest reward').click());
    expect(titles()).toEqual(['Bounty number 2', 'Bounty number 3', 'Bounty number 1']);
    act(() => sort('Ending soon').click());
    expect(titles()).toEqual(['Bounty number 3', 'Bounty number 2', 'Bounty number 1']);
    const input = container.querySelector('input[type="search"]') as HTMLInputElement;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    act(() => { setter.call(input, 'number 1'); input.dispatchEvent(new Event('input', { bubbles: true })); });
    expect(titles()).toEqual(['Bounty number 1']);
    act(() => { setter.call(input, 'nothing like it'); input.dispatchEvent(new Event('input', { bubbles: true })); });
    expect(container.textContent).toContain('No bounties match');
    act(() => ([...container.querySelectorAll('button')].find(button => button.textContent === 'Clear search and filters') as HTMLButtonElement).click());
    expect(titles()).toHaveLength(3);
    act(() => (container.querySelector('[data-filters-toggle]') as HTMLButtonElement).click());
    act(() => ([...container.querySelectorAll('[aria-label="Reward filter"] button')].find(button => button.textContent === 'Coin rewards') as HTMLButtonElement).click());
    expect(titles()).toEqual(['Bounty number 2']);
    act(() => (container.querySelector('[role="radio"][aria-label="Grid"]') as HTMLButtonElement).click());
    expect(container.querySelector('[data-view="grid"] article')).not.toBeNull();
    expect(container.querySelector('[data-bounty-row]')).toBeNull();
  });

  it('arrangeBountiesKeepsServiceOrderByDefaultAndPutsEndedLast', () => {
    const items = [bounty(1, { deadlineAt: new Date(NOW - HOUR).toISOString() }), bounty(2), bounty(3, { deadlineAt: undefined })];
    const none = () => null;
    expect(arrangeBounties(items, { query: '', sort: 'listed', reward: 'all' }, none, NOW).map(item => item.bountyId)).toEqual(['b-1', 'b-2', 'b-3']);
    expect(arrangeBounties(items, { query: '', sort: 'ending', reward: 'all' }, none, NOW).map(item => item.bountyId)).toEqual(['b-2', 'b-1', 'b-3']);
    expect(arrangeBounties(items, { query: 'TASK 2', sort: 'listed', reward: 'all' }, none, NOW).map(item => item.bountyId)).toEqual(['b-2']);
  });

  it('sideCardsDrawTheFeaturedEntryRankRowsAndPayoutRows', () => {
    lists.open = [bounty(1), bounty(5), bounty(3)];
    lists.paid = [bounty(7, { state: 'paid' }), bounty(8, { state: 'paid' })];
    const container = mount(<><HighestValueRail now={NOW} /><RecentlyPaidCard /></>);
    const [highest, paid] = [...container.querySelectorAll('section')];
    expect(classesOf(highest)).toEqual(expect.arrayContaining(['rounded-md', 'bg-surface-1', 'p-4']));
    const featured = highest.querySelector('[data-featured]');
    expect(classesOf(featured)).toEqual(expect.arrayContaining(['border', 'border-accent-soft-strong', 'bg-accent-soft']));
    expect(featured?.textContent).toContain('Bounty number 5');
    expect(classesOf(featured?.querySelector('[data-numeric].text-success'))).toEqual(expect.arrayContaining(['text-xl', 'font-bold']));
    const ranks = [...highest.querySelectorAll('[data-rank-row]')];
    expect(ranks).toHaveLength(2);
    expect(classesOf(ranks[0])).toContain('min-h-11');
    expect(classesOf(ranks[0].querySelector('[data-numeric].text-success'))).toContain('font-semibold');
    expect(highest.querySelector('a[href="/bounties?tab=open"]')?.textContent).toBe('All open');
    const payouts = [...paid.querySelectorAll('[data-payout-row]')];
    expect(payouts).toHaveLength(2);
    expect(classesOf(payouts[0])).toContain('min-h-9');
    expect(payouts[0].querySelector('[class*="size-avatar-sm"]')).not.toBeNull();
    expect(payouts[0].querySelector('.text-success')).not.toBeNull();
  });

  it('sideCardsWithNothingKeepTheirSentenceCentredAndMuted', () => {
    const container = mount(<><HighestValueRail /><RecentlyPaidCard /></>);
    const sentences = [...container.querySelectorAll('[data-empty-sentence]')];
    expect(sentences.map(sentence => sentence.textContent)).toEqual([
      'No open bounties yetThe biggest rewards show up here first',
      'No bounties paid out yetPaid rewards show up here',
    ]);
    for (const sentence of sentences) {
      expect(classesOf(sentence)).toContain('text-center');
      for (const line of sentence.querySelectorAll('p')) expect(classesOf(line)).toContain('text-text-muted');
    }
  });

  it('phoneOrderPutsTheHighlightsAfterTheListAndStacksThem', () => {
    const container = mount(<BountiesHome requestedTab={null} />);
    const list = container.querySelector('[data-region="bounty-list"]')!;
    const aside = container.querySelector('[data-region="bounty-highlights"]')!;
    expect(list.compareDocumentPosition(aside) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(classesOf(aside)).not.toContain('order-1');
    expect(classesOf(list)).not.toContain('order-2');
  });
});
