// @vitest-environment jsdom
import React, { act } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createRoot, type Root } from 'react-dom/client';

const wallet = '0x1dae78b53c9f39930a2ff2b6b7aac12ec75fb154';
const state = vi.hoisted(() => ({ owner: false, valid: true }));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: () => {}, push: () => {} }),
  usePathname: () => '/profile/0x1dae78b53c9f39930a2ff2b6b7aac12ec75fb154',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('./use-account-session', () => ({
  useAccountSession: () => ({ signOut: async () => {}, authenticate: async () => {}, authenticating: false, error: null, session: null }),
}));
vi.mock('./use-profile-data', () => ({
  useProfileData: () => ({
    isValidWallet: state.valid,
    isOwner: state.owner,
    myAddress: null,
    profile: { displayName: 'Ada', bio: 'Builds coins', socials: {}, createdAt: null },
    avatarUrl: null,
    bannerUrl: null,
    profileLoading: false,
    profileError: null,
    refreshProfile: () => {},
  }),
}));
vi.mock('@/widgets/social/follow-button', () => ({ FollowButton: () => <button type="button">Follow</button> }));
vi.mock('./profile-stats', () => ({ default: () => <dl data-testid="stats"><dt>Followers</dt><dd>12</dd></dl> }));
vi.mock('./wallets-expander', () => ({ default: ({ className }: { className?: string }) => <div data-testid="wallets" className={className}>Wallets</div> }));
vi.mock('./share-profile-button', () => ({ default: () => <button type="button" aria-label="Share profile">Share</button> }));
vi.mock('./account-panel', () => ({ default: () => <section data-testid="account">Account</section> }));
vi.mock('./account-preferences', () => ({ default: () => null }));
vi.mock('./positions-tab', () => ({ default: () => null }));
vi.mock('./referrals-tab', () => ({ default: () => null }));
vi.mock('./profile-edit-modal', () => ({ default: () => null }));
vi.mock('../rewards/rewards-view', () => ({ default: () => null }));
vi.mock('../home/watchlist-widget', () => ({ WatchlistWidget: () => null }));

const { default: ProfileView } = await import('./profile-view');

beforeAll(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });

let mounted: { root: Root; container: HTMLDivElement } | null = null;
function mount(node: React.ReactElement): HTMLDivElement {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => root.render(node));
  mounted = { root, container };
  return container;
}
afterEach(() => {
  if (!mounted) return;
  act(() => mounted!.root.unmount());
  mounted.container.remove();
  mounted = null;
  state.owner = false;
  state.valid = true;
});

const blocks = () => ({
  placesIssueNotice: true,
  left: <section data-testid="board">Top traders</section>,
  headerSummary: <section data-testid="portfolio">Portfolio value</section>,
  centerExtra: <section data-testid="pnl" className="px-4">Realized</section>,
  rightExtra: <section data-testid="top-trades">Top trades</section>,
  panels: { open: <p data-testid="open-list">Open list</p> },
});

function col(container: Element, name: string): Element {
  return container.querySelector(`[data-profile-col="${name}"]`)!;
}

describe('profile view in three cards', () => {
  it('profileViewPersonCardHoldsIdentityAndSmallCards', () => {
    const container = mount(<ProfileView walletAddress={wallet} blocks={blocks} />);
    const person = col(container, 'person');
    expect(person.querySelector('h1')?.textContent).toBe('Ada');
    expect(person.querySelector('[data-testid="stats"]')).not.toBeNull();
    expect(person.querySelector('[data-profile-actions]')?.textContent).toContain('Follow');
    const stack = person.querySelector('[data-profile-stack]')!;
    expect(stack).not.toBeNull();
    // Small cards 12 px apart: wallets, realized and unrealized, then the leaderboard row.
    expect(stack.className.split(/\s+/)).toEqual(expect.arrayContaining(['flex', 'flex-col', 'gap-3']));
    const order = ['wallets', 'pnl'].map(id => stack.querySelector(`[data-testid="${id}"]`));
    expect(order.every(Boolean)).toBe(true);
    expect(order[0]!.compareDocumentPosition(order[1]!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const row = stack.querySelector('a[data-profile-leaderboard-row]')!;
    expect(order[1]!.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('profileViewLeaderboardRowOpensLeaderboard', () => {
    const container = mount(<ProfileView walletAddress={wallet} blocks={blocks} />);
    const row = col(container, 'person').querySelector('a[data-profile-leaderboard-row]')!;
    expect(row.getAttribute('href')).toBe('/leaderboard');
    expect(row.textContent).toContain('Leaderboard');
    expect(row.querySelector('svg')).not.toBeNull();
  });

  it('profileViewDropsProductWideLeaderboard', () => {
    const container = mount(<ProfileView walletAddress={wallet} blocks={blocks} />);
    expect(container.querySelector('[data-testid="board"]')).toBeNull();
    expect(container.textContent).not.toContain('Top traders');
    expect(container.querySelector('aside[aria-label="Leaderboard"]')).toBeNull();
    // An invalid profile keeps its present state.
    act(() => mounted!.root.unmount());
    mounted!.container.remove();
    mounted = null;
    state.valid = false;
    const invalid = mount(<ProfileView walletAddress="nope" blocks={blocks} />);
    expect(invalid.querySelector('h1')?.textContent).toBe('This profile does not exist');
    expect(invalid.querySelector('[data-profile-layout]')).toBeNull();
  });

  it('profileViewMoneyCardHoldsPortfolioThenTabs', () => {
    const container = mount(<ProfileView walletAddress={wallet} blocks={blocks} />);
    const money = col(container, 'money');
    const portfolio = money.querySelector('[data-testid="portfolio"]')!;
    const tablist = money.querySelector('[role="tablist"]')!;
    expect(portfolio).not.toBeNull();
    expect(tablist).not.toBeNull();
    expect(portfolio.compareDocumentPosition(tablist) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(Array.from(tablist.querySelectorAll('[role="tab"]')).map(tab => tab.textContent)).toEqual(['Open', 'Closed', 'Replies', 'Activity']);
    expect(money.querySelector('[data-testid="open-list"]')).not.toBeNull();
    // The person blocks are not in the money card.
    expect(money.querySelector('h1')).toBeNull();
    expect(money.querySelector('[data-testid="pnl"]')).toBeNull();
  });

  it('profileViewRightCardHoldsTopTrades', () => {
    const container = mount(<ProfileView walletAddress={wallet} blocks={blocks} />);
    const right = col(container, 'right');
    expect(right.getAttribute('aria-label')).toBe('Top trades');
    expect(right.querySelector('[data-testid="top-trades"]')).not.toBeNull();
    expect(right.querySelector('[data-testid="account"]')).toBeNull();
    act(() => { state.owner = true; mounted!.root.render(<ProfileView walletAddress={wallet} blocks={blocks} />); });
    const ownerRight = col(container, 'right');
    expect(ownerRight.getAttribute('aria-label')).toBe('Account and top trades');
    const account = ownerRight.querySelector('[data-testid="account"]')!;
    expect(account.compareDocumentPosition(ownerRight.querySelector('[data-testid="top-trades"]')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // The owner keeps Edit profile among the person card's actions.
    expect(col(container, 'person').querySelector('[data-profile-actions]')?.textContent).toContain('Edit profile');
  });
});
