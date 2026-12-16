// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TabRoute } from '@/domains/shell';
import { PHONE_WORDING } from '@/widgets/shell/phoneWording';
import { BottomNav } from './BottomNav';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let container: HTMLDivElement;

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  container.remove();
});

async function render(props: {
  active: TabRoute;
  onNavigate?: (tab: TabRoute) => void;
  onOpenSettings?: () => void;
  onRetap?: (tab: TabRoute) => void;
  hidden?: boolean;
  covered?: boolean;
}) {
  await act(async () => {
    root = root ?? createRoot(container);
    root.render(
      <BottomNav
        active={props.active}
        onNavigate={props.onNavigate ?? (() => undefined)}
        onOpenSettings={props.onOpenSettings ?? (() => undefined)}
        onRetap={props.onRetap}
        hidden={props.hidden}
        covered={props.covered}
      />
    );
  });
}

function nav(): HTMLElement {
  const element = container.querySelector<HTMLElement>('nav');
  if (!element) throw new Error('no tab bar');
  return element;
}

function items(): HTMLButtonElement[] {
  return [...nav().querySelectorAll<HTMLButtonElement>('button')];
}

describe('tab bar', () => {
  it('shows five labelled destinations in the order Wallet, Swap, Activity, Discover, Settings', async () => {
    await render({ active: 'portfolio' });
    expect(items().map((b) => b.textContent)).toEqual([
      'Wallet',
      'Swap',
      'Activity',
      'Discover',
      'Settings',
    ]);
    expect(items().map((b) => b.dataset.tab)).toEqual([
      'portfolio',
      'swap',
      'transactions',
      'discover',
      'settings',
    ]);
    // The visible label is the accessible name.
    expect(items().every((b) => b.getAttribute('aria-label') === null)).toBe(true);
    expect(nav().getAttribute('aria-label')).toBe(PHONE_WORDING.primaryNavigation);
  });

  it('marks only the current destination with aria-current="page"', async () => {
    await render({ active: 'transactions' });
    expect(items().map((b) => b.getAttribute('aria-current'))).toEqual([
      null,
      null,
      'page',
      null,
      null,
    ]);
    await render({ active: 'discover' });
    expect(items().map((b) => b.getAttribute('aria-current'))).toEqual([
      null,
      null,
      null,
      'page',
      null,
    ]);
  });

  it('opens Settings without navigating or moving the indicator onto Settings', async () => {
    const onNavigate = vi.fn();
    const onRetap = vi.fn();
    const onOpenSettings = vi.fn();
    for (const active of ['portfolio', 'swap', 'transactions', 'discover'] as const) {
      await render({ active, onNavigate, onRetap, onOpenSettings });
      await act(async () => items()[4].click());
      expect(
        container.querySelector<HTMLElement>('[data-tab-indicator]')?.dataset.tabIndicator
      ).toBe(active);
      expect(items()[4].getAttribute('aria-current')).toBeNull();
    }
    expect(onOpenSettings).toHaveBeenCalledTimes(4);
    expect(onNavigate).not.toHaveBeenCalled();
    expect(onRetap).not.toHaveBeenCalled();
  });

  it('switches on another destination and reports a re-tap on the current one', async () => {
    const onNavigate = vi.fn();
    const onRetap = vi.fn();
    const vibrate = vi.fn();
    Object.defineProperty(navigator, 'vibrate', { value: vibrate, configurable: true });
    await render({ active: 'portfolio', onNavigate, onRetap });
    await act(async () => items()[1].click());
    expect(onNavigate).toHaveBeenCalledWith('swap');
    expect(onRetap).not.toHaveBeenCalled();
    await act(async () => items()[0].click());
    expect(onRetap).toHaveBeenCalledWith('portfolio');
    expect(onNavigate).toHaveBeenCalledTimes(1);
    expect(vibrate).not.toHaveBeenCalled();
  });

  it('floats as a capsule inset from the edges and publishes the page clearance', async () => {
    await render({ active: 'portfolio' });
    expect(nav().className).toContain('rounded-full');
    expect(nav().style.bottom).toContain('--safe-area-bottom');
    expect(nav().style.height).toContain('--size-tab-bar');
    expect(container.style.getPropertyValue('--bottom-nav-height')).toContain('--safe-area-bottom');
  });

  it('leaves while hidden and comes back', async () => {
    await render({ active: 'portfolio', hidden: true });
    expect(nav().style.transform).toContain('translateY(calc(');
    expect(nav().dataset.hidden).toBe('true');
    expect(nav().hasAttribute('inert')).toBe(true);
    expect(nav().getAttribute('aria-hidden')).toBe('true');
    await render({ active: 'portfolio', hidden: false });
    expect(nav().hasAttribute('inert')).toBe(false);
    expect(nav().getAttribute('aria-hidden')).toBeNull();
    expect(nav().style.transform).toBe('translateY(0)');
  });

  it('leaves and takes no input while a sheet or flow covers it', async () => {
    await render({ active: 'swap', covered: true });
    expect(nav().dataset.covered).toBe('true');
    expect(nav().getAttribute('aria-hidden')).toBe('true');
    expect(nav().hasAttribute('inert')).toBe(true);
    expect(nav().style.transform).toContain('translateY(calc(');
    await render({ active: 'swap', covered: false });
    expect(nav().hasAttribute('inert')).toBe(false);
    expect(nav().getAttribute('aria-hidden')).toBeNull();
  });

  it('places the capsule behind the current destination', async () => {
    await render({ active: 'swap' });
    const indicator = container.querySelector<HTMLElement>('[data-tab-indicator]');
    expect(indicator?.dataset.tabIndicator).toBe('swap');
    expect(indicator?.style.width).toContain('/ 5');
    expect(indicator?.parentElement?.style.gridTemplateColumns).toBe('repeat(5, minmax(0, 1fr))');
    await render({ active: 'discover' });
    expect(indicator?.dataset.tabIndicator).toBe('discover');
  });
});
