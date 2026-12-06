// @vitest-environment jsdom
import { act, useState, type ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { useOpenApp } from '@/widgets/discover/DiscoverParts';
import { DISCOVER_APPS } from '@/widgets/discover/discoverApps';
import { discoverRows } from '@/widgets/discover/discoverRows';
import {
  DISCOVER_TOKEN_WORDING,
  setDiscoverCategory,
  sortRows,
  viewRows,
  type DiscoverTokens,
} from '@/widgets/discover/discoverTokens';
import { AppCard, AppIcon, AppRow, RankedTokenList } from '@/widgets/discover/RankedTokenList';
import { DiscoverTokensPage } from '@/widgets/discover/DiscoverTokensPage';
import { queryKeys } from '@/lib/queries/keys';
import { scopedQueryKey } from '@/lib/queries/scope';
import { selectedWalletChainId } from '@/lib/wallet-read-contract';
import { surfaceTokens } from '@/theme/tokens';
import type { EnrichedRankedToken } from '../api';
import { ShellProvider } from '@/widgets/shell/ShellProvider';
import { useShell } from '@/widgets/shell/useShell';
import type { RankingCategory } from '../api';
import type { DiscoverList } from './list';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const categories = ['breakout', 'new', 'top_volume', 'unusual', 'movers'] as const;
const explorer: DiscoverList = {
  source: 'explorer',
  items: [
    {
      address: '0x1111111111111111111111111111111111111111',
      name: 'Discover token',
      symbol: 'DISC',
      decimals: '18',
      price: null,
      marketCap: null,
      holders: null,
      volume24h: null,
      iconUrl: null,
    },
  ],
};

function rowsFor(category: RankingCategory, data: DiscoverList) {
  return discoverRows(
    { data: [], isFetching: false, isError: false },
    { category, data, isFetching: false, isError: false }
  );
}

const clients: QueryClient[] = [];
let root: Root;
let container: HTMLDivElement;

beforeEach(() => {
  window.history.replaceState(null, '', '/wallet/?screen=discover');
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  clients.splice(0).forEach((client) => client.clear());
  setDiscoverCategory('trending');
  window.history.replaceState(null, '', '/wallet/');
});

async function render(children: ReactNode) {
  await act(async () => root.render(children));
}

function TokenList({ category, data }: { category: RankingCategory; data: DiscoverList }) {
  const result = rowsFor(category, data);
  const [refreshes, setRefreshes] = useState(0);
  const tokens: DiscoverTokens = {
    rows: viewRows(result.rows, []),
    source: result.source,
    status: result.state,
    stale: false,
    fetching: false,
    updatedAt: null,
    refetch: () => setRefreshes((value) => value + 1),
  };
  return (
    <>
      <RankedTokenList
        tokens={tokens}
        count={50}
        online
        categoryEmpty={category !== 'trending'}
        note="Tokens known to the explorer. No pool is ranked yet."
        onOpen={(row) => window.history.pushState(null, '', `/wallet/?token=${row.tokenAddress}`)}
      />
      <output>{refreshes}</output>
    </>
  );
}

async function discover_nondefault_empty_rankings_show_an_empty_list_with_refresh() {
  for (const category of categories) {
    const data: DiscoverList = { source: 'ranking', items: [] };
    expect(rowsFor(category, data)).toEqual({ state: 'empty', source: null, rows: [] });
    expect(rowsFor(category, explorer)).toEqual(rowsFor('trending', explorer));
    await render(<TokenList key={category} category={category} data={data} />);
    expect(container.querySelector('[data-state="empty"]')).not.toBeNull();
    expect(container.textContent).toContain(DISCOVER_TOKEN_WORDING.empty);
    expect(container.querySelector('[data-source="explorer"]')).toBeNull();
    const refresh = container.querySelector('button');
    expect(refresh?.textContent).toBe(DISCOVER_TOKEN_WORDING.refresh);
    expect(refresh?.parentElement?.querySelector('[data-role="empty-title"]')).not.toBeNull();
    expect(refresh?.parentElement?.className).toContain('[&_button]:h-button');
    expect(container.querySelectorAll('button')).toHaveLength(1);
    await act(async () => refresh?.click());
    expect(container.querySelector('output')?.textContent).toBe('1');
    await render(<TokenList key={`${category}-explorer`} category={category} data={explorer} />);
    expect(container.querySelector('[data-state="rows"]')).not.toBeNull();
    expect(container.querySelectorAll('[data-source="explorer"]')).toHaveLength(1);
    expect(container.textContent).toContain('Discover token');
    expect(container.textContent).toContain(DISCOVER_TOKEN_WORDING.fallback);
    expect(container.querySelector('[data-state="empty"]')).toBeNull();
  }
}

async function discover_default_fallback_shows_one_explanatory_footnote() {
  expect(DISCOVER_TOKEN_WORDING.fallback).toBe(
    'Tokens known to the explorer. Rankings are not available right now.'
  );
  expect(rowsFor('trending', explorer).source).toBe('explorer');
  await render(<TokenList category="trending" data={explorer} />);
  expect(container.querySelector('[data-state="rows"]')).not.toBeNull();
  expect(container.querySelectorAll('[data-source="explorer"]')).toHaveLength(1);
  expect(
    Array.from(container.querySelectorAll('p')).filter(
      (p) => p.textContent === DISCOVER_TOKEN_WORDING.fallback
    )
  ).toHaveLength(1);
  expect(container.textContent).not.toContain(
    'Tokens known to the explorer. No pool is ranked yet.'
  );
}

function Apps({ cards }: { cards: boolean }) {
  const openApp = useOpenApp();
  const shell = useShell();
  const [release, setRelease] = useState<(() => void) | null>(null);
  return (
    <>
      <button
        onClick={() => {
          if (release) {
            release();
            setRelease(null);
          } else setRelease(() => shell.hold('app-navigation'));
        }}
      >
        Toggle hold
      </button>
      <ul>
        {DISCOVER_APPS.map((app) =>
          cards ? (
            <AppCard key={app.id} app={app} onOpen={openApp} />
          ) : (
            <AppRow key={app.id} app={app} onOpen={openApp} />
          )
        )}
      </ul>
    </>
  );
}

async function discover_surface_rows_and_cards_open_through_the_shell() {
  for (const cards of [false, true]) {
    await render(
      <ShellProvider
        key={String(cards)}
        interface={cards ? 'desktop' : 'phone'}
        routerPush={(path) => window.history.pushState(null, '', path)}
      >
        <Apps cards={cards} />
      </ShellProvider>
    );
    const launchpad = DISCOVER_APPS.find((app) => app.surface === 'launchpad');
    expect(launchpad?.target.kind).toBe('surface');
    if (!launchpad || launchpad.target.kind !== 'surface')
      throw new Error('Launchpad surface is required');
    const target = container.querySelector<HTMLButtonElement>(
      `[data-discover-app="${launchpad.id}"]`
    );
    expect(target?.tagName).toBe('BUTTON');
    expect(target?.querySelector('.lucide-chevron-right')).not.toBeNull();
    expect(target?.querySelector('.lucide-external-link')).toBeNull();
    const hold = container.querySelector<HTMLButtonElement>('button');
    await act(async () => hold?.click());
    const before = window.location.pathname;
    await act(async () => target?.click());
    expect(window.location.pathname).toBe(before);
    await act(async () => hold?.click());
    await act(async () => target?.click());
    expect(window.location.pathname).toBe(launchpad.target.href);
    for (const app of DISCOVER_APPS) {
      const element = container.querySelector(`[data-discover-app="${app.id}"]`);
      const external = app.target.kind === 'external' || app.target.kind === 'explorer';
      expect(element?.querySelector('.lucide-external-link') !== null).toBe(external);
      expect(element?.querySelector('.lucide-chevron-right') !== null).toBe(!external);
    }
  }
}

test(
  discover_nondefault_empty_rankings_show_an_empty_list_with_refresh.name,
  discover_nondefault_empty_rankings_show_an_empty_list_with_refresh
);
test(
  discover_default_fallback_shows_one_explanatory_footnote.name,
  discover_default_fallback_shows_one_explanatory_footnote
);
test(
  discover_surface_rows_and_cards_open_through_the_shell.name,
  discover_surface_rows_and_cards_open_through_the_shell
);

const ranked: EnrichedRankedToken[] = [
  {
    poolAddress: '0x2222222222222222222222222222222222222222',
    tokenAddress: '0x1111111111111111111111111111111111111111',
    name: 'Zinc',
    symbol: 'ZNC',
    logoUrl: null,
    price: 2,
    priceChange24h: 4,
    rank: 1,
    volume24h: 20,
    marketCap: 200,
    holderCount: 10,
    score: 5,
    category: 'trending',
  },
  {
    poolAddress: '0x4444444444444444444444444444444444444444',
    tokenAddress: '0x3333333333333333333333333333333333333333',
    name: 'amber',
    symbol: 'AMB',
    logoUrl: null,
    price: 1,
    priceChange24h: -3,
    rank: 2,
    volume24h: 10,
    marketCap: 300,
    holderCount: 20,
    score: 3,
    category: 'trending',
  },
];

async function renderPage(mode: 'phone' | 'desktop', source: 'ranking' | 'explorer') {
  const client = new QueryClient();
  clients.push(client);
  client.setQueryData(queryKeys.rankings('trending', 50), source === 'ranking' ? ranked : []);
  client.setQueryData(
    scopedQueryKey(['discover', selectedWalletChainId(), 'trending']),
    source === 'ranking' ? { source: 'ranking', items: [] } : explorer
  );
  await render(
    <QueryClientProvider client={client}>
      <ShellProvider interface={mode}>
        <DiscoverTokensPage />
      </ShellProvider>
    </QueryClientProvider>
  );
}

async function click(element: Element | null) {
  expect(element).not.toBeNull();
  await act(async () => (element as HTMLButtonElement).click());
}

async function discover_explorer_sort_selects_and_checks_price() {
  await renderPage('phone', 'explorer');
  const pill = container.querySelector('[aria-label="Sort: Price"]');
  expect(pill?.textContent).toBe('Price');
  await click(pill);
  const options = document.querySelectorAll('[role="menuitemradio"]');
  expect(options[0]?.textContent).toBe('Price');
  expect(options[0]?.getAttribute('aria-checked')).toBe('true');
  expect(
    Array.from(options).filter((option) => option.getAttribute('aria-checked') === 'true')
  ).toHaveLength(1);
  expect(Array.from(options).map((option) => option.textContent)).not.toContain('Rank');
}

async function discover_desktop_sorts_by_name_only_from_the_table_header() {
  for (const source of ['ranking', 'explorer'] as const) {
    await renderPage('desktop', source);
    expect(container.querySelector('[aria-label^="Sort:"]')).toBeNull();
    expect(container.querySelector('[aria-label^="Sort by"]')).toBeNull();
    const table = container.querySelector('[role="table"]');
    expect(table).not.toBeNull();
    const buttons = Array.from(table!.querySelectorAll('button'));
    expect(buttons.length).toBeGreaterThan(0);
    expect(buttons.every((button) => button.closest('[role="columnheader"]'))).toBe(true);
    const token = buttons.find((button) => button.textContent === 'Token');
    await click(token ?? null);
    expect(token?.closest('[role="columnheader"]')?.getAttribute('aria-sort')).toBe('ascending');
    if (source === 'ranking') {
      const names = () =>
        Array.from(table!.querySelectorAll('[role="rowgroup"]:last-child [role="row"]')).map(
          (row) => row.querySelector('[role="cell"]:nth-child(2)')?.textContent
        );
      expect(names()).toEqual(['amberAMB', 'ZincZNC']);
      await click(token ?? null);
      expect(token?.closest('[role="columnheader"]')?.getAttribute('aria-sort')).toBe('descending');
      expect(names()).toEqual(['ZincZNC', 'amberAMB']);
      await click(buttons.find((button) => button.textContent === '#') ?? null);
      expect(table?.querySelector('[aria-sort="ascending"]')?.textContent).toBe('#');
    }
    await render(<></>);
  }
}

async function discover_phone_headers_name_the_displayed_figures() {
  await renderPage('phone', 'ranking');
  const header = () => container.querySelector('[data-discover-columns]');
  expect(header()?.textContent).toBe('#  TokenPrice');
  expect(header()?.className).toContain('min-h-control-sm');
  expect(header()?.className).toContain('text-footnote');
  expect(header()?.className).toContain('text-pax-secondary');
  await click(container.querySelector('[aria-label="Sort: Rank"]'));
  await click(
    Array.from(document.querySelectorAll('[role="menuitemradio"]')).find(
      (option) => option.textContent === '24h change'
    ) ?? null
  );
  expect(header()?.textContent).toBe('#  Token24h change');
  const first = container.querySelector('[data-source="ranking"]');
  expect(first?.querySelector('.text-right > span')?.textContent).toBe('+4.00%');
}

async function discover_failed_empty_and_stale_regions_have_their_own_actions() {
  for (const mode of ['phone', 'desktop'] as const) {
    let retries = 0;
    const result = discoverRows(
      { isFetching: false, isError: true },
      { isFetching: false, isError: true }
    );
    const tokens: DiscoverTokens = {
      rows: [],
      source: result.source,
      status: result.state,
      stale: false,
      fetching: false,
      updatedAt: null,
      refetch: () => {
        retries += 1;
      },
    };
    const show = async (value: DiscoverTokens, online = true) =>
      render(
        <RankedTokenList
          tokens={value}
          count={50}
          online={online}
          onOpen={() => {}}
          table={
            mode === 'desktop'
              ? (rows) => <span>{rows.map((row) => row.name).join(', ')}</span>
              : undefined
          }
        />
      );
    await show(tokens);
    const failed = container.querySelector('[data-state="failed"]');
    const region = failed?.querySelector('[data-kind="unavailable"]');
    expect(region?.textContent).toContain('Tokens could not be loaded');
    expect(failed?.textContent).not.toContain('Rows may be out of date');
    expect(region?.querySelector('button')?.textContent).toBe('Try again');
    await click(region?.querySelector('button') ?? null);
    expect(retries).toBe(1);
    await show({ ...tokens, status: 'empty' });
    const empty = container.querySelector('[data-state="empty"]');
    expect(empty?.textContent).not.toContain('Tokens could not be loaded');
    const refresh = empty?.querySelector('button');
    expect(refresh?.textContent).toBe('Refresh');
    expect(refresh?.parentElement?.querySelector('[data-role="empty-title"]')).not.toBeNull();
    await click(refresh ?? null);
    expect(retries).toBe(2);
    const rows = viewRows(
      discoverRows(
        { data: ranked, isFetching: false, isError: false },
        { isFetching: false, isError: false }
      ).rows,
      ranked
    );
    await show({
      ...tokens,
      rows,
      source: 'ranking',
      status: 'rows',
      stale: true,
      updatedAt: Date.now(),
    });
    expect(container.textContent).toContain('Rows may be out of date.');
    expect(container.textContent).toContain('Zinc');
    expect(container.querySelector('[data-ui="notice"]')?.getAttribute('data-tone')).toBe(
      'warning'
    );
    expect(container.textContent).not.toContain('Tokens could not be loaded');
    await click(container.querySelector('button'));
    expect(retries).toBe(3);
    await show(tokens, false);
    expect(container.textContent).toContain('You are offline');
    expect(container.querySelector('button')).toBeNull();
  }
}

async function discover_app_artwork_has_contrast_in_both_themes() {
  const color = surfaceTokens['--color-token-fallback'];
  const channels = color
    .slice(1)
    .match(/../g)!
    .map((channel) => {
      const value = parseInt(channel, 16) / 255;
      return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    });
  const luminance = channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
  expect(1.05 / (luminance + 0.05)).toBeGreaterThanOrEqual(3);
  const app = DISCOVER_APPS.find((app) => app.id === 'explorer')!;
  for (const theme of ['light', 'dark']) {
    document.documentElement.setAttribute('data-theme', theme);
    for (const size of [40, 48] as const) {
      await render(<AppIcon app={app} size={size} />);
      const image = container.querySelector('img');
      expect(image?.getAttribute('src')).toBe(app.art);
      expect(image?.parentElement?.className).toContain('bg-pax-token-fallback');
      expect(image?.parentElement?.className).toContain(`size-icon-${size}`);
    }
  }
  document.documentElement.removeAttribute('data-theme');
}

function discover_name_sort_is_stable_and_does_not_mutate_the_read() {
  const rows = viewRows(
    discoverRows(
      { data: ranked, isFetching: false, isError: false },
      { isFetching: false, isError: false }
    ).rows,
    ranked
  );
  const original = [...rows];
  expect(sortRows(rows, 'name', 'asc').map((row) => row.name)).toEqual(['amber', 'Zinc']);
  expect(sortRows(rows, 'name', 'desc').map((row) => row.name)).toEqual(['Zinc', 'amber']);
  expect(rows).toEqual(original);
  const equal = [
    { ...rows[0], name: 'Amber' },
    { ...rows[1], name: 'amber' },
  ];
  expect(sortRows(equal, 'name', 'asc')).toEqual(equal);
  expect(sortRows(equal, 'name', 'desc')).toEqual(equal);
}

test(
  discover_explorer_sort_selects_and_checks_price.name,
  discover_explorer_sort_selects_and_checks_price
);
test(
  discover_desktop_sorts_by_name_only_from_the_table_header.name,
  discover_desktop_sorts_by_name_only_from_the_table_header
);
test(
  discover_phone_headers_name_the_displayed_figures.name,
  discover_phone_headers_name_the_displayed_figures
);
test(
  discover_failed_empty_and_stale_regions_have_their_own_actions.name,
  discover_failed_empty_and_stale_regions_have_their_own_actions
);
test(
  discover_app_artwork_has_contrast_in_both_themes.name,
  discover_app_artwork_has_contrast_in_both_themes
);
test(
  discover_name_sort_is_stable_and_does_not_mutate_the_read.name,
  discover_name_sort_is_stable_and_does_not_mutate_the_read
);
