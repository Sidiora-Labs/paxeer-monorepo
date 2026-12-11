// @vitest-environment jsdom
import React, { act } from 'react';
import { afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { createRoot, type Root } from 'react-dom/client';
import { closeAuthModal, useAuthModal } from '@/shell/auth-modal-store';
import BountiesHome from './bounties-home';

const replace = vi.fn();

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace, push: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/bounties',
}));
vi.mock('wagmi', () => ({ useAccount: () => ({ address: undefined }) }));
vi.mock('@/core/market/use-stats-batch', () => ({ useStatsBatch: () => ({ data: undefined }), statsByPool: () => new Map() }));
vi.mock('@/core/market/use-wallet-identities', () => ({ useWalletIdentities: () => ({ identities: {}, label: (wallet: string) => wallet }) }));
vi.mock('@/core/market/operations', () => ({ useGatewaySessionOperations: () => null }));
vi.mock('@/page-modules/token/market-session', () => ({ marketLimits: { rankingPage: 24 } }));
vi.mock('./use-bounty-mutations', () => ({ useSessionWallet: () => null }));
vi.mock('./bounties-header', () => ({
  BountiesHeader: () => null,
  CreateBountyButton: () => null,
  CreateBountyFab: () => null,
  useCreateBountyGate: () => ({}),
}));
vi.mock('./bounties-stats', () => ({ BountiesStats: () => null }));
vi.mock('./highest-value-rail', () => ({ BountyHighlights: () => null }));
vi.mock('./bounty-card', () => ({ BountyCard: () => null, BountyCardSkeleton: () => null }));
vi.mock('./use-bounties', () => ({
  useBountiesAvailability: () => ({ loadable: { state: 'ready', data: { generatedAt: '2026-12-11T00:00:00Z' } }, retry: () => {} }),
  useBounties: () => ({
    items: [],
    loadable: { state: 'ready', data: { items: [] } },
    complete: true,
    hasMore: false,
    loadMore: () => {},
    loadingMore: false,
    refetch: () => {},
  }),
  useBountiesStats: () => ({ state: 'loading' }),
}));

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let modal: { open: boolean; reason: string | null } = { open: false, reason: null };
function ModalProbe() {
  const { open, reason } = useAuthModal();
  modal = { open, reason };
  return null;
}

const mounted: Array<{ root: Root; container: HTMLDivElement }> = [];
function mount(requestedTab: string | null): HTMLDivElement {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => root.render(<><BountiesHome requestedTab={requestedTab} /><ModalProbe /></>));
  mounted.push({ root, container });
  return container;
}

beforeEach(() => {
  replace.mockClear();
  act(() => closeAuthModal());
});
afterEach(() => {
  for (const { root, container } of mounted.splice(0)) {
    act(() => root.unmount());
    container.remove();
  }
  act(() => closeAuthModal());
});

function tab(container: HTMLElement, name: string): HTMLButtonElement {
  const found = [...container.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find(item => item.textContent?.startsWith(name));
  if (!found) throw new Error(`no tab ${name}`);
  return found;
}

function press(key: string) {
  const target = document.activeElement as HTMLElement;
  act(() => { target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })); });
}

function expectOnlyFocused(container: HTMLElement, selected: string) {
  expect(document.activeElement).toBe(tab(container, 'Mine'));
  expect(modal.open).toBe(false);
  expect(replace).not.toHaveBeenCalled();
  expect(tab(container, 'Mine').getAttribute('aria-selected')).toBe('false');
  expect(tab(container, selected).getAttribute('aria-selected')).toBe('true');
}

function arrowKeysDoNotOpenTheLockedTab() {
  const fromPaid = mount('paid');
  act(() => tab(fromPaid, 'Paid').focus());
  press('ArrowRight');
  expectOnlyFocused(fromPaid, 'Paid');

  // Leaving the locked tab by arrow still activates the tab it lands on.
  press('ArrowRight');
  expect(document.activeElement).toBe(tab(fromPaid, 'Bounties'));
  expect(replace).toHaveBeenCalledWith('/bounties', { scroll: false });
  expect(modal.open).toBe(false);
  replace.mockClear();

  const fromOpen = mount(null);
  act(() => tab(fromOpen, 'Bounties').focus());
  press('End');
  expectOnlyFocused(fromOpen, 'Bounties');
  press('Home');
  expect(document.activeElement).toBe(tab(fromOpen, 'Bounties'));
  replace.mockClear();
  press('ArrowLeft');
  expectOnlyFocused(fromOpen, 'Bounties');

  // The other tabs keep activating on focus.
  act(() => tab(fromOpen, 'Bounties').focus());
  press('ArrowRight');
  expect(document.activeElement).toBe(tab(fromOpen, 'Reviewing'));
  expect(replace).toHaveBeenCalledWith('/bounties?tab=reviewing', { scroll: false });
  expect(modal.open).toBe(false);
}
test(arrowKeysDoNotOpenTheLockedTab.name, arrowKeysDoNotOpenTheLockedTab);

function enterOnTheLockedTabOpensSignIn() {
  for (const key of ['Enter', ' ']) {
    const container = mount('paid');
    act(() => tab(container, 'Paid').focus());
    press('ArrowRight');
    expect(modal.open).toBe(false);
    press(key);
    expect(modal.open).toBe(true);
    expect(modal.reason).toBe('Connect wallet to see your bounties');
    expect(replace).not.toHaveBeenCalled();
    act(() => closeAuthModal());
  }

  const clicked = mount('paid');
  act(() => tab(clicked, 'Mine').click());
  expect(modal.open).toBe(true);
  expect(replace).not.toHaveBeenCalled();
}
test(enterOnTheLockedTabOpensSignIn.name, enterOnTheLockedTabOpensSignIn);
