// @vitest-environment jsdom
import React, { act } from 'react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createRoot, type Root } from 'react-dom/client';
import ProfileLayout from './profile-layout';
import ProfileHeader, { avatarFallbackName } from './profile-header';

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
});

function tokens(element: Element): string[] {
  return (element.getAttribute('class') ?? '').split(/\s+/).filter(Boolean);
}

const wallet = '0x1dae78b53c9f39930a2ff2b6b7aac12ec75fb154';

describe('profile layout', () => {
  it('profileLayoutThreeCardsAtXl', () => {
    const container = mount(<ProfileLayout person={<p>person</p>} money={<p>money</p>} right={<p>trades</p>} />);
    const grid = container.querySelector('[data-profile-layout]')!;
    // Three columns from xl in the reference proportions (30 / 37 / 30), 6 px apart.
    expect(tokens(grid)).toEqual(expect.arrayContaining(['grid', 'grid-cols-1', 'gap-3', 'xl:grid-cols-[minmax(0,30fr)_minmax(0,37fr)_minmax(0,30fr)]']));
    const cards = Array.from(grid.children);
    expect(cards.map(card => card.getAttribute('data-profile-col'))).toEqual(['person', 'money', 'right']);
    for (const card of cards) {
      // A card: one step lighter than the page, a hairline edge, a 12 px radius, no shadow.
      expect(tokens(card)).toEqual(expect.arrayContaining(['bg-surface-1', 'border', 'border-surface-3', 'rounded-sm']));
      expect(tokens(card).some(token => /(?:^|:)shadow/.test(token))).toBe(false);
    }
    expect(tokens(cards[2])).toEqual(expect.arrayContaining(['xl:col-start-3', 'xl:row-start-1']));
    expect(container.querySelector('aside[aria-label="Top trades"]')).toBe(cards[2]);
    // The product-wide leaderboard rail is gone from the profile layout.
    expect(container.querySelector('aside[aria-label="Leaderboard"]')).toBeNull();
  });

  it('profileLayoutTwoColumnsBetweenMdAndXl', () => {
    const container = mount(<ProfileLayout person={<p>person</p>} money={<p>money</p>} right={<p>trades</p>} />);
    const grid = container.querySelector('[data-profile-layout]')!;
    expect(tokens(grid)).toEqual(expect.arrayContaining(['md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]', 'md:grid-rows-[auto_1fr]']));
    const [person, money, right] = Array.from(grid.children);
    // Person on the left over both rows; money and the right card stacked on the right.
    expect(tokens(person)).toEqual(expect.arrayContaining(['md:col-start-1', 'md:row-span-2', 'xl:row-span-1']));
    expect(tokens(money)).toEqual(expect.arrayContaining(['md:col-start-2', 'md:row-start-1']));
    expect(tokens(right)).toEqual(expect.arrayContaining(['md:col-start-2', 'md:row-start-2']));
  });

  it('profileLayoutStacksPersonMoneyRightOnPhone', () => {
    const container = mount(<ProfileLayout person={<p>person</p>} money={<p>money</p>} right={<p>trades</p>} />);
    const grid = container.querySelector('[data-profile-layout]')!;
    expect(grid.textContent).toBe('personmoneytrades');
    // No order utilities: the phone order is the DOM order.
    expect(Array.from(grid.querySelectorAll('[class]')).flatMap(tokens).some(token => /^(?:[a-z0-9-]+:)*order-/.test(token))).toBe(false);
    act(() => mounted!.root.render(<ProfileLayout person={<p>person</p>} money={<p>money</p>} />));
    expect(container.querySelectorAll('aside')).toHaveLength(0);
    expect(container.querySelector('[data-profile-col="money"]')).not.toBeNull();
  });
});

describe('profile header anatomy', () => {
  it('hands the wallet address to the Avatar primitive when there is no display name', () => {
    expect(avatarFallbackName(wallet, null)).toBe(wallet);
    expect(avatarFallbackName(wallet, '  ')).toBe(wallet);
    expect(avatarFallbackName(wallet, 'OxSun')).toBe('OxSun');
  });

  it('profileHeaderCentresAvatarOverBanner', () => {
    const container = mount(
      <ProfileHeader wallet={wallet} displayName={null} bio="" avatarUrl={null} bannerUrl={null} links={{}} isOwner={false} actions={<button type="button">Follow</button>} />,
    );
    const banner = container.querySelector('[data-profile-banner]')!;
    // About 150 px across the card top on desktop.
    expect(tokens(banner)).toEqual(expect.arrayContaining(['md:h-37.5']));
    const avatar = container.querySelector('[data-profile-avatar]')!;
    expect(avatar.previousElementSibling).toBe(banner);
    // Centred, half over the banner's lower edge: 96 px (-48 px) on desktop, 72 px (-36 px) on a phone.
    expect(tokens(avatar)).toEqual(expect.arrayContaining(['mx-auto', '-mt-9', 'md:-mt-12']));
    const mark = avatar.firstElementChild!;
    expect(tokens(mark)).toEqual(expect.arrayContaining(['max-md:size-18', 'md:size-24']));
    expect(avatar.querySelector('[aria-label]')?.getAttribute('aria-label')).toBe(wallet);
    // The actions are no longer on the avatar's row.
    expect(avatar.textContent).not.toContain('Follow');
    const heading = container.querySelector('h1')!;
    expect(heading.textContent).toMatch(/^0x1dae…b154/);
    expect(tokens(heading)).toEqual(expect.arrayContaining(['text-lg', 'font-bold']));
    expect(tokens(heading.closest('[data-profile-identity]')!)).toEqual(expect.arrayContaining(['items-center', 'text-center']));
  });

  it('profileHeaderOrderNameBioFiguresActionsCards', () => {
    const container = mount(
      <ProfileHeader
        wallet={wallet}
        displayName="Ada"
        bio="Builds coins"
        avatarUrl={null}
        bannerUrl={null}
        links={{}}
        isOwner={false}
        actions={<button type="button">Follow</button>}
        stats={<dl aria-label="Profile counts"><dt>Followers</dt><dd>12</dd></dl>}
        extra={<div data-testid="cards">Wallets</div>}
      />,
    );
    const identity = container.querySelector('[data-profile-identity]')!;
    const text = identity.textContent!;
    const order = ['Ada', 'Builds coins', 'Followers', 'Follow', 'Wallets'].map(part => text.indexOf(part));
    expect(order.every(index => index >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    // 'Follow' must be the button, after the counts.
    const actions = container.querySelector('[data-profile-actions]')!;
    expect(actions.textContent).toBe('Follow');
    expect(container.querySelector('[aria-label="Profile counts"]')!.nextElementSibling).toBe(actions);
    expect(actions.nextElementSibling).toBe(container.querySelector('[data-testid="cards"]'));
  });

  it('profileHeaderActionsAre36pxButtons', () => {
    const container = mount(
      <ProfileHeader wallet={wallet} displayName="Ada" bio="" avatarUrl={null} bannerUrl={null} links={{}} isOwner onEdit={() => {}} actions={<button type="button">Share</button>} />,
    );
    const actions = container.querySelector('[data-profile-actions]')!;
    // Full-width row; each action takes an equal share (half width for two).
    expect(tokens(actions)).toEqual(expect.arrayContaining(['flex', 'w-full', 'gap-2', '*:flex-1']));
    const edit = Array.from(actions.querySelectorAll('button')).find(button => button.textContent?.includes('Edit profile'))!;
    expect(edit).toBeDefined();
    expect(tokens(edit)).toContain('min-h-control-height-md');
  });
});
