import React, { act } from 'react';
import { createRequire } from 'node:module';
import type { Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';

// Node environment with a real jsdom window installed (same approach as home-panel-state.test.tsx).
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

const { createRoot } = await import('react-dom/client');
const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query');
const { WagmiProvider, createConfig, http } = await import('wagmi');
const { defineChain } = await import('viem');
const { CalloutsFeedBody, FeedPauseButton } = await import('./callouts-widget');
const { ColumnHeaderSlotContext } = await import('./column-slot');
const { columnToolbarClass } = await import('./panel-state');
const { TrendingColumn } = await import('./trending-widget');
type FeedState = Parameters<typeof CalloutsFeedBody>[0]['state'];
type ExploreState = Parameters<typeof TrendingColumn>[0]['explore'];

const paxeer = defineChain({ id: 125, name: 'Paxeer', nativeCurrency: { name: 'PAX', symbol: 'PAX', decimals: 18 }, rpcUrls: { default: { http: ['http://127.0.0.1:1'] } } });
const wagmiConfig = createConfig({ chains: [paxeer], transports: { [paxeer.id]: http() }, ssr: true, multiInjectedProviderDiscovery: false });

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
  act(() => root.render(node));
  mounted = { root, container };
  return container;
}

function parse(html: string): Document {
  return new window.DOMParser().parseFromString(html, 'text/html');
}

const emptyFeed: FeedState = {
  page: { state: 'ready', data: { Entries: [] } } as unknown as FeedState['page'],
  visible: [],
  statsFor: (() => null) as unknown as FeedState['statsFor'],
  paused: false,
  pending: 0,
  togglePause: () => {},
  retry: () => {},
};

async function r117LivePillShowsLiveStatusAndPauseAction() {
  let paused = false;
  const state = { get paused() { return paused; }, pending: 0, togglePause: () => { paused = !paused; } };
  const container = mount(<FeedPauseButton state={state} />);
  const button = container.querySelector<HTMLButtonElement>('button[aria-pressed]')!;
  // Live: the label still reads "Live", a live dot carries the status and the hover text names the action.
  expect(button.textContent).toBe('Live');
  const status = button.querySelector('[data-feed-status]');
  expect(status?.getAttribute('data-feed-status')).toBe('live');
  expect(status?.getAttribute('class') ?? '').toMatch(/\btext-success\b/);
  expect(button.title).toMatch(/^Live updates on\. .*pause/i);
  // Paused: the status dot turns neutral and the hover text offers to resume.
  paused = true;
  mounted!.root.render(<FeedPauseButton state={{ ...state, paused: true }} />);
  await act(async () => {});
  const pausedButton = container.querySelector<HTMLButtonElement>('button[aria-pressed]')!;
  expect(pausedButton.textContent).toBe('Paused');
  expect(pausedButton.querySelector('[data-feed-status]')?.getAttribute('data-feed-status')).toBe('paused');
  expect(pausedButton.title).toMatch(/resume/i);
}

function r014CalloutsEmptyStateLinesUpWithNeighbouringColumns() {
  // In a board column the Live pill sits in the header, so the callouts body has no tab row above it
  // while Trending and Leaderboard do: the empty state clears the same height as their tab row.
  const toolbarHeight = /\bmin-h-(\d+)\b/.exec(columnToolbarClass)![1];
  const inColumn = parse(renderToStaticMarkup(
    <ColumnHeaderSlotContext.Provider value={null}>
      <CalloutsFeedBody feed="hot" filter="" state={emptyFeed} />
    </ColumnHeaderSlotContext.Provider>,
  ));
  const heading = Array.from(inColumn.querySelectorAll('h3')).find(node => node.textContent === 'No hot callouts yet')!;
  expect(heading).toBeDefined();
  const panel = heading.closest('div.flex.w-full')!;
  expect(panel.className.split(/\s+/)).toContain(`mt-${toolbarHeight}`);
  // Outside a column (inline control above the body) nothing is added.
  const standalone = parse(renderToStaticMarkup(<CalloutsFeedBody feed="hot" filter="" state={emptyFeed} />));
  const standaloneHeading = Array.from(standalone.querySelectorAll('h3')).find(node => node.textContent === 'No hot callouts yet')!;
  expect(standaloneHeading.closest('div.flex.w-full')!.className).not.toMatch(/\bmt-\d+\b/);
}

function r015HomeChangeWindowPillShowsDropdownIndicator() {
  const explore = {
    rows: [], snapshot: null, ranking: { state: 'loading' }, loading: true, hasMore: false, loadingMore: false, moreError: null,
    loadMore() {}, retryMore() {}, reload() {}, retrySources() {},
    stats: { state: 'loading' }, listings: { state: 'loading' }, metadata: { state: 'loading' }, enrichmentPending: false,
  } as unknown as ExploreState;
  const html = renderToStaticMarkup(
    <WagmiProvider config={wagmiConfig}>
      <QueryClientProvider client={new QueryClient()}>
        <TrendingColumn columnId="home-1" filter="" density="comfortable" view="list" category="trending" setCategory={() => {}} explore={explore} />
      </QueryClientProvider>
    </WagmiProvider>,
  );
  const select = parse(html).querySelector<HTMLSelectElement>('select[aria-label="Change window"]')!;
  expect(select).not.toBeNull();
  // The narrow-column pill keeps its dropdown indicator: the picker icon the compact variant hides is shown again.
  const pill = select.parentElement!.parentElement!;
  expect(pill.className.split(/\s+/)).toContain('[&_select::picker-icon]:block');
}

describe('home minors', () => {
  it(r117LivePillShowsLiveStatusAndPauseAction.name, r117LivePillShowsLiveStatusAndPauseAction);
  it(r014CalloutsEmptyStateLinesUpWithNeighbouringColumns.name, r014CalloutsEmptyStateLinesUpWithNeighbouringColumns);
  it(r015HomeChangeWindowPillShowsDropdownIndicator.name, r015HomeChangeWindowPillShowsDropdownIndicator);
});
