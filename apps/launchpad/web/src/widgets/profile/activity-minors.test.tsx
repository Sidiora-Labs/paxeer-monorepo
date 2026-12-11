// @vitest-environment jsdom
import React, { act } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createRoot, type Root } from 'react-dom/client';
import type { ActivityEvent, ActivityQuery } from './activity-transport';

const ledger = vi.hoisted(() => ({ current: null as ActivityQuery | null }));

vi.mock('./activity-transport', async original => ({
  ...await original<typeof import('./activity-transport')>(),
  useActivityLedger: () => ledger.current,
}));
vi.mock('@/hooks/market/use-token-metadata', () => ({
  useTokenMetadataBatch: () => ({ data: {}, isError: false }),
}));

const { ActivityTab } = await import('./activity-tab');
const { ActivityRow } = await import('./activity-row');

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
const token = '0x00000000000000000000000000000000000000c8';
const pool = '0x00000000000000000000000000000000000000b7';

function event(overrides: Partial<ActivityEvent> = {}): ActivityEvent {
  return {
    id: 'e1', kind: 'send', source: 'transfer', tokenAddress: token, tokenName: 'Kindle Coin', tokenSymbol: 'KNDL', tokenIcon: null,
    decimals: 18, amountRaw: -242_380n * 10n ** 18n, value: null, txHash: `0x${'ab'.repeat(32)}`, occurredAt: Date.parse('2026-12-01T00:00:00Z'), poolAddress: pool,
    ...overrides,
  };
}

function query(events: ActivityEvent[], hasMore: boolean): ActivityQuery {
  return { state: 'ready', ledger: { events, hasMore, next: undefined }, unavailable: null, error: null, loadingMore: false, moreError: false, loadMore: () => undefined, retry: () => undefined };
}

function typeSearch(container: HTMLElement, value: string) {
  const input = container.querySelector('input[type="search"]') as HTMLInputElement;
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  act(() => {
    setter.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

function visibleText(root: Element): string {
  const clone = root.cloneNode(true) as Element;
  clone.querySelectorAll('.sr-only').forEach(node => node.remove());
  return clone.textContent ?? '';
}

describe('activity minors', () => {
  it('activityNoMatchHidesTheEndLabel', () => {
    ledger.current = query([event()], false);
    const container = mount(<ActivityTab wallet={wallet} />);
    // A list with rows and no more pages ends with the end label.
    expect(container.textContent).toContain("That's everything");

    typeSearch(container, 'no such coin');
    expect(container.textContent).toContain('No activity matches');
    expect(container.textContent).toContain('Try a different filter or search');
    expect(container.textContent).not.toContain("That's everything");

    // With more pages the no-match state keeps its way to older activity.
    ledger.current = query([event()], true);
    act(() => mounted!.root.render(<ActivityTab wallet={wallet} />));
    expect(container.textContent).toContain('Load more to search older activity');
    expect(container.querySelector('button')?.textContent).toBeDefined();
    expect(Array.from(container.querySelectorAll('button')).some(button => button.textContent === 'Load more activity')).toBe(true);
    expect(container.textContent).not.toContain("That's everything");
  });

  it('activityRowShowsItsUnitOnAPhone', () => {
    const identity = { name: 'Kindle Coin', symbol: 'KNDL', logo: null, decimals: 18, poolAddress: pool };
    const container = mount(<table><tbody><ActivityRow event={event()} identity={identity} now={Date.parse('2026-12-02T00:00:00Z')} /></tbody></table>);
    const phone = container.querySelector('[data-activity-phone]')!;

    // The unit is visible after the figure, not screen-reader text only.
    const amount = phone.querySelector('[data-activity-amount]')!;
    const shown = visibleText(amount);
    expect(shown).toMatch(/^-242\.38K\s*KNDL$/);
    expect(shown.indexOf('KNDL')).toBeGreaterThan(shown.indexOf('242'));

    // The linked name keeps the line layout of an unlinked name: no touch-target block size in the
    // line (the global small-screen rule is overridden) and a centred pseudo-element of at least
    // the touch-target minimum as the touch area.
    const link = phone.querySelector('a[href]')!;
    const tokens = (link.getAttribute('class') ?? '').split(/\s+/);
    expect(tokens).toContain('block');
    expect(tokens).toContain('relative');
    expect(tokens).toContain('min-h-0!');
    expect(tokens).not.toContain('inline-flex');
    expect(tokens).toContain('after:absolute');
    expect(tokens).toContain('after:min-h-touch-target-min');
    expect(tokens).toContain('after:min-w-touch-target-min');
    expect(tokens.some(token => /^overflow-|^truncate$/.test(token))).toBe(false);
    // The symbol line follows the name directly.
    expect(link.nextElementSibling?.textContent).toBe('KNDL');
  });
});
