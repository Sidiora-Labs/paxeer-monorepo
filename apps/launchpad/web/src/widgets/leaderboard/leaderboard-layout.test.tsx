/** Leaderboard screen structure: heading row, one control row, cards for the competition, standings and side list. */
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createRequire } from 'node:module';
import React, { act } from 'react';
import type { Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, describe, expect, it } from 'vitest';

interface BrowserDom { window: Window & typeof globalThis }
type JsdomModule = { JSDOM: new (html: string, options: { url: string; pretendToBeVisual: boolean }) => BrowserDom };
const { JSDOM } = createRequire(import.meta.url)('jsdom') as JsdomModule;
const dom = new JSDOM('<!DOCTYPE html><html><body></body></html>', { url: 'http://localhost:3000/leaderboard', pretendToBeVisual: true });
const browserGlobals = globalThis as unknown as Record<string, unknown>;
for (const key of Object.getOwnPropertyNames(dom.window)) {
  if (key in globalThis || key.startsWith('_')) continue;
  const value = (dom.window as unknown as Record<string, unknown>)[key];
  browserGlobals[key] = typeof value === 'function' && !/^[A-Z]/.test(key) ? value.bind(dom.window) : value;
}
browserGlobals.window = dom.window;
browserGlobals.document = dom.window.document;
browserGlobals.IS_REACT_ACT_ENVIRONMENT = true;
if (typeof navigator !== 'undefined' && navigator.onLine === undefined) Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });

let viewportWidth = 1440;
(dom.window as unknown as { matchMedia: (query: string) => MediaQueryList }).matchMedia = (query: string) => {
  const min = Number(/min-width:\s*(\d+)px/.exec(query)?.[1] ?? 0);
  return { matches: viewportWidth >= min, media: query, onchange: null, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false } as MediaQueryList;
};

const server = createServer((_request, response) => {
  response.writeHead(404, { 'content-type': 'application/json', 'access-control-allow-origin': '*' });
  response.end(JSON.stringify({ code: 'NOT_FOUND', requestId: 'req-miss' }));
});
const origin = await new Promise<string>(resolve => server.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}`)));
for (const name of ['DATA_API_URL', 'GATEWAY_URL', 'USER_API_URL', 'METADATA_API_URL', 'PNL_API_URL', 'SOCIAL_API_URL']) process.env[`NEXT_PUBLIC_${name}`] = origin;

const { createRoot } = await import('react-dom/client');
const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query');
const { WagmiProvider, createConfig, http } = await import('wagmi');
const { injected } = await import('wagmi/connectors');
const { defineChain } = await import('viem');
const { LeaderboardView } = await import('./leaderboard-view');
const { CupHero } = await import('./cups/cup-hero');
const { RankRow } = await import('./rank-row');
const { RankingTable } = await import('./ranking-table');
type Cup = import('./cups/cups-contract').Cup;

const chain = defineChain({ id: 125, name: 'Paxeer', nativeCurrency: { name: 'PAX', symbol: 'PAX', decimals: 18 }, rpcUrls: { default: { http: ['http://127.0.0.1:1'] } } });
const wagmiConfig = createConfig({ chains: [chain], connectors: [injected()], transports: { 125: http('http://127.0.0.1:1', { retryCount: 0, timeout: 500 }) }, ssr: false, multiInjectedProviderDiscovery: false });

/** The side list module is loaded when a test needs it. */
async function railModule(): Promise<{ LeaderboardCalloutsRail: React.ComponentType }> {
  return import('./leaderboard-callouts-rail');
}

function mount(node: React.ReactNode, width = 1440, search = '') {
  viewportWidth = width;
  window.history.replaceState(null, '', `/leaderboard${search}`);
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root: Root = createRoot(container);
  act(() => { root.render(<WagmiProvider config={wagmiConfig}><QueryClientProvider client={queryClient}>{node}</QueryClientProvider></WagmiProvider>); });
  return { root, container, queryClient };
}
function unmount(view: ReturnType<typeof mount>) {
  act(() => view.root.unmount());
  view.queryClient.clear();
  view.container.remove();
}
async function waitFor(check: () => boolean, timeoutMs = 6000) {
  const deadline = Date.now() + timeoutMs;
  while (!check()) {
    if (Date.now() > deadline) throw new Error(`Condition not met in time: ${document.body.textContent?.slice(0, 600)}`);
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
  }
}
function render(node: React.ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const html = renderToStaticMarkup(<QueryClientProvider client={client}>{node}</QueryClientProvider>);
  return new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html').body;
}
const classes = (element: Element | null) => (element?.getAttribute('class') ?? '').split(/\s+/);
/** A card is a hairline frame (one surface step, edge-width padding) around the card surface. */
const cardOf = (element: Element | null) => element?.closest('[data-card]') ?? null;

const hour = 3_600_000;
const liveCup = (): Cup => ({
  cupId: '7f3b2a10-5c4d-4e8f-9a1b-2c3d4e5f6a7b', name: 'Winter trading cup', mode: 'solo', scoring: 'pnl', status: 'live',
  startsAt: new Date(Date.now() - 48 * hour).toISOString(), endsAt: new Date(Date.now() + 3 * 24 * hour + 5 * hour).toISOString(),
  prizePoolRaw: '25000000000', prizeLadder: [{ rank: 1, amountRaw: '10000000000' }, { rank: 2, amountRaw: '6000000000' }],
  rulesMarkdown: 'Realised profit only.',
});

afterAll(() => new Promise<void>(resolve => server.close(() => resolve())));

describe('leaderboard heading and control row', () => {
  it('headingIsTwentyPixelSemiboldWithChipSectionsAndMenusOnOneRow', () => {
    const view = mount(<LeaderboardView />);
    try {
      const heading = view.container.querySelector('h1')!;
      expect(heading.textContent).toBe('Leaderboard');
      expect(classes(heading)).toEqual(expect.arrayContaining(['text-base', 'font-semibold']));
      expect(classes(heading)).not.toContain('font-bold');
      const row = view.container.querySelector('[data-control-row]')!;
      expect(row).not.toBeNull();
      expect(heading.parentElement!.nextElementSibling).toBe(row);
      const tablist = row.querySelector('[role=tablist]')!;
      expect(tablist.getAttribute('aria-label')).toBe('Leaderboard sections');
      expect(classes(tablist)).not.toContain('sl-hairline');
      expect(tablist.closest('.sl-hairline')).toBeNull();
      const tabs = Array.from(tablist.querySelectorAll('[role=tab]'));
      expect(tabs.map(tab => tab.textContent)).toEqual(['Traders', 'Rewards']);
      for (const tab of tabs) expect(classes(tab)).toEqual(expect.arrayContaining(['h-control-height-sm', 'rounded-xs', 'text-sm', 'font-semibold']));
      expect(classes(tabs[0])).toEqual(expect.arrayContaining(['bg-surface-2', 'text-text']));
      expect(classes(tabs[1])).toEqual(expect.arrayContaining(['bg-surface-1', 'text-text-muted']));
      // No underline marker inside a chip.
      expect(tabs[0].querySelector('span[aria-hidden=true].absolute')).toBeNull();
      const menus = Array.from(row.querySelectorAll('button[aria-haspopup=menu]'));
      expect(menus.map(menu => menu.getAttribute('aria-label'))).toEqual(['Ranking window: Last 24 hours', 'Sort: Highest profit']);
      for (const menu of menus) expect(classes(menu)).toEqual(expect.arrayContaining(['rounded-xs']));
      const toggle = row.querySelector('input[role=switch]')!;
      expect(toggle).not.toBeNull();
      expect(document.getElementById(toggle.getAttribute('aria-labelledby')!)!.textContent).toBe('Competition');
      // Order on the row: sections first, then the controls.
      expect(tablist.compareDocumentPosition(menus[0]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(view.container.querySelector('[role=radiogroup][aria-label="Ranking period"]')).toBeNull();
    } finally {
      unmount(view);
    }
  });

  it('rewardsSectionDropsTheWindowAndSortMenus', () => {
    const view = mount(<LeaderboardView initialTab="rewards" />, 1440, '?tab=rewards');
    try {
      const row = view.container.querySelector('[data-control-row]')!;
      expect(row.querySelector('#leaderboard-tab-rewards')!.getAttribute('aria-selected')).toBe('true');
      expect(row.querySelectorAll('button[aria-haspopup=menu]')).toHaveLength(0);
      const panel = view.container.querySelector('#leaderboard-panel-rewards')!;
      expect(cardOf(panel.querySelector('section[aria-label="Rewards"]'))).not.toBeNull();
      const section = panel.querySelector('section[aria-label="Rewards"]')!;
      expect(classes(section)).toEqual(expect.arrayContaining(['[&_thead]:normal-case', '[&_tbody_tr]:h-list-row']));
    } finally {
      unmount(view);
    }
  });

  it('sectionChipsKeepTabKeyboardWithManualActivation', () => {
    const view = mount(<LeaderboardView />);
    try {
      const [traders, rewards] = Array.from(view.container.querySelectorAll<HTMLButtonElement>('[data-control-row] [role=tab]'));
      expect(traders.tabIndex).toBe(0);
      expect(rewards.tabIndex).toBe(-1);
      act(() => { traders.focus(); traders.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })); });
      expect(document.activeElement).toBe(rewards);
      expect(traders.getAttribute('aria-selected')).toBe('true');
      act(() => { rewards.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); });
      expect(rewards.getAttribute('aria-selected')).toBe('true');
      expect(rewards.getAttribute('aria-controls')).toBe('leaderboard-panel-rewards');
    } finally {
      unmount(view);
    }
  });

  it('phoneStacksMainColumnThenSideListUnderItsOwnHeading', async () => {
    const { LeaderboardCalloutsRail } = await railModule();
    const view = mount(<LeaderboardView rail={<LeaderboardCalloutsRail />} />, 390);
    try {
      const tabs = Array.from(view.container.querySelectorAll('[role=tab]')).map(tab => tab.textContent);
      expect(tabs).toEqual(['Traders', 'Rewards']);
      const main = view.container.querySelector('[data-leaderboard-main]')!;
      const side = view.container.querySelector('aside[aria-label="Best callouts"]')!;
      expect(side).not.toBeNull();
      expect(side.closest('[role=tabpanel]')).toBeNull();
      expect(main.compareDocumentPosition(side) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(side.querySelector('h2')!.textContent).toBe('Best callouts');
    } finally {
      unmount(view);
    }
  });
});

describe('competition card', () => {
  it('competitionSitsInOneCardInEveryState', () => {
    for (const cup of [
      { state: 'ready' as const, data: null },
      { state: 'loading' as const },
      { state: 'error' as const, error: new Error('x'), retry: () => {} },
      { state: 'ready' as const, data: liveCup() },
    ]) {
      const body = render(<CupHero cup={cup} onRetry={() => {}} />);
      const section = body.querySelector('section[aria-label="Competition"]')!;
      const card = cardOf(section);
      expect(card).not.toBeNull();
      expect(classes(card)).toEqual(expect.arrayContaining(['rounded-md', 'bg-surface-3']));
      expect(classes(section)).toEqual(expect.arrayContaining(['bg-surface-1', 'items-center', 'text-center']));
      expect(body.querySelector('[role=radiogroup]')).toBeNull();
    }
    const empty = render(<CupHero cup={{ state: 'ready', data: null }} onRetry={() => {}} />);
    expect(empty.querySelector('section[aria-label="Competition"]')!.textContent).toContain('No competition scheduled');
  });

  it('liveCompetitionShowsTagNamePrizeCountdownDatesActionFinePrintAndRulesRowInOrder', () => {
    const body = render(<CupHero cup={{ state: 'ready', data: liveCup() }} onRetry={() => {}} />);
    const section = body.querySelector('section[aria-label="Competition"]')!;
    const order = ['[data-cup-part=tag]', '[data-cup-part=name]', '[data-cup-part=prize]', '[data-cup-part=countdown]', '[data-cup-part=dates]', '[data-cup-part=action]', '[data-cup-part=fineprint]', '[data-cup-part=rules]'];
    const parts = order.map(selector => section.querySelector(selector));
    parts.forEach((part, index) => expect(part, order[index]).not.toBeNull());
    for (let index = 1; index < parts.length; index++) {
      expect(parts[index - 1]!.compareDocumentPosition(parts[index]!) & Node.DOCUMENT_POSITION_FOLLOWING, order[index]).toBeTruthy();
    }
    expect(parts[1]!.textContent).toBe('Winter trading cup');
    expect(parts[2]!.textContent).toContain('25,000 USDL');
    const countdown = parts[3]!;
    expect(countdown.textContent).toContain('Ends in');
    const tiles = countdown.querySelectorAll('[data-countdown-tile]');
    expect(tiles).toHaveLength(4);
    expect(classes(tiles[0])).toEqual(expect.arrayContaining(['rounded-sm', 'bg-surface-2']));
    expect(tiles[0].textContent).toMatch(/^3\s*days?$/i);
    const action = parts[5]!.querySelector('a,button')!;
    expect(classes(action)).toEqual(expect.arrayContaining(['bg-accent']));
    const rules = parts[7]!.querySelector('button')!;
    expect(rules.getAttribute('aria-expanded')).toBe('false');
    expect(rules.textContent).toContain('Schedule, scoring, eligibility and rules');
    expect(classes(rules)).toContain('min-h-control-height-lg');
    expect(rules.querySelectorAll('svg')).toHaveLength(2);
  });
});

describe('standings card', () => {
  const wallets = Array.from({ length: 5 }, (_, index) => `0x${String(index + 1).repeat(40)}`);
  function table(sort: 'desc' | 'asc' = 'desc') {
    const rows = [1, 2, 3, 4, 5].map(rank => (
      <RankRow key={rank} rank={rank} wallet={wallets[rank - 1]} metricSigned={String((6 - rank) * 1_000_000_000)} prizeRaw={rank <= 2 ? String((3 - rank) * 1_000_000_000) : null} actions={<button type="button">Follow</button>} />
    ));
    return render(<RankingTable label="Top traders" sort={sort} paidThrough={2}>{sort === 'desc' ? rows : rows.reverse()}</RankingTable>);
  }

  it('standingsSitInOneCardWithSentenceCaseHeadAndRowsWithoutRules', () => {
    const body = table();
    const tableElement = body.querySelector('table')!;
    const card = cardOf(tableElement);
    expect(card).not.toBeNull();
    expect(classes(card)).toEqual(expect.arrayContaining(['rounded-sm', 'bg-surface-3']));
    const head = body.querySelector('thead')!;
    expect(classes(head)).not.toContain('uppercase');
    expect(classes(head)).toEqual(expect.arrayContaining(['text-xs', 'font-normal', 'text-text-muted']));
    expect(Array.from(head.querySelectorAll('th')).map(th => th.textContent).slice(0, 3)).toEqual(['Rank', 'Trader', 'Profit']);
    expect(classes(head.querySelector('tr'))).toEqual(expect.arrayContaining(['h-8', 'sl-hairline']));
    const rows = Array.from(body.querySelectorAll('tbody tr[data-rank]'));
    expect(rows).toHaveLength(5);
    for (const row of rows) {
      expect(classes(row)).toContain('h-list-row');
      expect(classes(row)).not.toContain('sl-hairline');
      expect(classes(row.querySelector('td'))).toContain('w-10');
    }
  });

  it('podiumRanksCarryLaurelMarksAndPrizeChipsSitUnderTheProfit', () => {
    const body = table();
    const rows = Array.from(body.querySelectorAll('tbody tr[data-rank]'));
    ['text-rank-1', 'text-rank-2', 'text-rank-3'].forEach((tone, index) => {
      const mark = rows[index].querySelector('[data-rank-mark]')!;
      expect(classes(mark)).toContain(tone);
      expect(mark.querySelector('svg[data-laurel]')).not.toBeNull();
    });
    expect(rows[3].querySelector('svg[data-laurel]')).toBeNull();
    expect(classes(rows[3].querySelector('[data-rank-mark]'))).toEqual(expect.arrayContaining(['text-sm', 'text-text-muted']));
    expect(rows[0].querySelector('.size-avatar-lg')).not.toBeNull();
    const chip = rows[0].querySelector('[data-prize-chip]')!;
    expect(chip.textContent).toContain('2,000 USDL');
    expect(classes(chip)).toEqual(expect.arrayContaining(['h-5', 'rounded-direction', 'bg-surface-2', 'text-xs']));
    expect(rows[3].querySelector('[data-prize-chip]')).toBeNull();
  });

  it('paidRanksLineSitsWhereThePrizesEndInEitherSortOrder', () => {
    const desc = table('desc');
    const line = desc.querySelector('tbody tr[data-paid-line]')!;
    expect(line).not.toBeNull();
    expect(line.previousElementSibling!.getAttribute('data-rank')).toBe('2');
    expect(line.nextElementSibling!.getAttribute('data-rank')).toBe('3');
    expect(line.querySelector('.text-xs.text-text-muted')).not.toBeNull();
    expect(desc.querySelector('th[aria-sort]')!.getAttribute('aria-sort')).toBe('descending');
    const asc = table('asc');
    const ascLine = asc.querySelector('tbody tr[data-paid-line]')!;
    expect(ascLine.previousElementSibling!.getAttribute('data-rank')).toBe('3');
    expect(ascLine.nextElementSibling!.getAttribute('data-rank')).toBe('2');
    expect(asc.querySelector('th[aria-sort]')!.getAttribute('aria-sort')).toBe('ascending');
  });

  it('emptyStandingsKeepTheirWordingInsideTheCard', async () => {
    const { TradersBoard } = await import('./traders-board');
    const view = mount(<TradersBoard period="1d" />);
    try {
      const section = view.container.querySelector('section[aria-labelledby="traders-board-title"]')!;
      // The visible heading and its sub-line left; the section keeps its accessible name.
      const title = section.querySelector('#traders-board-title')!;
      expect(title.textContent).toBe('Top traders');
      expect(classes(title)).toContain('sr-only');
      expect(section.textContent).not.toContain('ranked by profit');
      expect(cardOf(section.querySelector('table'))).not.toBeNull();
    } finally {
      unmount(view);
    }
  });
});

describe('side list', () => {
  it('sideListHeadingCarriesOnlyItsWindowMenuAndTheListSitsInOneCard', async () => {
    const { LeaderboardCalloutsRail } = await railModule();
    const view = mount(<LeaderboardCalloutsRail />);
    try {
      const aside = view.container.querySelector('aside[aria-label="Best callouts"]')!;
      const heading = aside.querySelector('h2')!;
      expect(heading.textContent).toBe('Best callouts');
      expect(classes(heading)).toEqual(expect.arrayContaining(['text-base', 'font-semibold']));
      const headingRow = heading.parentElement!;
      const menu = headingRow.querySelector('button[aria-haspopup=menu]')!;
      expect(menu.getAttribute('aria-label')).toBe('Time range: Last day');
      expect(headingRow.querySelector('[role=radiogroup]')).toBeNull();
      expect(aside.textContent).not.toContain('Top calls from the last');
      await waitFor(() => aside.querySelector('[data-state=unavailable], [role=alert], h3') !== null);
      const card = aside.querySelector('[data-card]')!;
      expect(card).not.toBeNull();
      expect(classes(card)).toEqual(expect.arrayContaining(['rounded-md', 'bg-surface-3']));
      expect(card.textContent!.length).toBeGreaterThan(0);
    } finally {
      unmount(view);
    }
  });
});
