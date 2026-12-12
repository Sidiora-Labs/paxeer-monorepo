// @vitest-environment jsdom
import React, { act } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createRoot, type Root } from 'react-dom/client';
import { shortAddress } from '@/utils/format';

const creator = '0x1dae78b53c9f39930a2ff2b6b7aac12ec75fb154';
const identity = vi.hoisted(() => ({ displayName: null as string | null }));

vi.mock('@/core/market/use-pool-snapshot', () => ({
  usePoolSnapshot: () => ({ isPending: false, isSuccess: true, isError: false, data: { creator, stats: null, unavailable: {} }, refetch: () => undefined }),
}));
vi.mock('@/core/market/use-wallet-identities', () => ({
  useWalletIdentities: () => ({ identities: { [creator]: { wallet: creator, displayName: identity.displayName, avatarUrl: null, shortAddress: '0x1dae…b154', profile: null, resolution: 'profile' } }, isPending: false, label: (wallet: string) => wallet }),
}));
vi.mock('@/widgets/social/follow-button', () => ({ FollowButton: () => <button type="button" data-follow>Follow</button> }));
vi.mock('@/widgets/live/go-live-entry', () => ({ default: () => null }));

const CreatorCard = (await import('./creator-card')).default;

beforeAll(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });

let mounted: { root: Root; container: HTMLDivElement } | null = null;
function mount(): HTMLElement {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => root.render(<CreatorCard poolAddress="0x00000000000000000000000000000000000000b7" />));
  mounted = { root, container };
  return container.querySelector('section')!;
}
afterEach(() => {
  if (!mounted) return;
  act(() => mounted!.root.unmount());
  mounted.container.remove();
  mounted = null;
});

function visibleText(element: Element): string {
  const clone = element.cloneNode(true) as Element;
  clone.querySelectorAll('.sr-only').forEach(node => node.remove());
  return clone.textContent ?? '';
}
const occurrences = (text: string, part: string) => text.split(part).length - 1;
const tokensOf = (element: Element | null | undefined) => (element?.getAttribute('class') ?? '').split(/\s+/).filter(Boolean);

describe('creator card', () => {
  it('creatorCardShowsTheAddressOnce', () => {
    const short = shortAddress(creator);

    // No display name: the short address is the name, shown once, with no address line under it.
    identity.displayName = null;
    let card = mount();
    expect(occurrences(visibleText(card), short)).toBe(1);
    expect(card.querySelector('a[aria-label^="View on Paxeer explorer"]')).toBeNull();
    const nameLink = Array.from(card.querySelectorAll(`a[href="/profile/${creator}"]`)).find(link => !link.hasAttribute('aria-label'))!;
    expect(nameLink.textContent).toBe(short);
    // The short address is already short: it is never cut a second time.
    for (const node of [nameLink, ...nameLink.querySelectorAll('*')]) expect(tokensOf(node)).not.toContain('truncate');
    expect(Array.from(nameLink.querySelectorAll('*')).concat(nameLink).some(node => tokensOf(node).includes('whitespace-nowrap'))).toBe(true);
    act(() => mounted!.root.unmount());
    mounted!.container.remove();
    mounted = null;

    // A display name: the name, then the short address as today.
    identity.displayName = 'Moon Cat Maker';
    card = mount();
    const text = visibleText(card);
    expect(text).toContain('Moon Cat Maker');
    expect(occurrences(text, short)).toBe(1);
    expect(card.querySelector('a[aria-label^="View on Paxeer explorer"]')).not.toBeNull();
    const named = Array.from(card.querySelectorAll(`a[href="/profile/${creator}"]`)).find(link => !link.hasAttribute('aria-label'))!;
    expect(named.textContent).toBe('Moon Cat Maker');
  });
});
