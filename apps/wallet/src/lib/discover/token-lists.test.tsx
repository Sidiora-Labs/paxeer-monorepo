// @vitest-environment jsdom
import { act, useState, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { useOpenApp } from '@/widgets/discover/DiscoverParts';
import { DISCOVER_APPS } from '@/widgets/discover/discoverApps';
import { discoverRows } from '@/widgets/discover/discoverRows';
import {
  DISCOVER_TOKEN_WORDING,
  viewRows,
  type DiscoverTokens,
} from '@/widgets/discover/discoverTokens';
import { AppCard, AppRow, RankedTokenList } from '@/widgets/discover/RankedTokenList';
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
    expect(rowsFor(category, explorer)).toEqual({ state: 'empty', source: null, rows: [] });
    await render(<TokenList key={category} category={category} data={data} />);
    expect(container.querySelector('[data-state="empty"]')).not.toBeNull();
    expect(container.textContent).toContain(DISCOVER_TOKEN_WORDING.empty);
    expect(container.querySelector('[data-source="explorer"]')).toBeNull();
    const refresh = container.querySelector('button');
    expect(refresh?.textContent).toBe(
      `${DISCOVER_TOKEN_WORDING.refresh}${DISCOVER_TOKEN_WORDING.refreshing}`
    );
    expect(refresh?.className).toContain('h-button');
    await act(async () => refresh?.click());
    expect(container.querySelector('output')?.textContent).toBe('1');
  }
}

async function discover_default_fallback_shows_one_explanatory_footnote() {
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
