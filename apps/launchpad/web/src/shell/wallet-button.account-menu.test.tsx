// @vitest-environment jsdom
import React, { act } from 'react';
import { afterAll, afterEach, beforeAll, expect, test, vi } from 'vitest';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { WagmiProvider } from 'wagmi';
import { connect } from 'wagmi/actions';
import { PathnameContext } from 'next/dist/shared/lib/hooks-client-context.shared-runtime';
import { WalletRuntimeProvider } from '@/core/wallet-sdk/runtime';
import { USDL_ADDRESS } from '@/core/network/contracts';
import { applySurfaceTestStyle } from '@/core/app-foundation/surface-test-style';
import { accountSession } from '@/widgets/profile/account-transport';
import { clearNavigationSession, installNavigationSession, makeNavigationConfig, NAVIGATION_ACCOUNT } from './navigation-session.fixture';
import { closeAccountMenu } from './account-menu-store';
import WalletButton from './wallet-button';
import { BalanceVisibilityProvider, BalanceVisibilityToggle } from '@/widgets/profile/balance-visibility';

const signOut = vi.hoisted(() => ({ fn: vi.fn(async () => {}) }));

vi.mock('@/core/market/use-profile', () => ({
  useProfile: () => ({ data: { displayName: 'Mara Quill', avatarUrl: null } }),
}));
vi.mock('@/widgets/trade/home-chain', () => ({
  homeBalanceReader: () => ({ readBalance: async () => 36_357_687n }),
}));
vi.mock('@/widgets/funding/funding-panel', () => ({ default: () => <p data-panel="receive">Funding panel</p> }));
vi.mock('@/widgets/funding/transfer-panel', () => ({ default: () => <p data-panel="send">Transfer panel</p> }));
vi.mock('@/widgets/wallet-recovery/reconnect-panel', () => ({ default: () => <p data-panel="reconnect">Reconnect panel</p> }));
vi.mock('@/widgets/profile/account-transport', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/widgets/profile/account-transport')>();
  return { ...real, signOutAccount: () => signOut.fn() };
});

const originalFetch = globalThis.fetch;
const requests: string[] = [];
const mounted: Array<{ root: Root; queries: QueryClient }> = [];

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  applySurfaceTestStyle();
  globalThis.fetch = async (input) => {
    requests.push(input instanceof Request ? input.url : String(input));
    throw new TypeError('No network in this suite');
  };
  if (!HTMLElement.prototype.scrollIntoView) HTMLElement.prototype.scrollIntoView = () => {};
});

afterAll(() => {
  globalThis.fetch = originalFetch;
});

afterEach(async () => {
  for (const { root, queries } of mounted.splice(0)) {
    await act(async () => root.unmount());
    queries.clear();
  }
  closeAccountMenu();
  clearNavigationSession();
  document.body.innerHTML = '';
  requests.length = 0;
  signOut.fn.mockReset();
  signOut.fn.mockImplementation(async () => {});
});

async function frames(count = 3) {
  for (let i = 0; i < count; i += 1) await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
}

type RewardRow = { assetAddress: string; claimableRaw: string };

async function renderSignedIn(rewards?: RewardRow[]) {
  const config = makeNavigationConfig();
  const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  mounted.push({ root, queries });
  await act(async () => root.render(
    <WagmiProvider config={config}>
      <QueryClientProvider client={queries}>
        <PathnameContext.Provider value="/">
          <WalletRuntimeProvider>
            <BalanceVisibilityProvider>
              <WalletButton />
              <BalanceVisibilityToggle />
            </BalanceVisibilityProvider>
          </WalletRuntimeProvider>
        </PathnameContext.Provider>
      </QueryClientProvider>
    </WagmiProvider>,
  ));
  await act(async () => { await connect(config, { connector: config.connectors[0] }); });
  await act(async () => installNavigationSession());
  if (rewards) {
    const scope = accountSession()!;
    await act(async () => {
      queries.setQueryData(
        ['private-account', scope.session.sessionId, scope.session.wallet.toLowerCase(), '125', String(scope.epoch), 'rewards', ''],
        { data: { items: rewards.map((row, i) => ({ ...row, claimedRaw: '0', earnedRaw: row.claimableRaw, programId: 'p', rewardId: `r${i}`, sourcePosition: null, wallet: NAVIGATION_ACCOUNT })) }, generatedAt: '', nextCursor: null, quality: 'complete', requestId: 'x', revision: null, watermark: null },
      );
    });
  }
  const avatar = () => container.querySelector<HTMLButtonElement>('button[aria-label^="Account "]');
  await frames();
  expect(avatar()).not.toBeNull();
  return { container, avatar };
}

test('hiding the portfolio also hides the header figure and its accessible text', async () => {
  const { container } = await renderSignedIn();
  const pair = container.querySelector<HTMLElement>('[data-balance-pair]')!;
  await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Hide balances"]')!.click());
  expect(pair.title).toBe('USDL balance hidden');
  expect(pair.getAttribute('aria-label')).toBe('USDL balance hidden, open account menu');
  expect(pair.textContent).toContain('••••••');
  await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Show balances"]')!.click());
  expect(pair.textContent).not.toContain('••••••');
});

async function openMenu(avatar: () => HTMLButtonElement | null) {
  await act(async () => {
    avatar()!.click();
    // The first open may still be loading the dynamic menu after three frames.
    await import('./wallet-modal');
  });
  await frames();
  const menu = document.querySelector<HTMLElement>('[role="menu"][aria-label="Account menu"]');
  expect(menu).not.toBeNull();
  return menu!;
}

const entries = (menu: HTMLElement) =>
  [...menu.querySelectorAll<HTMLElement>('[data-account-entry]')].map(element => element.dataset.accountEntry);

async function avatarOpensAMenuPopoverNotASheet() {
  const { avatar } = await renderSignedIn();
  expect(avatar()!.getAttribute('aria-haspopup')).toBe('menu');
  expect(avatar()!.getAttribute('aria-expanded')).toBe('false');
  const menu = await openMenu(avatar);
  expect(avatar()!.getAttribute('aria-expanded')).toBe('true');
  expect(menu.closest('dialog')).toBeNull();
  expect(document.querySelector('dialog[open]')).toBeNull();
  expect(document.querySelector('[role="tablist"][aria-label="Account sections"]')).toBeNull();
  expect(menu.className).toContain('w-[var(--sl-callout-column-width)]');
  expect(menu.className).toContain('rounded-md');
  expect(menu.className).toContain('p-3');
  expect(menu.className).toContain('sl-floating');
  expect(requests).toEqual([]);
}

async function menuListsTheAccountEntriesInReferenceOrder() {
  const { avatar } = await renderSignedIn();
  const menu = await openMenu(avatar);
  expect(entries(menu)).toEqual([
    'profile', 'rewards-card', 'rewards', 'watchlist', 'receive', 'send', 'reconnect', 'copy', 'color-mode', 'log-out', 'footer', 'help', 'legal',
  ]);
  const profile = menu.querySelector<HTMLAnchorElement>('[data-account-entry="profile"]')!;
  expect(profile.getAttribute('href')).toBe(`/profile/${NAVIGATION_ACCOUNT}`);
  expect(profile.textContent).toContain('Mara Quill');
  expect(profile.textContent).toContain('0x1111…1111');
  expect(profile.querySelector('svg.lucide-chevron-right')).not.toBeNull();
  expect([...menu.querySelectorAll('[role="menuitem"]')].map(item => item.textContent?.trim())).toEqual([
    'MQMara Quill0x1111…1111', 'Claim', 'Watchlist', 'Deposit', 'Send', 'Reconnect wallet', 'Copy address', 'Log out', 'Help', 'Legal',
  ]);
  expect(menu.querySelector('[data-account-entry="watchlist"]')!.getAttribute('href')).toBe('/watchlist');
  expect(menu.querySelector('[data-account-entry="rewards"]')!.getAttribute('href')).toBe('/rewards');
  expect(menu.querySelector('[data-account-entry="help"]')!.getAttribute('href')).toBe('/docs');
  expect(menu.querySelector('[data-account-entry="legal"]')!.getAttribute('href')).toBe('/docs/terms');
  expect(menu.querySelector('[data-account-entry="log-out"]')!.className).toContain('text-danger');
  const theme = menu.querySelector('[role="radiogroup"][aria-label="Colour mode"]')!;
  expect([...theme.querySelectorAll('button')].map(button => button.textContent)).toEqual(['Dark', 'Light', 'Device']);
  expect(menu.querySelector('[role="separator"]')).not.toBeNull();
  for (const row of ['watchlist', 'receive', 'send', 'reconnect', 'copy', 'log-out']) {
    const element = menu.querySelector(`[data-account-entry="${row}"]`)!;
    expect(element.className).toContain('min-h-control-height-lg');
    expect(element.className).toContain('md:min-h-10');
    expect(element.querySelector('svg')).not.toBeNull();
  }
}

async function rewardsCardIsSubduedWithoutAClaimableRead() {
  const { avatar } = await renderSignedIn();
  const menu = await openMenu(avatar);
  const card = menu.querySelector('[data-account-entry="rewards-card"]')!;
  expect(card.textContent).toBe('RewardsClaim');
  const claim = menu.querySelector<HTMLElement>('[data-account-entry="rewards"]')!;
  expect(claim.hasAttribute('data-subdued')).toBe(true);
  expect(claim.getAttribute('aria-label')).toBe('Open rewards');
  expect(requests).toEqual([]);
}

async function rewardsCardShowsTheCachedClaimableAmount() {
  const { avatar } = await renderSignedIn([
    { assetAddress: USDL_ADDRESS, claimableRaw: '12500000' },
    { assetAddress: USDL_ADDRESS, claimableRaw: '0' },
  ]);
  const menu = await openMenu(avatar);
  const card = menu.querySelector('[data-account-entry="rewards-card"]')!;
  expect(card.textContent).toContain('12.50 USDL to claim');
  const claim = menu.querySelector<HTMLElement>('[data-account-entry="rewards"]')!;
  expect(claim.hasAttribute('data-subdued')).toBe(false);
  expect(claim.className).toContain('bg-accent');
  expect(claim.getAttribute('aria-label')).toBe('Claim rewards');
  expect(requests).toEqual([]);
}

async function rewardsCardSaysNothingToClaimWhenTheReadHasNone() {
  const { avatar } = await renderSignedIn([{ assetAddress: USDL_ADDRESS, claimableRaw: '0' }]);
  const menu = await openMenu(avatar);
  expect(menu.querySelector('[data-account-entry="rewards-card"]')!.textContent).toContain('Nothing to claim');
  expect(menu.querySelector('[data-account-entry="rewards"]')!.hasAttribute('data-subdued')).toBe(true);
}

function key(target: Element, name: string) {
  target.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true }));
}

async function arrowKeysMoveThroughEntriesAndEscapeReturnsFocus() {
  const { avatar } = await renderSignedIn();
  const menu = await openMenu(avatar);
  const at = () => (document.activeElement as HTMLElement | null)?.dataset.accountEntry ?? document.activeElement?.getAttribute('role');
  expect(at()).toBe('profile');
  await act(async () => key(document.activeElement!, 'ArrowDown'));
  expect(at()).toBe('rewards');
  await act(async () => key(document.activeElement!, 'ArrowDown'));
  expect(at()).toBe('watchlist');
  await act(async () => key(document.activeElement!, 'End'));
  expect(at()).toBe('legal');
  await act(async () => key(document.activeElement!, 'ArrowDown'));
  expect(at()).toBe('profile');
  await act(async () => key(document.activeElement!, 'ArrowUp'));
  expect(at()).toBe('legal');
  await act(async () => key(document.activeElement!, 'Home'));
  expect(at()).toBe('profile');
  expect(menu.isConnected).toBe(true);
  await act(async () => key(document.activeElement!, 'Escape'));
  expect(document.querySelector('[role="menu"]')).toBeNull();
  expect(document.activeElement).toBe(avatar());
}

async function clickOutsideOrChoosingAnEntryClosesTheMenu() {
  const { avatar } = await renderSignedIn();
  await openMenu(avatar);
  await act(async () => document.body.dispatchEvent(new Event('pointerdown', { bubbles: true })));
  expect(document.querySelector('[role="menu"]')).toBeNull();
  const menu = await openMenu(avatar);
  await act(async () => menu.querySelector<HTMLElement>('[data-account-entry="watchlist"]')!.click());
  expect(document.querySelector('[role="menu"]')).toBeNull();
  expect(document.activeElement).toBe(avatar());
  await openMenu(avatar);
  await act(async () => avatar()!.click());
  expect(document.querySelector('[role="menu"]')).toBeNull();
}

async function depositSendAndReconnectKeepTheirPanels() {
  const { avatar } = await renderSignedIn();
  for (const [entry, title] of [['receive', 'Deposit'], ['send', 'Send'], ['reconnect', 'Reconnect wallet']] as const) {
    const menu = await openMenu(avatar);
    await act(async () => menu.querySelector<HTMLElement>(`[data-account-entry="${entry}"]`)!.click());
    await frames();
    expect(document.querySelector('[role="menu"]')).toBeNull();
    const dialog = document.querySelector('dialog[open]')!;
    expect(dialog).not.toBeNull();
    expect(dialog.querySelector(`[data-panel="${entry}"]`)).not.toBeNull();
    expect(dialog.textContent).toContain(title === 'Reconnect wallet' ? 'Reconnect' : title);
    expect([...dialog.querySelectorAll('[role="tab"]')].map(tab => tab.textContent)).toEqual(['Deposit', 'Send', 'Reconnect']);
    await act(async () => closeAccountMenu());
    await frames();
  }
}

async function logOutKeepsItsHandlerAndReportsAFailure() {
  const { avatar } = await renderSignedIn();
  let menu = await openMenu(avatar);
  signOut.fn.mockImplementationOnce(async () => { throw new Error('refused'); });
  const error = vi.spyOn(console, 'error').mockImplementation(() => {});
  await act(async () => menu.querySelector<HTMLElement>('[data-account-entry="log-out"]')!.click());
  await frames();
  error.mockRestore();
  expect(signOut.fn).toHaveBeenCalledTimes(1);
  menu = document.querySelector<HTMLElement>('[role="menu"]')!;
  expect(menu).not.toBeNull();
  expect(menu.querySelector('[role="alert"]')?.textContent).toBe("Couldn't log out. Try again");
  await act(async () => menu.querySelector<HTMLElement>('[data-account-entry="log-out"]')!.click());
  await frames();
  expect(signOut.fn).toHaveBeenCalledTimes(2);
  expect(document.querySelector('[role="menu"]')).toBeNull();
}

async function avatarButtonIsFortyPixelsRoundOnPhones() {
  const { avatar } = await renderSignedIn();
  const button = avatar()!;
  // 40 px round at every width now (the desktop bar no longer shrinks it to 32 px).
  expect(button.className).toContain('size-avatar-lg');
  expect(button.className).not.toContain('md:size-8');
  expect(button.className).toContain('rounded-pill');
  expect(button.firstElementChild!.className).toContain('size-avatar-lg');
}

// A utility that removes the outline, in any variant or important form, sits above the one base ring in the cascade.
const OUTLINE_REMOVED = /^(?:[\w-]+:)*!?outline-(?:none|hidden)!?$/;

async function accountMenuEntriesKeepTheKeyboardRing() {
  const { avatar } = await renderSignedIn();
  const menu = await openMenu(avatar);
  const items = [...menu.querySelectorAll<HTMLElement>('[role="menuitem"]')];
  expect(items.map(item => item.dataset.accountEntry)).toEqual(['profile', 'rewards', 'watchlist', 'receive', 'send', 'reconnect', 'copy', 'log-out', 'help', 'legal']);
  const removed = items.flatMap(item => [...item.classList].filter(name => OUTLINE_REMOVED.test(name)).map(name => `${item.dataset.accountEntry}: ${name}`));
  expect(removed).toEqual([]);
  // Keyboard focus still shows the highlighted background with the ring, as the dropdown menu's items do.
  for (const item of items) {
    if (item.dataset.accountEntry === 'rewards') continue;
    expect(item.classList.contains('focus-visible:bg-surface-hover'), item.dataset.accountEntry).toBe(true);
  }
}

test(avatarOpensAMenuPopoverNotASheet.name, avatarOpensAMenuPopoverNotASheet);
test(menuListsTheAccountEntriesInReferenceOrder.name, menuListsTheAccountEntriesInReferenceOrder);
test(rewardsCardIsSubduedWithoutAClaimableRead.name, rewardsCardIsSubduedWithoutAClaimableRead);
test(rewardsCardShowsTheCachedClaimableAmount.name, rewardsCardShowsTheCachedClaimableAmount);
test(rewardsCardSaysNothingToClaimWhenTheReadHasNone.name, rewardsCardSaysNothingToClaimWhenTheReadHasNone);
test(arrowKeysMoveThroughEntriesAndEscapeReturnsFocus.name, arrowKeysMoveThroughEntriesAndEscapeReturnsFocus);
test(clickOutsideOrChoosingAnEntryClosesTheMenu.name, clickOutsideOrChoosingAnEntryClosesTheMenu);
test(depositSendAndReconnectKeepTheirPanels.name, depositSendAndReconnectKeepTheirPanels);
test(logOutKeepsItsHandlerAndReportsAFailure.name, logOutKeepsItsHandlerAndReportsAFailure);
test(avatarButtonIsFortyPixelsRoundOnPhones.name, avatarButtonIsFortyPixelsRoundOnPhones);
test(accountMenuEntriesKeepTheKeyboardRing.name, accountMenuEntriesKeepTheKeyboardRing);

test('denied clipboard access leaves the full address selectable and allows retry', async () => {
  const { avatar } = await renderSignedIn();
  const menu = await openMenu(avatar);
  const copy = menu.querySelector<HTMLButtonElement>('[data-account-entry="copy"]')!;
  const writeText = vi.fn().mockRejectedValueOnce(new Error('denied')).mockResolvedValue(undefined);
  const original = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
  try {
    await act(async () => copy.click());
    expect(menu.isConnected).toBe(true);
    expect(menu.querySelector('[role="alert"] code')?.textContent).toBe(NAVIGATION_ACCOUNT);
    await act(async () => copy.click());
    expect(writeText).toHaveBeenLastCalledWith(NAVIGATION_ACCOUNT);
    expect(document.querySelector('[data-account-menu]')).toBeNull();
  } finally {
    if (original) Object.defineProperty(navigator, 'clipboard', original);
    else Reflect.deleteProperty(navigator, 'clipboard');
  }
});
