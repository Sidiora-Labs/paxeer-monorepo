import { applySurfaceTestStyle } from '@/core/app-foundation/surface-test-style';
import React, { act } from 'react';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import type { Root } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';

// A real DOM window installed on the global scope (same approach as explore-chrome.test.tsx).
interface BrowserDom {
  window: Window & typeof globalThis;
}
type JsdomModule = {
  JSDOM: new (html: string, options: { url: string; pretendToBeVisual: boolean }) => BrowserDom;
};
const { JSDOM } = createRequire(import.meta.url)('jsdom') as JsdomModule;
const dom = new JSDOM('<!DOCTYPE html><html><body></body></html>', {
  url: 'http://localhost:3000/explore',
  pretendToBeVisual: true,
});
const browserGlobals = globalThis as unknown as Record<string, unknown>;
for (const key of Object.getOwnPropertyNames(dom.window)) {
  if (key in globalThis || key.startsWith('_')) continue;
  const value = (dom.window as unknown as Record<string, unknown>)[key];
  browserGlobals[key] =
    typeof value === 'function' && !/^[A-Z]/.test(key) ? value.bind(dom.window) : value;
}
browserGlobals.window = dom.window;
browserGlobals.document = dom.window.document;
browserGlobals.IS_REACT_ACT_ENVIRONMENT = true;
applySurfaceTestStyle();

let viewportWidth = 1440;
(dom.window as unknown as { matchMedia: (query: string) => MediaQueryList }).matchMedia = (query: string) => {
  const min = /min-width:\s*(\d+)px/.exec(query);
  return {
    matches: min ? viewportWidth >= Number(min[1]) : false,
    media: query,
    onchange: null,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => false,
  } as MediaQueryList;
};

const { createRoot } = await import('react-dom/client');
const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query');
const explorePresets = await import('./preset-tabs');
const toolbarModule = await import('./explore-toolbar');
const tableModule = await import('./explore-table');
const rowModule = await import('./explore-row');
const gridModule = await import('./explore-grid');
const settingsModule = await import('./column-settings');
type Row = import('./use-explore-rows').ExploreRow;
type Window = import('@/core/market/pool-stats-display').ChangeWindow;

let root: Root | null = null;
let host: HTMLDivElement | null = null;

async function mount(node: React.ReactNode) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, enabled: false } } });
  await act(async () => {
    root!.render(<QueryClientProvider client={client}>{node}</QueryClientProvider>);
  });
  return host;
}

afterEach(async () => {
  if (root) await act(async () => { root!.unmount(); });
  host?.remove();
  root = null;
  host = null;
  document.body.innerHTML = '';
  viewportWidth = 1440;
});

const ok = (value: number) => ({ value, reason: null });
const none = (reason: string) => ({ value: null, reason });

function coin(index: number, overrides: Partial<Row> = {}): Row {
  const pool = `0x${(index + 1).toString(16).padStart(40, 'a')}`;
  return {
    poolAddress: pool,
    tokenAddress: `0x${(index + 1).toString(16).padStart(40, 'b')}`,
    rank: index + 1,
    name: `Coin number ${index + 1}`,
    symbol: `CN${index + 1}`,
    image: '/coin.png',
    href: `/coin/${pool}`,
    mcapRaw: '12500000000',
    mcap: 12_500,
    mcapReason: null,
    circulatingMcapRaw: null,
    volume24hRaw: '3400000000',
    volume24h: 3_400,
    createdAtMs: Date.now() - 3 * 86_400_000,
    ageMs: 3 * 86_400_000,
    txns: 42,
    traders: 17,
    holders: 90,
    price: '0.0000125',
    priceReason: null,
    change5m: 1.2,
    change1h: -4.5,
    change6h: 8.25,
    change24h: 12.5,
    changes: { '5m': ok(1.2), '1h': ok(-4.5), '6h': ok(8.25), '24h': ok(12.5) },
    top10Share: 20,
    devShare: 2,
    sharesReason: null,
    stage: null,
    creator: null,
    description: null,
    ...overrides,
  };
}

function table(rows: Row[], period: Window = '1h', extra: Record<string, unknown> = {}) {
  const Table = tableModule.ExploreTable as unknown as React.ComponentType<Record<string, unknown>>;
  return (
    <Table
      rows={rows}
      period={period}
      sort={null}
      onSort={() => undefined}
      columns={settingsModule.defaultSettings.columns}
      density="default"
      isStarred={() => false}
      onToggleStar={() => undefined}
      loading={false}
      hasMore={false}
      loadingMore={false}
      moreError={false}
      onLoadMore={() => undefined}
      empty={<p data-testid="empty">No coins in Trending yet</p>}
      disclosure={null}
      caption="Trending coins"
      {...extra}
    />
  );
}

function toolbar(props: Record<string, unknown> = {}) {
  const Toolbar = toolbarModule.ExploreToolbar as unknown as React.ComponentType<Record<string, unknown>>;
  return (
    <Toolbar
      leading={<explorePresets.PresetTabs active="trending" />}
      filterOpen={false}
      filterCount={0}
      filterPanelId="filters"
      onToggleFilter={() => undefined}
      view="table"
      onViewChange={() => undefined}
      settingsOpen={false}
      settingsPanelId="settings"
      onToggleSettings={() => undefined}
      period="1h"
      onPeriodChange={() => undefined}
      {...props}
    />
  );
}

/** Computed text transform and letter spacing of the table's header cells and their sort buttons, in a browser engine with the app's styles. */
async function headerCase(node: HTMLElement) {
  const markup = node.querySelector('table')!.outerHTML;
  const nodeEntry = createRequire(createRequire(import.meta.url).resolve('@tailwindcss/postcss')).resolve('@tailwindcss/node');
  const { compile } = (await import(pathToFileURL(nodeEntry).href)) as {
    compile(css: string, options: { base: string; onDependency(path: string): void }): Promise<{ build(candidates: string[]): string }>;
  };
  const appDirectory = join(process.cwd(), 'src/app');
  const compiler = await compile(readFileSync(join(appDirectory, 'globals.css'), 'utf8'), { base: appDirectory, onDependency() {} });
  const candidates = [...markup.matchAll(/class="([^"]+)"/g)].flatMap(match => match[1].replaceAll('&#x27;', "'").replaceAll('&amp;', '&').split(/\s+/));
  const css = compiler.build(candidates);
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.setContent(`<!doctype html><html><head><style>${css}</style></head><body>${markup}</body></html>`);
    return await page.evaluate(() => {
      const read = (element: Element) => {
        const style = getComputedStyle(element);
        return { transform: style.textTransform, spacing: style.letterSpacing };
      };
      return {
        cells: [...document.querySelectorAll('thead th')].map(read),
        buttons: [...document.querySelectorAll('thead th button[type="button"]:not([aria-label])')].map(read),
      };
    });
  } finally {
    await browser.close();
  }
}

describe('explore tab row', () => {
  it('tabRowIsPlainWordsWithAnUnderlineOnTheRule', async () => {
    const node = await mount(toolbar());
    const nav = node.querySelector('nav[aria-label="Explore presets"]')!;
    const links = [...nav.querySelectorAll('a')];
    expect(links.map(link => link.textContent)).toEqual(explorePresets.presets.map(preset => preset.label));
    // Words only: no icons and no filled pill.
    expect(links.every(link => link.querySelector('svg') === null)).toBe(true);
    expect(links.some(link => link.className.includes('bg-surface-3'))).toBe(false);
    const chosen = links.find(link => link.getAttribute('aria-current') === 'page')!;
    expect(chosen.textContent).toBe('Trending');
    expect(chosen.className).toContain('text-text');
    expect(chosen.className).toContain('after:h-0.5');
    expect(chosen.className).toContain('font-semibold');
    expect(links.filter(link => link !== chosen).every(link => !link.className.includes('after:h-0.5'))).toBe(true);
    // A hairline rule runs the full width under the row; the underline sits on it.
    const rule = node.querySelector('[data-tab-rule]')!;
    expect(rule).not.toBeNull();
    expect(rule.className).toContain('inset-x-0');
    expect(rule.className).toContain('bg-surface-3');
    expect(nav.querySelector('ul')!.className).toContain('gap-6');
  });

  it('phoneShowsTheChosenPresetAsOneMenu', async () => {
    viewportWidth = 390;
    const node = await mount(<explorePresets.PresetTabs active="movers" />);
    const items = [...node.querySelectorAll('nav li')];
    expect(items.every(item => item.className.includes('hidden'))).toBe(true);
    const trigger = node.querySelector<HTMLButtonElement>('nav button[aria-haspopup]')!;
    expect(trigger.querySelector('.md\\:hidden')!.textContent).toBe('Movers');
    await act(async () => { trigger.click(); });
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
    const entries = [...document.querySelectorAll('[role="menu"] [role="menuitemradio"]')];
    expect(entries.map(entry => entry.textContent)).toEqual(explorePresets.presets.map(preset => preset.label));
    expect(entries.find(entry => entry.getAttribute('aria-checked') === 'true')!.textContent).toBe('Movers');
  });
});

describe('explore controls', () => {
  it('controlsArePeriodChipsFilterLayoutAndSettingsInOrder', async () => {
    const picked: string[] = [];
    const node = await mount(toolbar({ onPeriodChange: (period: string) => picked.push(period) }));
    const controls = node.querySelector('[data-explore-controls]')!;
    expect(controls).not.toBeNull();
    const order = [...controls.querySelectorAll('[role="radiogroup"], button[aria-label^="Filter"], button[aria-label="Column settings"]')]
      .filter(element => !element.closest('.md\\:hidden'))
      .map(element => element.getAttribute('aria-label'));
    expect(order).toEqual(['Period', 'Filter', 'Layout', 'Column settings']);
    const periods = [...controls.querySelectorAll('[role="radiogroup"][aria-label="Period"] [role="radio"]')];
    expect(periods.map(chip => chip.textContent)).toEqual(['5m', '1h', '6h', '24h']);
    expect(periods.map(chip => chip.getAttribute('aria-checked'))).toEqual(['false', 'true', 'false', 'false']);
    expect(periods[1].className).toContain('bg-surface-3');
    expect(periods[0].className).toContain('bg-surface-2');
    // 28 px chips and buttons, 8 px radius, 8 px apart.
    expect(periods.every(chip => chip.className.includes('h-control-height-sm') && chip.className.includes('rounded-xs'))).toBe(true);
    expect(controls.className).toContain('md:gap-2');
    for (const label of ['Filter', 'Column settings']) {
      expect(controls.querySelector(`button[aria-label="${label}"]`)!.className).toContain('size-control-height-sm');
    }
    await act(async () => { (periods[2] as HTMLButtonElement).click(); });
    expect(picked).toEqual(['6h']);
    // Grid and table carry their words from md up and keep their names.
    const layout = controls.querySelector('[role="radiogroup"][aria-label="Layout"]')!;
    expect(layout.className).not.toContain('hidden');
    const radios = [...layout.querySelectorAll('[role="radio"]')];
    expect(radios.map(radio => radio.getAttribute('aria-label'))).toEqual(['Grid', 'Table']);
    expect(radios.map(radio => radio.querySelector('.md\\:inline')?.textContent)).toEqual(['Grid', 'Table']);
    expect(radios.every(radio => radio.querySelector('svg') !== null)).toBe(true);
    expect(radios[1].className).toContain('bg-surface-3');
    // The phone row has the period as a menu.
    const phonePeriod = controls.querySelector('.md\\:hidden select')!;
    expect(phonePeriod).not.toBeNull();
    expect([...phonePeriod.querySelectorAll('option')].map(option => option.value).filter(Boolean)).toEqual(['5m', '1h', '6h', '24h']);
  });

  it('exploreToolbarSettingsIconDiffersFromFilter', async () => {
    const { Columns3 } = await import('lucide-react');
    const sample = await mount(<Columns3 aria-hidden="true" />);
    const columnsDrawing = sample.querySelector('svg')!.innerHTML;
    const node = await mount(toolbar());
    const controls = node.querySelector('[data-explore-controls]')!;
    const filter = controls.querySelector('button[aria-label^="Filter"] svg')!;
    const settings = controls.querySelector('button[aria-label="Column settings"]')!;
    const settingsIcon = settings.querySelector('svg')!;
    // A columns drawing, not a second set of sliders beside the filter.
    expect(settingsIcon.innerHTML).toBe(columnsDrawing);
    expect(settingsIcon.innerHTML).not.toBe(filter.innerHTML);
    expect(settingsIcon.getAttribute('aria-hidden')).toBe('true');
    // Label, size and behaviour stay.
    expect(settings.getAttribute('title')).toBe('Column settings');
    expect(settings.getAttribute('aria-controls')).toBe('settings');
    expect(settings.className).toContain('size-control-height-sm');
  });
});

describe('explore table', () => {
  it('tableSitsInOneCardWithSentenceCaseHeaders', async () => {
    const node = await mount(table([coin(0), coin(1)], '1h'));
    const card = node.querySelector('[aria-label="Coin rankings"]')!;
    expect(card.className).toContain('rounded-sm');
    expect(card.className).toContain('border-surface-3');
    expect(card.className).toContain('bg-surface-1');
    expect(card.className).not.toMatch(/shadow/);
    const headers = [...node.querySelectorAll('thead th')];
    const visible = headers.map(th => [...th.querySelectorAll('span')].find(span => !span.className.includes('sr-only') && span.children.length === 0)?.textContent ?? th.textContent);
    expect(visible.slice(0, 9)).toEqual(['Coin', 'Last 24h', 'Market cap', 'Change 1h', 'ATH', 'Age', 'Volume 1h', 'Traders 1h', 'Trades 1h']);
    expect(headers).toHaveLength(10);
    expect(headers.every(th => !/(^|\s)uppercase(\s|$)/.test(th.className) && th.className.includes('text-sm'))).toBe(true);
    // Every header cell and a sortable header's button compute to sentence case: no text transform, no tracking.
    const sortable = headers.filter(th => th.querySelector('button[type="button"]:not([aria-label])'));
    expect(sortable.length).toBeGreaterThan(0);
    const computed = await headerCase(node);
    expect(computed.cells.length).toBe(headers.length);
    expect(computed.cells.every(cell => cell.transform === 'none' && cell.spacing === 'normal')).toBe(true);
    expect(computed.buttons.length).toBe(sortable.length);
    expect(computed.buttons.every(button => button.transform === 'none' && button.spacing === 'normal')).toBe(true);
  }, 60_000);

  it('exploreHeaderNeedsNoCaseWorkaround', async () => {
    const node = await mount(table([coin(0), coin(1)], '1h'));
    const headers = [...node.querySelectorAll('thead th')];
    expect(headers).toHaveLength(10);
    // The shared sort header sets no case: the header carries no utility that undoes one.
    const workaround = headers.flatMap(th => th.className.split(/\s+/)).filter(token => /(^|:)(normal-case|uppercase|tracking-[a-z0-9-]+)$/.test(token));
    expect(workaround).toEqual([]);
    const computed = await headerCase(node);
    expect(computed.cells.map(cell => [cell.transform, cell.spacing])).toEqual(headers.map(() => ['none', 'normal']));
    expect(computed.buttons.length).toBeGreaterThan(0);
    expect(computed.buttons.every(button => button.transform === 'none' && button.spacing === 'normal')).toBe(true);
  }, 60_000);

  it('rowsCarryTheReferenceAnatomy', async () => {
    const node = await mount(table([coin(0, { name: 'A coin with a really long name that truncates' })], '1h'));
    const row = node.querySelector('tbody tr')!;
    expect(row.className).toContain('h-15');
    const cells = [...row.querySelectorAll('td')];
    expect(cells).toHaveLength(10);
    const [coinCell, graph, mcap, change, ath, age, volume, traders, trades, star] = cells;
    // No visible rank; 36 px avatar; name, copy control, ticker alone under it.
    expect(coinCell.querySelector('[data-numeric]')).toBeNull();
    expect(coinCell.querySelector('img')!.closest('.size-control-height-md')).not.toBeNull();
    expect(coinCell.querySelector('[title="A coin with a really long name that truncates"]')!.className).toContain('font-semibold');
    expect(coinCell.querySelector('button[aria-label^="Copy"]')).not.toBeNull();
    expect(coinCell.querySelector('[data-ticker]')!.textContent).toBe('$CN1');
    expect(coinCell.querySelector('time, [data-age]')).toBeNull();
    expect(graph.querySelector('svg, .sl-skeleton')).not.toBeNull();
    expect(mcap.textContent).toBe('$12.5K');
    expect(mcap.querySelector('[data-numeric]')!.className).toContain('font-semibold');
    // The change is coloured text with no chip behind it.
    expect(change.textContent).toContain('4.5%');
    expect(change.querySelector('[class*="bg-"]')).toBeNull();
    expect(ath.textContent).toBe('—');
    expect(age.textContent).not.toBe('');
    // 1h volume, traders and trades are not served: the not-available mark with its reason, never a zero.
    for (const cell of [volume, traders, trades]) {
      const mark = cell.querySelector('[data-unavailable]')!;
      expect(mark).not.toBeNull();
      expect(mark.getAttribute('aria-label')).toMatch(/1h/);
      expect(cell.textContent).not.toMatch(/\b0\b/);
    }
    expect(star.querySelector('button[aria-pressed]')!.className).toContain('size-control-height-sm');
  });

  it('exploreRowNameIsNoSeparateTouchTarget', async () => {
    const node = await mount(table([coin(0), coin(1, { mcap: null })], '24h'));
    const [first, second] = [...node.querySelectorAll('tbody tr')].map(row => row.querySelector('td')!);
    for (const [cell, rank, mcap] of [[first, 1, ', market cap $12.5K'], [second, 2, ', no market cap yet']] as const) {
      // The coin cell is one link: avatar, name and ticker sit inside it.
      const links = [...cell.querySelectorAll('a, button, [role="link"], [role="button"]')].filter(element => !element.matches('button[aria-label^="Copy"]'));
      expect(links).toHaveLength(1);
      const link = links[0] as HTMLAnchorElement;
      expect(link.tagName).toBe('A');
      expect(link.getAttribute('href')).toBe(`/coin/0x${rank.toString(16).padStart(40, 'a')}`);
      expect(link.querySelector('img')).not.toBeNull();
      expect(link.querySelector('[data-ticker]')!.textContent).toBe(`$CN${rank}`);
      // The name is plain text of its own line, not a control of its own.
      const name = cell.querySelector(`[title="Coin number ${rank}"]`)!;
      expect(name).not.toBeNull();
      expect(['A', 'BUTTON']).not.toContain(name.tagName);
      expect(name.getAttribute('role')).toBeNull();
      expect(name.closest('a')).toBe(link);
      expect(name.className).toContain('font-semibold');
      // The link keeps its accessible name with the hidden rank and market cap; the ticker adds nothing to it.
      const walker = document.createTreeWalker(link, 4 /* text nodes */);
      let spoken = '';
      while (walker.nextNode()) {
        if (!walker.currentNode.parentElement!.closest('[aria-hidden="true"]')) spoken += walker.currentNode.textContent;
      }
      expect(spoken).toBe(`Rank ${rank}, Coin number ${rank}${mcap}`);
      expect(link.querySelector('[data-ticker]')!.closest('[aria-hidden="true"]')).not.toBeNull();
      expect(link.querySelector('.sr-only')!.textContent).toBe(`Rank ${rank}, `);
      // The copy control is a sibling of the link, never nested in it.
      expect(link.querySelector('button')).toBeNull();
      // The link covers the row (or the sticky cell on a phone) and keeps the base focus ring.
      expect(link.closest('tr')!.className).toContain('md:[transform:translate(0)]');
      expect(link.className).toContain("after:absolute after:inset-0");
      expect(link.className).not.toMatch(/outline-none/);
    }
  });

  it('periodColumnsFollowTheChosenPeriod', async () => {
    const node = await mount(table([coin(0)], '24h'));
    const headers = [...node.querySelectorAll('thead th')].map(th => th.textContent ?? '');
    expect(headers.some(text => text.startsWith('Change 24h'))).toBe(true);
    expect(headers.some(text => text.startsWith('Volume 24h'))).toBe(true);
    expect(headers.some(text => /Change (1h|6h|5m)/.test(text))).toBe(false);
    const cells = [...node.querySelectorAll('tbody tr td')];
    expect(cells[3].textContent).toContain('12.5%');
    expect(cells[6].textContent).toBe('$3.4K');
    expect(cells[7].textContent).toBe('17');
    expect(cells[8].textContent).toBe('42');
  });

  it('noticeAndEmptyStateSitInsideTheCard', async () => {
    const node = await mount(table([], '24h', { notice: <p data-testid="note">Nothing is trending yet. Showing the newest coins.</p> }));
    const card = node.querySelector('[aria-label="Coin rankings"]')!;
    expect(card.querySelector('[data-testid="empty"]')).not.toBeNull();
    const withRows = await mount(table([coin(0)], '24h', { notice: <p data-testid="note2">Nothing is trending yet. Showing the newest coins.</p> }));
    const note = withRows.querySelector('[data-testid="note2"]')!;
    expect(note.closest('[aria-label="Coin rankings"]')).not.toBeNull();
    expect(note.closest('table')).toBeNull();
  });

  it('hides a falling series when the day is up and no prior close is available', async () => {
    const node = await mount(<rowModule.GraphCell closes={[160, 135, 125]} change={ok(25)} />);
    expect(node.querySelector('svg')).toBeNull();
    const anchored = await mount(<rowModule.GraphCell startPrice={100} closes={[160, 135, 125]} change={ok(25)} />);
    const line = anchored.querySelector('path.stroke-candle-up');
    expect(line?.getAttribute('d')).toMatch(/^M0.00,38.50 .*L110.00,23.08$/);
  });

  it('graphCellIsSoftFilledOrOneFlatLine', async () => {
    const GraphCell = (rowModule as unknown as { GraphCell: React.ComponentType<Record<string, unknown>> }).GraphCell;
    expect(GraphCell).toBeTypeOf('function');
    const node = await mount(<GraphCell closes={[1.5, 1.2, 1.1, 1.4]} change={ok(-3)} />);
    const svg = node.querySelector('svg')!;
    expect(svg.getAttribute('style')).toContain('width: 110px');
    expect(svg.getAttribute('style')).toContain('height: 40px');
    const paths = [...svg.querySelectorAll('path')];
    expect(paths).toHaveLength(2);
    expect(paths[1].getAttribute('class')).toContain('stroke-candle-down');
    expect(paths[0].getAttribute('style')).toContain('danger');
    const flat = await mount(<GraphCell closes={[]} change={none('No stats for this coin yet')} />);
    const line = flat.querySelector('svg line')!;
    expect(line).not.toBeNull();
    expect(line.getAttribute('stroke-dasharray')).toBeNull();
    expect(line.getAttribute('class')).toContain('stroke-text-faint');
  });

  it('athCellShowsDashWithoutAnEmptyBar', async () => {
    const AthCell = (rowModule as unknown as { AthCell: React.ComponentType<Record<string, unknown>> }).AthCell;
    expect(AthCell).toBeTypeOf('function');
    const untracked = await mount(<AthCell share={null} value={null} />);
    expect(untracked.querySelector('progress')).toBeNull();
    expect(untracked.textContent).toBe('—');
    expect(untracked.querySelector('[data-unavailable]')?.getAttribute('aria-label')).toContain('ATH');
    const tracked = await mount(<AthCell share={64} value={20_000} />);
    expect(tracked.querySelector('progress')).not.toBeNull();
    expect(tracked.textContent).toContain('$20K');
  });
});

describe('explore grid', () => {
  it('gridCardsSitOnTheCardSurfaceWithTheRowPieces', async () => {
    const Grid = gridModule.ExploreGrid as unknown as React.ComponentType<Record<string, unknown>>;
    const node = await mount(
      <Grid rows={[coin(0), coin(1)]} period="1h" isStarred={() => false} onToggleStar={() => undefined} loading={false}
        hasMore={false} loadingMore={false} moreError={false} onLoadMore={() => undefined} empty={null} disclosure={null} label="Trending coins" />,
    );
    const card = node.querySelector('li article')!;
    expect(card.className).toContain('rounded-sm');
    expect(card.className).toContain('border-surface-3');
    expect(card.className).toContain('bg-surface-1');
    expect(card.querySelector('img')).not.toBeNull();
    expect(card.textContent).toContain('Coin number 1');
    expect(card.textContent).toContain('$CN1');
    expect(card.textContent).toContain('$12.5K');
    // The change is the chosen period's.
    expect(card.textContent).toMatch(/-4\.50?%/);
    expect(card.textContent).not.toMatch(/12\.50?%/);
  });
});
