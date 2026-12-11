// @vitest-environment jsdom
import React, { act } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createRoot, type Root } from 'react-dom/client';

const creator = '0x00000000000000000000000000000000000000d9';

vi.mock('@/core/market/use-pool-snapshot', () => ({
  usePoolSnapshot: () => ({ isPending: false, isSuccess: true, isError: false, data: { creator, stats: null, unavailable: {} }, refetch: () => undefined }),
}));
vi.mock('@/core/market/use-wallet-identities', () => ({
  useWalletIdentities: () => ({ identities: { [creator]: { wallet: creator, displayName: 'A creator with a rather long display name', avatarUrl: null, shortAddress: '0x0000…00d9', profile: null, resolution: 'profile' } }, isPending: false, label: (wallet: string) => wallet }),
}));
vi.mock('@/widgets/social/follow-button', () => ({ FollowButton: () => <button type="button" data-follow>Follow</button> }));
vi.mock('@/widgets/live/go-live-entry', () => ({ default: () => null }));

const CreatorCard = (await import('./creator-card')).default;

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

const tokensOf = (element: Element | null | undefined) => (element?.getAttribute('class') ?? '').split(/\s+/).filter(Boolean);

describe('creator card', () => {
  it('creatorCardStaysOnOneRow', () => {
    const container = mount(<CreatorCard poolAddress="0x00000000000000000000000000000000000000b7" />);
    const card = container.querySelector('section')!;
    const avatarLink = card.querySelector(`a[href="/profile/${creator}"][aria-label]`)!;
    const row = avatarLink.parentElement!;

    // Avatar, name, address and the follow control share one row that never wraps.
    expect(tokensOf(row)).toContain('flex');
    expect(tokensOf(row).some(token => /(?:^|:)flex-wrap$/.test(token))).toBe(false);
    expect(row.querySelector('[data-follow]')).not.toBeNull();
    expect(tokensOf(avatarLink)).toContain('shrink-0');

    // The name truncates inside a column that may shrink below its content.
    const nameLink = Array.from(card.querySelectorAll(`a[href="/profile/${creator}"]`)).find(link => !link.hasAttribute('aria-label'))!;
    const column = nameLink.parentElement!;
    expect(column.parentElement).toBe(row);
    expect(tokensOf(column)).toEqual(expect.arrayContaining(['min-w-0', 'flex-1']));
    const nameText = Array.from(nameLink.querySelectorAll('*')).concat(nameLink).find(node => node.textContent === 'A creator with a rather long display name' && tokensOf(node).includes('truncate'));
    expect(nameText).toBeDefined();
    expect(tokensOf(nameLink)).not.toContain('inline-flex');

    // The address line keeps its copy control and external-link icon on the same line and
    // truncates the address text instead of wrapping.
    const explorer = card.querySelector('a[aria-label^="View on Paxeer explorer"]')!;
    const address = explorer.parentElement!;
    expect(column.contains(address)).toBe(true);
    expect(tokensOf(address)).toContain('flex-nowrap');
    expect(tokensOf(address)).not.toContain('flex-wrap');
    expect(tokensOf(address)).toEqual(expect.arrayContaining(['[&>span]:min-w-0', '[&>span]:truncate']));

    // The card is as tall as its content.
    expect(tokensOf(card).some(token => /^(?:h-full|flex-1|grow|min-h-)/.test(token))).toBe(false);
  });
});
