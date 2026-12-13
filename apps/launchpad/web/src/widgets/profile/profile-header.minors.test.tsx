// @vitest-environment jsdom
import React, { act } from 'react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createRoot, type Root } from 'react-dom/client';
import ProfileHeader from './profile-header';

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

const wallet = '0x1dae78b53c9f39930a2ff2b6b7aac12ec75fb154';
const base = { wallet, avatarUrl: null, bannerUrl: null, links: {}, isOwner: false } as const;

/** Visible text of the header, without screen-reader-only text. */
function visibleText(root: Element): string {
  const clone = root.cloneNode(true) as Element;
  clone.querySelectorAll('.sr-only, [aria-hidden="true"] svg').forEach(node => node.remove());
  return clone.textContent ?? '';
}

describe('profile header minors', () => {
  it('profileHeaderHasNoEmptyBioBand', () => {
    const container = mount(<ProfileHeader {...base} displayName="Ada" bio="" stats={<p>0 Followers · 0 Following</p>} extra={<p>Wallets</p>} />);
    const header = container.querySelector('header')!;
    // No placeholder box between the stats line and the wallets row when there is no bio.
    expect(header.querySelector('[class*="min-h-[var(--sl-leading-sm)]"]')).toBeNull();
    const stats = Array.from(header.querySelectorAll('p')).find(node => node.textContent?.includes('Followers'))!;
    const wallets = Array.from(header.querySelectorAll('p')).find(node => node.textContent === 'Wallets')!;
    expect(stats.nextElementSibling).toBe(wallets);

    // A bio, and the loading state, still render the bio line.
    act(() => mounted!.root.render(<ProfileHeader {...base} displayName="Ada" bio="Builder" />));
    expect(Array.from(header.ownerDocument.querySelectorAll('p')).some(node => node.textContent === 'Builder')).toBe(true);
    act(() => mounted!.root.render(<ProfileHeader {...base} displayName="Ada" bio="" loading />));
    expect(container.querySelector('header')!.querySelector('.sl-skeleton.max-w-prose')).not.toBeNull();
  });

  it('keeps the owner address heading while optional profile fields load', () => {
    const owner = <ProfileHeader {...base} isOwner displayName={null} bio="" />;
    const container = mount(React.cloneElement(owner, { loading: true }));
    const identity = container.querySelector('[data-profile-identity]')!;
    expect(identity.querySelector('h1 button[aria-label^="Copy address"]')).not.toBeNull();
    expect(identity.querySelector('.sl-skeleton')).toBeNull();
    const pending = identity.innerHTML;
    act(() => mounted!.root.render(owner));
    expect(container.querySelector('[data-profile-identity]')!.innerHTML).toBe(pending);
  });

  it('profileAddressOnlyNameShowsOnce', () => {
    const container = mount(<ProfileHeader {...base} displayName={null} bio="" />);
    const header = container.querySelector('header')!;
    const text = visibleText(header);
    const head = wallet.slice(0, 6);
    // The short address is shown once as text (the avatar mark is not text).
    expect(text.split(head).length - 1).toBe(1);
    // The heading is the address, and the copy control stays.
    const heading = header.querySelector('h1')!;
    expect(visibleText(heading)).toContain(head);
    expect(header.querySelector('button[aria-label^="Copy address"]')).not.toBeNull();

    // A named wallet keeps its name as heading and the short address under it.
    act(() => mounted!.root.render(<ProfileHeader {...base} displayName="Ada" bio="" />));
    const named = container.querySelector('header')!;
    expect(named.querySelector('h1')!.textContent).toBe('Ada');
    expect(visibleText(named).split(head).length - 1).toBe(1);
    expect(named.querySelector('button[aria-label^="Copy address"]')).not.toBeNull();
  });
});
