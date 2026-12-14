import React, { act } from 'react';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import type { Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';

// Node environment with a real jsdom window installed (same approach as home-minors.test.tsx).
interface BrowserDom { window: Window & typeof globalThis }
type JsdomModule = { JSDOM: new (html: string, options: { url: string; pretendToBeVisual: boolean }) => BrowserDom };
const { JSDOM } = createRequire(import.meta.url)('jsdom') as JsdomModule;
const dom = new JSDOM('<!DOCTYPE html><html><body></body></html>', { url: 'http://localhost:3000', pretendToBeVisual: true });
const browserGlobals = globalThis as unknown as Record<string, unknown>;
for (const key of Object.getOwnPropertyNames(dom.window)) {
  if (key in globalThis || key.startsWith('_')) continue;
  const value = (dom.window as unknown as Record<string, unknown>)[key];
  browserGlobals[key] = typeof value === 'function' && !/^[A-Z]/.test(key) ? value.bind(dom.window) : value;
}
browserGlobals.window = dom.window;
browserGlobals.document = dom.window.document;
browserGlobals.IS_REACT_ACT_ENVIRONMENT = true;

const { applySurfaceTestStyle } = await import('@/core/app-foundation/surface-test-style');
beforeAll(applySurfaceTestStyle);
const { createRoot } = await import('react-dom/client');
const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query');
const { WagmiProvider, createConfig, http } = await import('wagmi');
const { defineChain } = await import('viem');
const { DashboardBoard } = await import('./dashboard-board');
const { ColumnChrome } = await import('./column-chrome');
const { TrendingColumn } = await import('./trending-widget');
const { TrendingRow } = await import('./trending-row');
const leaderboard = await import('./leaderboard-widget');
const { FeedPauseButton } = await import('./callouts-widget');
const { HomeFeed } = await import('./home-feed');
const { columnNoticeClass } = await import('./panel-state');
const { newestCoinsNotice } = await import('@/widgets/explore/trending-or-newest');
type ExploreState = Parameters<typeof TrendingColumn>[0]['explore'];
type RowData = Parameters<typeof TrendingRow>[0]['row'];

const paxeer = defineChain({ id: 125, name: 'Paxeer', nativeCurrency: { name: 'PAX', symbol: 'PAX', decimals: 18 }, rpcUrls: { default: { http: ['http://127.0.0.1:1'] } } });
const wagmiConfig = createConfig({ chains: [paxeer], transports: { [paxeer.id]: http() }, ssr: true, multiInjectedProviderDiscovery: false });

function Providers({ children }: { children: React.ReactNode }) {
  return (
    <WagmiProvider config={wagmiConfig}>
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{children}</QueryClientProvider>
    </WagmiProvider>
  );
}

let mounted: { root: Root; container: HTMLElement } | null = null;
afterEach(() => {
  if (mounted) {
    const { root, container } = mounted;
    act(() => root.unmount());
    container.remove();
    mounted = null;
  }
});

function mount(node: React.ReactNode): HTMLElement {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => root.render(<Providers>{node}</Providers>));
  mounted = { root, container };
  return container;
}

function render(node: React.ReactNode): Document {
  return new window.DOMParser().parseFromString(renderToStaticMarkup(<Providers>{node}</Providers>), 'text/html');
}

function classes(element: Element | null | undefined): string[] {
  return (element?.getAttribute('class') ?? '').split(/\s+/).filter(Boolean);
}

const pool = '0x' + 'a'.repeat(40);
const token = '0x' + 'b'.repeat(40);
const coin: RowData = {
  poolAddress: pool, tokenAddress: token, href: `/coin/${pool}`, rank: 1, name: 'Midnight Harbour Lantern Society', symbol: 'LANTERN', image: null,
  price: '0.0004567', priceReason: null, mcapRaw: '29700000000', mcapReason: null, change: 12.5, changeReason: null, socials: [], stage: 'curve', createdAt: Date.now() - 15 * 86_400_000,
};

function exploreWith(rows: unknown[], ranking: ExploreState['ranking'] = { state: 'ready', data: {} } as ExploreState['ranking']): ExploreState {
  return {
    rows, snapshot: null, ranking, loading: false, hasMore: false, loadingMore: false, moreError: null,
    loadMore() {}, retryMore() {}, reload() {}, retrySources() {},
    stats: { state: 'ready', data: {} }, listings: { state: 'ready', data: {} }, metadata: { state: 'ready', data: {} }, enrichmentPending: false,
  } as unknown as ExploreState;
}

const exploreRow = {
  poolAddress: pool, tokenAddress: token, href: `/coin/${pool}`, rank: 1, name: 'Midnight Harbour Lantern Society', symbol: 'LANTERN', image: null,
  price: '0.0004567', priceReason: null, mcapRaw: '29700000000', mcapReason: null, stage: 'curve', createdAtMs: Date.now() - 86_400_000,
  changes: { '5m': { value: 1, reason: null }, '1h': { value: 2, reason: null }, '6h': { value: 3, reason: null }, '24h': { value: -4.2, reason: null } },
};

function trendingColumn(explore: ExploreState, extra: { showingNewest?: boolean } = {}) {
  return <TrendingColumn columnId="t" filter="" density="comfortable" view="list" category="trending" setCategory={() => {}} explore={explore} {...extra} />;
}

function boardPanelsAreCardsWithGapsOnTheCanvas() {
  const doc = render(<DashboardBoard />);
  const list = doc.querySelector('[data-home-board]')!;
  expect(list).not.toBeNull();
  // The page shows through: canvas behind the cards, 16 px to the page edges, the token gap (8 px) between cards, no seam fill.
  expect(classes(list)).toEqual(expect.arrayContaining(['bg-canvas', 'px-4', 'pb-4', 'gap-dashboard-column-gap']));
  expect(classes(list)).not.toContain('bg-surface-3');
  expect(list.parentElement!.getAttribute('class')).not.toContain('--sl-dashboard-column-gap:var(--sl-edge-width)');
  const sections = Array.from(doc.querySelectorAll('section[data-column-id]'));
  expect(sections.map(section => section.getAttribute('aria-label'))).toEqual(['Trending', 'Hot callouts', 'Leaderboard']);
  for (const section of sections) {
    // Each panel is its own card: one step lighter than the page, a hairline edge, 12 px radius, clipped.
    expect(classes(section)).toEqual(expect.arrayContaining(['home-panel-card', 'bg-surface-1', 'rounded-sm', 'overflow-hidden']));
    expect(classes(section)).not.toContain('bg-canvas');
    expect(classes(section).some(name => name.startsWith('shadow'))).toBe(false);
  }
  // The hairline edge of the card (and of the window menu) is drawn by the home stylesheet.
  const css = readFileSync(new URL('../../page-modules/home/home.css', import.meta.url), 'utf8');
  expect(css).toMatch(/\.home-panel-card,\s*\.home-window-menu\s*\{\s*border: var\(--sl-edge-width\) solid var\(--sl-surface-3\);/);
}

function panelHeadRowIs44pxWithMutedHandleAndBoxlessIconButtons() {
  const doc = render(
    <ColumnChrome column={{ id: 'c1', type: 'trending', filter: '', density: 'comfortable', view: 'list' }} index={0} count={3}
      onMove={() => {}} onRemove={() => {}} onChangeType={() => {}} onPatch={() => {}} onDragStart={() => {}} onDragEnd={() => {}} onAdd={() => {}} />,
  );
  const grip = doc.querySelector('button[aria-label="Reorder column"]')!;
  const head = grip.parentElement!;
  expect(classes(head)).toEqual(expect.arrayContaining(['h-11', 'flex-nowrap']));
  expect(classes(head)).not.toContain('flex-wrap');
  // Six-dot handle, 12 px, muted role.
  expect(classes(grip)).toContain('text-text-muted');
  expect(classes(grip.querySelector('svg'))).toContain('size-3');
  // The panel name and its chevron are the panel switcher.
  const name = head.querySelector('h2')!;
  expect(name.textContent).toBe('Trending');
  expect(classes(name)).toEqual(expect.arrayContaining(['text-base', 'font-semibold']));
  expect(name.querySelector('button[aria-haspopup="menu"]')?.getAttribute('aria-label')).toBe('Trending');
  // Right cluster: every button keeps its name; 24 px boxless buttons with 16 px muted line icons.
  const cluster = head.querySelector('[data-column-tools]')!;
  const buttons = Array.from(cluster.querySelectorAll('button'));
  expect(buttons.map(button => button.getAttribute('aria-label'))).toEqual(['Filter', 'Compact rows', 'Add column', 'Remove column', 'More']);
  for (const button of buttons) {
    expect(classes(button)).toEqual(expect.arrayContaining(['h-6', 'w-6', 'text-text-muted']));
    // The small button's own 28 px box (size-*) and 14 px icon rule must not be what lands.
    expect(classes(button)).not.toContain('size-6');
    expect(classes(button).some(name => /^(bg-surface-[123]|border-surface-3|rounded-pill)$/.test(name))).toBe(false);
    expect(classes(button.querySelector('svg'))).toContain('size-icon-md');
  }
}

async function trendingTabsAreWordsWithUnderlineAndOneWindowMenu() {
  const container = mount(trendingColumn(exploreWith([exploreRow])));
  const ranking = container.querySelector('[role="radiogroup"][aria-label="Ranking"]')!;
  const row = ranking.closest('[data-word-tabs]')!;
  expect(row).not.toBeNull();
  expect(classes(row)).toEqual(expect.arrayContaining(['sl-hairline', 'min-h-11']));
  expect(classes(ranking)).not.toContain('bg-surface-2');
  const words = Array.from(ranking.querySelectorAll<HTMLButtonElement>('[role="radio"]'));
  expect(words.map(word => word.textContent)).toEqual(['Trend', 'Unusual', 'Movers', 'Volume']);
  expect(words.map(word => word.getAttribute('aria-label'))).toEqual(['Trending', 'Unusual', 'Movers', 'Volume']);
  expect(words.map(word => word.tabIndex)).toEqual([0, -1, -1, -1]);
  expect(classes(words[0])).toEqual(expect.arrayContaining(['text-text', 'text-base', 'font-semibold']));
  expect(classes(words[1])).toContain('text-text-muted');
  for (const word of words) expect(classes(word).some(name => /^(bg-|rounded-pill$)/.test(name))).toBe(false);
  // The chosen word carries a 2 px underline as wide as the word; the others carry none.
  expect(words.map(word => word.querySelector('[data-word-underline]') !== null)).toEqual([true, false, false, false]);
  expect(classes(words[0].querySelector('[data-word-underline]'))).toEqual(expect.arrayContaining(['h-0.5', 'inset-x-0']));
  // ONE window control: a small bordered menu, no segments, no native select.
  expect(container.querySelector('select')).toBeNull();
  expect(container.querySelector('[role="radiogroup"][aria-label="Change window"]')).toBeNull();
  const menus = Array.from(row.querySelectorAll<HTMLButtonElement>('button[aria-haspopup="menu"]'));
  expect(menus).toHaveLength(1);
  const menu = menus[0];
  expect(menu.getAttribute('aria-label')).toBe('Change window: 24h');
  expect(menu.textContent).toBe('24h');
  expect(classes(menu.parentElement)).toEqual(expect.arrayContaining(['home-window-menu', 'rounded-xs']));
  expect(classes(menu)).toEqual(expect.arrayContaining(['h-[calc(var(--sl-control-height-sm)-2*var(--sl-edge-width))]', 'rounded-xs']));
  expect(menu.querySelectorAll('svg')).toHaveLength(2);
  act(() => menu.click());
  const items = Array.from(document.querySelectorAll<HTMLElement>('[role="menuitemradio"]'));
  expect(items.map(item => item.textContent)).toEqual(['5m', '1h', '6h', '24h']);
  expect(items.map(item => item.getAttribute('aria-checked'))).toEqual(['false', 'false', 'false', 'true']);
  act(() => items[1].click());
  await act(async () => {});
  expect(menu.textContent).toBe('1h');
  expect(menu.getAttribute('aria-label')).toBe('Change window: 1h');
}

function coinRowIs56pxWithoutRulesAndPlainFigures() {
  const doc = render(<ol><TrendingRow row={coin} starred={false} onToggleStar={() => {}} /></ol>);
  const row = doc.querySelector('li')!;
  expect(classes(row)).toEqual(expect.arrayContaining(['min-h-list-row', 'px-4', 'group']));
  expect(classes(row)).not.toContain('sl-hairline');
  expect(classes(row).some(name => name.startsWith('sl-row-wash'))).toBe(false);
  // The row's one link lies over it; then the avatar (36 px, coin radius), the text block, the figures, the quiet star.
  const [link, ...children] = Array.from(row.children);
  expect(link.getAttribute('href')).toBe(coin.href);
  expect(classes(children[0])).toContain('size-control-height-md');
  const [title, second] = Array.from(children[1].children);
  expect(title.querySelector('span')?.textContent).toBe(coin.name);
  expect(classes(title.querySelector('span'))).toEqual(expect.arrayContaining(['text-base', 'font-semibold']));
  expect(title.querySelector('button[aria-label^="Copy address"]')).not.toBeNull();
  expect(classes(second)).toEqual(expect.arrayContaining(['text-sm', 'text-text-muted']));
  expect(second.textContent).toContain('LANTERN');
  const figures = children[2];
  const [cap, change] = Array.from(figures.children);
  expect(cap.textContent).toBe('Market cap $29.7K');
  expect(cap.textContent).not.toContain('MC');
  expect(cap.querySelector('.sr-only')?.textContent).toBe('Market cap ');
  expect(classes(cap)).toEqual(expect.arrayContaining(['text-base', 'font-semibold']));
  expect(classes(change)).toEqual(expect.arrayContaining(['text-sm', 'text-percent-up']));
  expect(classes(change).some(name => /^(bg-|min-h-|px-)/.test(name))).toBe(false);
  expect(change.querySelector('svg')).toBeNull();
  const star = children[3] as HTMLButtonElement;
  expect(star.getAttribute('aria-label')).toBe(`Add ${coin.name} to watchlist`);
  expect(classes(star)).toEqual(expect.arrayContaining(['size-7', 'opacity-0', 'group-hover:opacity-100', 'focus-visible:opacity-100', 'pointer-coarse:opacity-100']));
  // A zero change is muted text; a starred coin keeps its star in view.
  const flat = render(<ol><TrendingRow row={{ ...coin, change: 0 }} starred onToggleStar={() => {}} /></ol>);
  expect(classes(flat.querySelector('li')!.children[3].children[1])).toContain('text-percent-flat');
  expect(classes(flat.querySelector('button[aria-pressed="true"]'))).not.toContain('opacity-0');
}

function newestNoteIsOneQuietLine() {
  const doc = render(trendingColumn(exploreWith([exploreRow]), { showingNewest: true }));
  const note = Array.from(doc.querySelectorAll('div')).find(node => node.textContent === newestCoinsNotice)!;
  expect(note).toBeDefined();
  expect(note.getAttribute('data-newest-note')).toBe('');
  expect(classes(note)).toEqual(expect.arrayContaining(['text-sm', 'text-text-muted']));
  expect(classes(note).some(name => /^(bg-|border|rounded)/.test(name))).toBe(false);
  expect(classes(note.querySelector('svg'))).toContain('size-icon-sm');
  // Directly under the tab row, before the rows.
  const tabs = doc.querySelector('[data-word-tabs]')!;
  expect(tabs.compareDocumentPosition(note) & window.Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(note.compareDocumentPosition(doc.querySelector('ol')!) & window.Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
}

function leaderboardRowsAre56pxRankedPeople() {
  const wallet = '0x' + 'c'.repeat(40);
  const doc = render(<ol><leaderboard.LeaderboardRow rank={4} wallet={wallet} name="Harbour Pilot" avatarUrl={null} metric={{ text: '+$12.4K', tone: 'success' }} partial={false} /></ol>);
  const row = doc.querySelector('li')!;
  expect(classes(row)).toEqual(expect.arrayContaining(['h-list-row', 'px-4']));
  expect(classes(row)).not.toContain('sl-hairline');
  const [link, rank, avatar, text, metric] = Array.from(row.children);
  expect(link.getAttribute('href')).toBe(`/profile/${wallet}`);
  expect(rank.textContent).toBe('4');
  expect(classes(rank)).toEqual(expect.arrayContaining(['w-8', 'text-sm', 'text-text-muted']));
  expect(classes(avatar)).toContain('size-avatar-lg');
  const [name, address] = Array.from(text.children);
  expect(name.textContent).toBe('Harbour Pilot');
  expect(classes(name)).toEqual(expect.arrayContaining(['text-base', 'font-semibold']));
  expect(address.textContent).toBe('0xcccc...cccc');
  expect(classes(address)).toEqual(expect.arrayContaining(['text-sm', 'text-text-muted']));
  expect(metric.textContent).toBe('+$12.4K');
  expect(classes(metric)).toEqual(expect.arrayContaining(['text-base', 'font-semibold', 'text-success']));
}

function leaderboardTabsAreWordsWithOneWindowMenu() {
  const doc = render(<leaderboard.LeaderboardWidget columnId="l" filter="" density="comfortable" view="list" />);
  const group = doc.querySelector('[role="radiogroup"][aria-label="Leaderboard"]')!;
  expect(group.closest('[data-word-tabs]')).not.toBeNull();
  expect(Array.from(group.querySelectorAll('[role="radio"]')).map(radio => radio.textContent)).toEqual(['Traders', 'Creators', 'Volume']);
  expect(doc.querySelector('select')).toBeNull();
  const menu = group.closest('[data-word-tabs]')!.querySelector('button[aria-haspopup="menu"]')!;
  expect(menu.getAttribute('aria-label')).toBe('Window: 24h');
}

function emptyAndFailedStatesAreCentredInTheCard() {
  expect(columnNoticeClass.split(/\s+/)).toEqual(expect.arrayContaining(['self-center', 'my-auto']));
  const failed = render(trendingColumn(exploreWith([], { state: 'error', error: new Error('boom'), retry() {} } as unknown as ExploreState['ranking'])));
  expect(failed.body.textContent).toContain("Couldn't load trending coins");
  const empty = render(trendingColumn(exploreWith([])));
  const heading = Array.from(empty.querySelectorAll('h3')).find(node => node.textContent === 'No coins trending yet')!;
  expect(classes(heading.closest('div.flex.w-full'))).toContain('my-auto');
}

function headerLiveControlIsQuiet() {
  const doc = render(<FeedPauseButton compact state={{ paused: false, pending: 0, togglePause() {} }} />);
  const button = doc.querySelector('button[aria-pressed]')!;
  expect(button.textContent).toBe('Live');
  expect(classes(button)).toEqual(expect.arrayContaining(['h-6', 'bg-transparent', 'text-text-muted']));
  expect(classes(button)).not.toContain('bg-surface-2');
  expect(classes(button)).not.toContain('rounded-pill');
}

async function phoneHomeShowsThreeLargeWords() {
  const container = mount(<HomeFeed />);
  const list = container.querySelector('[role="tablist"][aria-label="Home discovery"]')!;
  const row = list.closest('[data-feed-words]')!;
  expect(row).not.toBeNull();
  expect(classes(row)).not.toContain('sl-hairline');
  expect(classes(list)).toContain('gap-5');
  const tabs = Array.from(list.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
  expect(tabs.map(tab => tab.textContent)).toEqual(['Coins', 'Callouts', 'Top']);
  for (const tab of tabs) {
    expect(classes(tab)).toEqual(expect.arrayContaining(['text-base', 'font-semibold']));
    expect(tab.querySelector('span[aria-hidden="true"]')).toBeNull();
  }
  expect(classes(tabs[0])).toContain('text-text');
  expect(classes(tabs[1])).toContain('text-text-muted');
  // The feed's own tabs and window follow as small word tabs and one menu; rows carry their own 16 px padding.
  expect(classes(container.querySelector('[data-home-feed]'))).not.toContain('px-4');
  expect(container.querySelector('[data-word-tabs] [role="radiogroup"][aria-label="Ranking"]')).not.toBeNull();
  // Callouts: the feed's one small control sits at the right of the words row.
  act(() => tabs[1].click());
  await act(async () => {});
  const pause = row.querySelector('button[aria-pressed]');
  expect(pause?.textContent).toBe('Live');
  // Keyboard stays that of the tab strip: arrows move and activate.
  act(() => { tabs[1].dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })); });
  await act(async () => {});
  expect(tabs[2].getAttribute('aria-selected')).toBe('true');
}

describe('home deck panels', () => {
  it(boardPanelsAreCardsWithGapsOnTheCanvas.name, boardPanelsAreCardsWithGapsOnTheCanvas);
  it(panelHeadRowIs44pxWithMutedHandleAndBoxlessIconButtons.name, panelHeadRowIs44pxWithMutedHandleAndBoxlessIconButtons);
  it(trendingTabsAreWordsWithUnderlineAndOneWindowMenu.name, trendingTabsAreWordsWithUnderlineAndOneWindowMenu);
  it(coinRowIs56pxWithoutRulesAndPlainFigures.name, coinRowIs56pxWithoutRulesAndPlainFigures);
  it(newestNoteIsOneQuietLine.name, newestNoteIsOneQuietLine);
  it(leaderboardRowsAre56pxRankedPeople.name, leaderboardRowsAre56pxRankedPeople);
  it(leaderboardTabsAreWordsWithOneWindowMenu.name, leaderboardTabsAreWordsWithOneWindowMenu);
  it(emptyAndFailedStatesAreCentredInTheCard.name, emptyAndFailedStatesAreCentredInTheCard);
  it(headerLiveControlIsQuiet.name, headerLiveControlIsQuiet);
  it(phoneHomeShowsThreeLargeWords.name, phoneHomeShowsThreeLargeWords);
});
