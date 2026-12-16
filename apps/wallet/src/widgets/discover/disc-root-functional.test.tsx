// @vitest-environment jsdom
import { act, useLayoutEffect, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { ShellHeader } from '@/components/nav/ShellHeader';
import type { EnrichedRankedToken } from '@/lib/api';
import type { DiscoverList } from '@/lib/discover';
import { queryKeys } from '@/lib/queries/keys';
import { scopedQueryKey } from '@/lib/queries/scope';
import { selectedWalletChainId } from '@/lib/wallet-read-contract';
import { LocaleProvider } from '@/providers/LocaleProvider';
import { FrameContext, type ShellCore, type ShellApi } from '@/widgets/shell/context';
import { ShellProvider } from '@/widgets/shell/ShellProvider';
import { useShell, useShellChrome, useShellCore } from '@/widgets/shell/useShell';
import { registryConfig, getShellRoute } from '@/widgets/shell/registerShellRoute';
import { collectPaletteItems } from '@/widgets/shell/desktop/palette/registry';
import { DiscoverWidget } from './shell-route';
import { FilterMenu, FeaturedCard, useOpenApp } from './DiscoverParts';
import { addRecentSearch, clearRecentSearches, useRecentSearches } from './DiscoverSearch';
import { CATEGORY_OPTIONS, EXPLORER_NOTE } from './DiscoverWidget';
import { DISCOVER_APPS } from './discoverApps';
import { DISCOVER_CATEGORIES, setDiscoverCategory } from './discoverTokens';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const amber: EnrichedRankedToken = {
  poolAddress: '0x1111111111111111111111111111111111111111',
  tokenAddress: '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
  name: 'Amber Network Token',
  symbol: 'AMB',
  logoUrl: null,
  price: 2.5,
  priceChange24h: 3.5,
  rank: 1,
  volume24h: 100,
  marketCap: 200,
  holderCount: 20,
  score: 9,
  category: 'trending',
};
const explorer: DiscoverList = {
  source: 'explorer',
  items: [
    {
      address: amber.tokenAddress,
      name: amber.name,
      symbol: amber.symbol,
      decimals: '18',
      price: '2.5',
      marketCap: null,
      holders: '20',
      volume24h: null,
      iconUrl: null,
    },
  ],
};

let root: Root | null = null;
let container: HTMLDivElement;
let client: QueryClient;
let core: ShellCore | null = null;
let actions: ShellApi | null = null;
let opened: string[];

function shell(): ShellCore {
  if (!core) throw new Error('Discover shell is not mounted');
  return core;
}

function Probe() {
  const current = useShellCore();
  const api = useShell();
  useLayoutEffect(() => {
    core = current;
    actions = api;
  });
  return null;
}

function Header() {
  const chrome = useShellChrome();
  const config = chrome.headers['root:discover'];
  return config ? <ShellHeader {...config} /> : null;
}

function seed(
  ranking: EnrichedRankedToken[] = [amber],
  list: DiscoverList = { source: 'ranking', items: [] }
) {
  for (const category of DISCOVER_CATEGORIES) {
    for (const limit of [20, 50])
      client.setQueryData(queryKeys.rankings(category.value, limit), ranking);
    client.setQueryData(
      scopedQueryKey(['discover', selectedWalletChainId(), category.value]),
      list
    );
  }
}

async function render(children: ReactNode, iface: 'phone' | 'desktop' = 'phone') {
  await act(async () => {
    root ??= createRoot(container);
    root.render(
      <QueryClientProvider client={client}>
        <LocaleProvider>
          <ShellProvider
            config={registryConfig}
            interface={iface}
            routerPush={(path) => opened.push(path)}
          >
            <Probe />
            <FrameContext.Provider
              value={{
                id: 'root:discover',
                kind: 'tab-root',
                isTop: true,
                sheetId: null,
                route: { name: 'discover' },
                scrollRef: { current: null },
              }}
            >
              {iface === 'phone' && <Header />}
              {children}
            </FrameContext.Provider>
          </ShellProvider>
        </LocaleProvider>
      </QueryClientProvider>
    );
  });
}

function element<T extends Element = HTMLElement>(selector: string): T {
  const found = document.querySelector<T>(selector);
  if (!found) throw new Error(`Discover control is missing: ${selector}`);
  return found;
}

async function click(target: HTMLElement) {
  await act(async () => {
    target.click();
  });
}

async function settledHistory(action: () => void) {
  await act(async () => {
    const pop = new Promise<void>((resolve) =>
      window.addEventListener('popstate', () => resolve(), { once: true })
    );
    action();
    await pop;
  });
}

beforeEach(() => {
  window.history.replaceState(null, '', '/wallet/?screen=discover');
  container = document.createElement('div');
  document.body.appendChild(container);
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  core = null;
  opened = [];
  clearRecentSearches();
  setDiscoverCategory('trending');
  seed();
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  core = null;
  client.clear();
  container.remove();
  clearRecentSearches();
  setDiscoverCategory('trending');
  window.history.replaceState(null, '', '/wallet/');
});

async function restored_search_cancel_shows_the_discover_root() {
  await render(null);
  await act(async () => {
    shell().openOverlay('discover-search');
  });
  await render(<DiscoverWidget />);
  expect(shell().location.overlay).toBe('discover-search');
  expect(element('[data-view="discover"] [hidden]')).toBeTruthy();
  await act(async () => element<HTMLInputElement>('[data-shell-search] input').focus());
  const cancel = Array.from(container.querySelectorAll('button')).find(
    (button) => button.textContent === 'Cancel'
  );
  expect(cancel).toBeDefined();
  await settledHistory(() => cancel!.click());
  expect(shell().location.overlay).toBeNull();
  expect(container.querySelector('[data-view="discover"] [hidden]')).toBeNull();
  expect(container.querySelector('[aria-label="Search results"]')).toBeNull();
  expect(shell().location.tab).toBe('discover');
}
test(
  restored_search_cancel_shows_the_discover_root.name,
  restored_search_cancel_shows_the_discover_root
);

function Menu() {
  return (
    <FilterMenu
      overlayId="discover-category"
      label="Category"
      text="Trending"
      options={CATEGORY_OPTIONS}
      value="trending"
      onSelect={setDiscoverCategory}
    />
  );
}

async function restoreMenu() {
  await render(null);
  await act(async () => {
    shell().openOverlay('discover-category');
  });
  await render(<Menu />);
  expect(element('[role="menu"]')).toBeTruthy();
}

async function restored_category_menu_closes_on_escape() {
  await restoreMenu();
  await settledHistory(() =>
    element('[role="menu"]').dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })
    )
  );
  expect(shell().location.overlay).toBeNull();
  expect(document.querySelector('[role="menu"]')).toBeNull();
  expect(document.activeElement).toBe(element('[aria-label="Category"]'));
}
test(restored_category_menu_closes_on_escape.name, restored_category_menu_closes_on_escape);

async function restored_category_menu_closes_when_an_option_is_selected() {
  await restoreMenu();
  await settledHistory(() =>
    element<HTMLButtonElement>('[role="menuitemradio"]:nth-child(2)').click()
  );
  expect(shell().location.overlay).toBeNull();
  expect(document.querySelector('[role="menu"]')).toBeNull();
  await render(<DiscoverWidget />);
  expect(element('[aria-label="Category: Breakout"]')).toBeTruthy();
}
test(
  restored_category_menu_closes_when_an_option_is_selected.name,
  restored_category_menu_closes_when_an_option_is_selected
);

async function restored_category_menu_closes_when_pressed_outside() {
  await restoreMenu();
  await settledHistory(() =>
    element<HTMLElement>('[data-discover-menu] > [aria-hidden="true"]').click()
  );
  expect(shell().location.overlay).toBeNull();
  expect(document.querySelector('[role="menu"]')).toBeNull();
}
test(
  restored_category_menu_closes_when_pressed_outside.name,
  restored_category_menu_closes_when_pressed_outside
);

async function desktop_empty_search_shows_recent_and_trending_and_clears_recent() {
  for (const query of ['one', 'two', 'three', 'four', 'five', 'six']) addRecentSearch(query);
  await render(<DiscoverWidget />, 'desktop');
  expect(container.querySelector('[aria-label="Search results"]')).toBeNull();
  const input = element<HTMLInputElement>('#discover-search');
  await act(async () => input.focus());
  const panel = element('[aria-label="Search results"]');
  expect(panel.textContent).toContain('Recent');
  expect(panel.textContent).toContain('Trending tokens');
  expect(panel.textContent).toContain(amber.name);
  const chips = Array.from(panel.querySelectorAll('button')).filter((button) =>
    ['one', 'two', 'three', 'four', 'five', 'six'].includes(button.textContent ?? '')
  );
  expect(chips.map((button) => button.textContent)).toEqual([
    'six',
    'five',
    'four',
    'three',
    'two',
  ]);
  const clear = Array.from(panel.querySelectorAll('button')).find(
    (button) => button.textContent === 'Clear'
  );
  expect(clear).toBeDefined();
  await act(async () => clear!.focus());
  expect(container.querySelector('[aria-label="Search results"]')).not.toBeNull();
  await click(clear!);
  expect(element('[aria-label="Search results"]').textContent).not.toContain('Recent');
  expect(element('[aria-label="Search results"]').textContent).toContain('Trending tokens');
  await act(async () => input.focus());
  await act(async () =>
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  );
  expect(container.querySelector('[aria-label="Search results"]')).toBeNull();
  expect(container.textContent).toContain('Token rankings');
}
test(
  desktop_empty_search_shows_recent_and_trending_and_clears_recent.name,
  desktop_empty_search_shows_recent_and_trending_and_clears_recent
);

async function phone_explorer_list_disables_category_and_explains_the_list() {
  seed([], explorer);
  await render(<DiscoverWidget />);
  const category = element<HTMLButtonElement>('[aria-label="Category: Trending"]');
  expect(category.disabled).toBe(true);
  await click(category);
  expect(shell().location.overlay).toBeNull();
  expect(container.textContent?.split(EXPLORER_NOTE)).toHaveLength(2);
  expect(element('[data-source="explorer"]').textContent).toContain(amber.name);
}
test(
  phone_explorer_list_disables_category_and_explains_the_list.name,
  phone_explorer_list_disables_category_and_explains_the_list
);

async function desktop_explorer_list_disables_every_category_and_more() {
  seed([], explorer);
  await render(<DiscoverWidget />, 'desktop');
  const buttons = element('[aria-label="Token category"]').querySelectorAll('button');
  expect(buttons).toHaveLength(4);
  for (const button of buttons) expect(button.disabled).toBe(true);
  expect(container.textContent?.split(EXPLORER_NOTE)).toHaveLength(2);
}
test(
  desktop_explorer_list_disables_every_category_and_more.name,
  desktop_explorer_list_disables_every_category_and_more
);

async function ranked_lists_keep_categories_available() {
  await render(<DiscoverWidget />);
  expect(element<HTMLButtonElement>('[aria-label="Category: Trending"]').disabled).toBe(false);
  expect(container.textContent).not.toContain(EXPLORER_NOTE);
  await render(<DiscoverWidget />, 'desktop');
  for (const button of element('[aria-label="Token category"]').querySelectorAll('button'))
    expect(button.disabled).toBe(false);
}
test(ranked_lists_keep_categories_available.name, ranked_lists_keep_categories_available);

function LaunchpadFeature() {
  const open = useOpenApp();
  const app = DISCOVER_APPS.find((entry) => entry.surface === 'launchpad');
  if (!app) throw new Error('Launchpad is not in Discover');
  return <FeaturedCard app={app} index={0} count={1} onOpen={open} />;
}

async function featured_wallet_app_opens_through_the_shell() {
  await render(<LaunchpadFeature />);
  const card = element<HTMLButtonElement>('[data-discover-app="surface-launchpad"]');
  expect(card.tagName).toBe('BUTTON');
  expect(card.querySelector('.lucide-chevron-right')).not.toBeNull();
  expect(card.querySelector('.lucide-external-link')).toBeNull();
  await click(card);
  expect(opened).toEqual(['/surfaces/launchpad']);
}
test(featured_wallet_app_opens_through_the_shell.name, featured_wallet_app_opens_through_the_shell);

async function token_rankings_palette_uses_the_registered_discover_page() {
  await render(null, 'desktop');
  expect(getShellRoute('discover')?.component).toBe(DiscoverWidget);
  expect(getShellRoute('discover-tokens')?.desktop?.layout).toBe('wide');
  const item = collectPaletteItems().find((entry) => entry.key === 'discover:token-rankings');
  expect(item).toBeDefined();
  expect(actions).not.toBeNull();
  await act(async () => item!.run(actions!));
  expect(shell().location.stack.at(-1)).toEqual({ name: 'discover-tokens' });
}
test(
  token_rankings_palette_uses_the_registered_discover_page.name,
  token_rankings_palette_uses_the_registered_discover_page
);

function RecentList() {
  return <output>{useRecentSearches().join(',')}</output>;
}

async function recent_searches_are_deduplicated_and_limited_to_five() {
  await render(<RecentList />);
  await act(async () => {
    for (const query of ['Amber', 'Birch', 'Cedar', 'Dogwood', 'Elm', 'Fir', ' amber '])
      addRecentSearch(query);
  });
  expect(container.querySelector('output')?.textContent).toBe('amber,Fir,Elm,Dogwood,Cedar');
  await act(async () => clearRecentSearches());
  expect(container.querySelector('output')?.textContent).toBe('');
}
test(
  recent_searches_are_deduplicated_and_limited_to_five.name,
  recent_searches_are_deduplicated_and_limited_to_five
);
