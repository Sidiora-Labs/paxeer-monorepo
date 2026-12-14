// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, expect, test, vi } from 'vitest';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ready = { state: 'ready', value: null };
const watchlist = {
  rows: [] as unknown[],
  pools: [] as string[],
  loading: false,
  isLocal: false,
  stats: ready,
  listings: ready,
  metadata: ready,
  retrySources: vi.fn(),
  account: { error: null as unknown, refresh: vi.fn() },
};
vi.mock('@/core/market/use-watchlist-rows', () => ({ useWatchlistRows: () => watchlist }));
vi.mock('@/widgets/explore/explore-view', () => ({ ExploreView: () => <div data-explore-stub="" /> }));
vi.mock('@/widgets/explore/use-explore-rows', () => ({ buildExploreRow: (value: unknown) => value }));

const { default: WatchlistModule } = await import('./index');

let mounted: { root: Root; container: HTMLDivElement } | null = null;
function render() {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => { root.render(<WatchlistModule />); });
  mounted = { root, container };
  return container;
}
afterEach(() => {
  Object.assign(watchlist, { rows: [], pools: [], loading: false });
  watchlist.account.error = null;
  if (!mounted) return;
  act(() => { mounted!.root.unmount(); });
  mounted.container.remove();
  mounted = null;
});
const classes = (node: Element | null | undefined) => (node?.getAttribute('class') ?? '').split(/\s+/).filter(Boolean);

function watchlistHeadingIs20pxWithA14pxSubLine() {
  const container = render();
  const heading = container.querySelector('h1')!;
  expect(heading.textContent).toBe('Watchlist');
  expect(classes(heading)).toEqual(expect.arrayContaining(['text-base', 'font-semibold']));
  expect(classes(heading)).not.toContain('font-bold');
  const sub = container.querySelector('p[role="status"]')!;
  expect(sub.textContent).toBe('0 starred coins');
  expect(classes(sub)).toEqual(expect.arrayContaining(['text-sm', 'tabular-nums', 'text-text-muted']));
}
test(watchlistHeadingIs20pxWithA14pxSubLine.name, watchlistHeadingIs20pxWithA14pxSubLine);

function watchlistEmptySitsInAHairlineCard() {
  const container = render();
  const card = container.querySelector('[data-watchlist-empty]')!;
  expect(card).not.toBeNull();
  expect(classes(card)).toEqual(expect.arrayContaining(['rounded-md', 'border', 'border-surface-3', 'bg-surface-1']));
  expect(card.textContent).toContain('Your watchlist is empty');
  expect(card.textContent).toContain('Star coins to keep them here.');
  expect(card.querySelector('a[href="/explore"]')?.textContent).toBe('Browse coins');
  // The way out of an empty list is the screen's main action, so it carries the accent.
  expect(card.querySelector('a[href="/explore"]')?.getAttribute('class')?.split(/\s+/)).toContain('bg-accent');
  expect(container.querySelector('[data-explore-stub]')).toBeNull();
}
test(watchlistEmptySitsInAHairlineCard.name, watchlistEmptySitsInAHairlineCard);

function watchlistErrorSitsInTheSameCard() {
  watchlist.account.error = new Error('Watchlist unavailable');
  const container = render();
  const card = container.querySelector('[data-watchlist-empty]')!;
  expect(card).not.toBeNull();
  expect(card.textContent).toContain("Couldn't load your watchlist");
  expect(Array.from(card.querySelectorAll('button')).map(button => button.textContent)).toContain('Refresh watchlist');
}
test(watchlistErrorSitsInTheSameCard.name, watchlistErrorSitsInTheSameCard);

function watchlistWithCoinsKeepsTheExploreTable() {
  Object.assign(watchlist, { rows: [{ poolAddress: '0x1' }], pools: ['0x1'] });
  const container = render();
  expect(container.querySelector('[data-explore-stub]')).not.toBeNull();
  expect(container.querySelector('[data-watchlist-empty]')).toBeNull();
  expect(container.querySelector('p[role="status"]')?.textContent).toBe('1 starred coin');
}
test(watchlistWithCoinsKeepsTheExploreTable.name, watchlistWithCoinsKeepsTheExploreTable);
