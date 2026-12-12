// @vitest-environment jsdom
import React from 'react';
import { expect, test } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { HolderRewardPool, HolderRewardsStatsResponse } from './holder-rewards-contract';
import { buildRows, defaultFilters, defaultOrder } from './holder-rewards-presentation';
import HolderRewardTokenCard from './holder-reward-token-card';
import HolderRewardsControls from './holder-rewards-controls';
import HolderRewardsHeader from './holder-rewards-header';
import HolderRewardsTable from './holder-rewards-table';
import { HolderRewardsScope } from './holder-rewards-view';
import StatsRow from './stats-row';
import TopPayingRail from './top-paying-rail';

const noop = () => {};

function mount(node: React.ReactElement): HTMLDivElement {
  const container = document.createElement('div');
  container.innerHTML = renderToStaticMarkup(node);
  return container;
}

function classes(element: Element | null | undefined): string[] {
  return (element?.getAttribute('class') ?? '').split(/\s+/).filter(Boolean);
}

const card = ['rounded-sm', 'border', 'border-surface-3', 'bg-surface-1'];

const poolA = '0x' + 'a1'.repeat(20);
const poolB = '0x' + 'b2'.repeat(20);
const tokenA = '0x' + 'c3'.repeat(20);
const tokenB = '0x' + 'd4'.repeat(20);
const items: HolderRewardPool[] = [
  { poolAddress: poolA, tokenAddress: tokenA, distributedRaw: '504967000000', holdersPaid: 14648, strategyActive: true, createdAt: '2026-09-14T10:00:00.000Z' },
  { poolAddress: poolB, tokenAddress: tokenB, distributedRaw: '498048000000', holdersPaid: 26093, strategyActive: true, createdAt: '2026-09-01T10:00:00.000Z' },
];
const rows = buildRows(items, new Map(), {
  [tokenA]: { token_address: tokenA, name: 'Pill', symbol: 'PILL' },
  [tokenB]: { token_address: tokenB, name: 'Tulip', symbol: 'TULIP' },
});

const readyStats: HolderRewardsStatsResponse = {
  requestId: '0f0e2a8e-5b3c-4d8a-9a1e-2c6d7b8f9a01',
  generatedAt: '2026-10-12T15:00:01.000Z',
  nextCursor: null,
  quality: 'complete',
  revision: '7',
  watermark: null,
  data: { cumulativeDistributedRaw: '18627546000000', walletsRewarded: 445691, generatedAt: '2026-10-12T15:00:01.000Z', watermark: null },
};

function p18HeaderCarriesASemiboldHeadingAMutedLineAndA36pxAction() {
  const view = mount(<HolderRewardsHeader><p>figures</p></HolderRewardsHeader>);
  const heading = view.querySelector('h1');
  expect(classes(heading)).toEqual(expect.arrayContaining(['text-xl', 'font-semibold', 'text-text']));
  expect(classes(heading)).not.toContain('font-bold');
  const line = heading?.parentElement?.querySelector('p');
  expect(classes(line)).toEqual(expect.arrayContaining(['text-base', 'text-text-muted']));
  expect(classes(line).some(name => name.startsWith('sm:text-'))).toBe(false);
  // The action sits level with the heading from sm up, full width below.
  const row = heading?.parentElement?.parentElement;
  expect(classes(row)).toEqual(expect.arrayContaining(['sm:flex-row', 'sm:items-start', 'sm:justify-between']));
  const action = view.querySelector('a[href="/create?strategy=airdrop"]');
  expect(action?.textContent).toBe('Launch a holder rewards coin');
  expect(classes(action)).toEqual(expect.arrayContaining(['bg-accent', 'text-on-accent', 'min-h-control-height-md', 'rounded-xs', 'w-full', 'sm:w-auto']));
  expect(classes(action)).not.toContain('rounded-pill');
  expect(classes(action)).not.toContain('min-h-control-height-lg');
  // 24 px between the heading block and the figures.
  expect(classes(view.querySelector('header'))).toContain('gap-6');
}

function p18FiguresSitInThreeColumnsWithoutCardsAndOneFinePrintLine() {
  const view = mount(<StatsRow stats={{ state: 'ready', data: readyStats }} />);
  const list = view.querySelector('dl');
  expect(classes(list)).toEqual(expect.arrayContaining(['grid-cols-2', 'sm:grid-cols-3']));
  const tiles = [...(list?.children ?? [])];
  expect(tiles).toHaveLength(3);
  for (const tile of tiles) {
    expect(classes(tile).some(name => name.startsWith('bg-') || name.startsWith('rounded') || name.startsWith('border'))).toBe(false);
    expect(classes(tile.querySelector('dt'))).toEqual(expect.arrayContaining(['text-sm', 'text-text-muted']));
    expect(classes(tile.querySelector('dt'))).not.toContain('uppercase');
    expect(classes(tile.querySelector('dd'))).toEqual(expect.arrayContaining(['text-xl', 'sm:text-2xl', 'font-semibold', 'tabular-nums']));
  }
  const figures = tiles.map(tile => tile.querySelector('dd > span'));
  expect(classes(figures[0])).toContain('text-success');
  expect(classes(figures[1])).toContain('text-text');
  expect(classes(figures[2])).toContain('text-text');
  const unit = tiles[0].querySelector('dd > span + span');
  expect(unit?.textContent).toBe('USDL');
  expect(classes(unit)).toEqual(expect.arrayContaining(['text-base', 'text-text-muted']));
  // The "valued in" and "updated" lines are one fine-print line under the row.
  expect(view.querySelectorAll('dd.text-xs')).toHaveLength(0);
  const fine = [...view.querySelectorAll('p')].filter(node => /Updated/.test(node.textContent ?? ''));
  expect(fine).toHaveLength(1);
  expect(fine[0].textContent).toContain('Valued in dollars');
  expect(classes(fine[0])).toEqual(expect.arrayContaining(['text-xs', 'text-text-faint']));
}

function p18TopPayingCardHasAHeadRowAndRuleFreeRows() {
  const view = mount(<TopPayingRail rows={rows} />);
  const section = view.querySelector('section');
  expect(classes(section)).toEqual(expect.arrayContaining([...card, 'overflow-hidden']));
  const head = view.querySelector('h2')?.parentElement;
  expect(classes(head)).toEqual(expect.arrayContaining(['sl-hairline', 'min-h-control-height-lg', 'justify-between']));
  expect(classes(view.querySelector('h2'))).toEqual(expect.arrayContaining(['text-base', 'font-semibold']));
  expect(classes(head?.querySelector('p'))).toEqual(expect.arrayContaining(['text-sm', 'text-text-muted']));
  const entries = [...view.querySelectorAll('ol > li')];
  expect(entries).toHaveLength(2);
  for (const entry of entries) {
    expect(classes(entry)).toContain('min-h-list-row');
    expect(classes(entry)).not.toContain('sl-hairline');
    expect(entry.querySelector('[class*="sl-hairline"], [class*="border"]')).toBeNull();
    expect(entry.querySelector('.size-avatar-lg')).not.toBeNull();
    expect(entry.querySelector('[aria-label="Copy address"], button')).not.toBeNull();
    expect(entry.querySelector('time')).not.toBeNull();
    expect(entry.textContent).toContain('USDL');
  }
  expect(classes(entries[0].querySelector('[data-rank-crown]'))).toContain('text-rank-1');
  expect(classes(entries[1].querySelector('[data-rank-crown]'))).toContain('text-rank-2');
  const rank = entries[0].querySelector('[data-rank]');
  expect(classes(rank)).toEqual(expect.arrayContaining(['text-sm', 'text-text-muted']));
  const name = entries[0].querySelector('a[href^="/coin/"]');
  expect(classes(name)).toEqual(expect.arrayContaining(['text-base', 'font-semibold']));
  expect(entries[0].textContent).toContain('PILL');
  const rewards = entries[0].querySelector('[data-figure="rewards"]');
  expect(classes(rewards)).toEqual(expect.arrayContaining(['text-md', 'font-semibold', 'text-success']));
  const mcap = entries[0].querySelector('[data-figure="mcap"]');
  expect(classes(mcap)).toEqual(expect.arrayContaining(['text-sm', 'font-semibold']));
  expect(entries[0].textContent).toContain('Holder rewards');
  expect(entries[0].textContent).toContain('Market cap');
  // While nothing has paid the card is left out.
  expect(renderToStaticMarkup(<TopPayingRail rows={[]} />)).toBe('');
}

function p18ControlsAreBordered32pxMenusAndSquares() {
  const view = mount(
    <HolderRewardsControls order={defaultOrder} onSortChange={noop} view="table" onViewChange={noop} filters={defaultFilters} onFiltersChange={noop} onExport={noop} />
  );
  const toolbar = view.querySelector('[role="toolbar"]');
  expect(toolbar?.getAttribute('aria-label')).toBe('List controls');
  const sort = view.querySelector('select');
  expect(sort?.labels?.[0]?.textContent).toBe('Sort by:');
  const sortMenu = sort?.closest('.sl-field')?.parentElement;
  expect(classes(sortMenu)).toEqual(expect.arrayContaining(['[&>.sl-field]:rounded-xs', '[&>.sl-field]:min-h-8', '[&>.sl-field]:bg-transparent']));
  const pair = view.querySelector('button[aria-label="Paired with USDL"]');
  expect(pair?.getAttribute('aria-haspopup')).toBe('menu');
  expect(pair?.textContent).toContain('Paired with');
  expect(pair?.textContent).toContain('USDL');
  const filters = view.querySelector('button[aria-label="Filters"]');
  for (const menu of [pair, filters]) {
    expect(classes(menu)).toEqual(expect.arrayContaining(['h-8', 'rounded-xs', 'border', 'border-surface-3']));
    expect(menu?.querySelector('svg.lucide-chevron-down')).not.toBeNull();
  }
  const segments = [...view.querySelectorAll('[role="radiogroup"] button[role="radio"]')];
  expect(segments.map(segment => segment.getAttribute('aria-label'))).toEqual(['Table view', 'Grid view']);
  // The primitive's segments take 32 px squares with 8 px corners from the group.
  expect(classes(view.querySelector('[role="radiogroup"]'))).toEqual(expect.arrayContaining(['rounded-xs', '[&>button]:size-8', '[&>button]:rounded-xs']));
  expect(classes(segments[0])).toContain('bg-surface-3');
  const exportButton = view.querySelector('button[aria-label="Download as CSV"]');
  expect(classes(exportButton)).toEqual(expect.arrayContaining(['h-8', 'w-8', 'rounded-xs', 'border', 'border-surface-3']));
}

function p18ScopeLineShowsOnlyWhileMoreCoinsExist() {
  expect(renderToStaticMarkup(<HolderRewardsScope shown={0} loaded={0} hasMore={false} />)).toBe('');
  expect(renderToStaticMarkup(<HolderRewardsScope shown={12} loaded={12} hasMore={false} />)).toBe('');
  const view = mount(<HolderRewardsScope shown={12} loaded={12} hasMore />);
  const line = view.querySelector('#holder-rewards-scope');
  expect(line?.textContent).toContain('Showing 12 of 12 loaded coins.');
  expect(classes(line)).toEqual(expect.arrayContaining(['text-xs', 'text-text-faint']));
}

function p18TableSitsInACardWithA32pxHeadAnd56pxRuledRows() {
  const view = mount(<HolderRewardsTable rows={rows} order={defaultOrder} onOrderChange={noop} hasMore={false} onLoadMore={noop} />);
  const table = view.querySelector('table');
  const cardElement = table?.closest('[data-holder-rewards-table-card]');
  expect(classes(cardElement)).toEqual(expect.arrayContaining([...card, 'overflow-hidden']));
  const heads = [...view.querySelectorAll('thead th')];
  expect(heads).toHaveLength(5);
  for (const head of heads) {
    expect(classes(head)).toEqual(expect.arrayContaining(['h-8', 'text-sm']));
    expect(classes(head)).not.toContain('uppercase');
    expect(classes(head)).not.toContain('hidden');
  }
  expect(classes(view.querySelector('thead tr'))).toContain('sl-hairline');
  expect(classes(view.querySelector('th[aria-sort="descending"]'))).toContain('text-text');
  const body = [...view.querySelectorAll('tbody tr')];
  expect(body).toHaveLength(2);
  for (const row of body) {
    expect(classes(row)).toEqual(expect.arrayContaining(['h-table-row-comfortable', 'sl-hairline']));
    // Every column stays on a phone: the coin column is fixed and the rest scrolls sideways.
    expect(row.querySelector('td.hidden')).toBeNull();
    const cells = [...row.querySelectorAll('td')];
    expect(classes(cells[0])).toEqual(expect.arrayContaining(['max-md:sticky', 'max-md:left-0']));
    expect(classes(cells[1])).toEqual(expect.arrayContaining(['max-md:sticky']));
  }
  expect(classes(table)).toEqual(expect.arrayContaining(['min-w-170']));
  const first = body[0];
  expect(classes(first.querySelector('[data-rank-crown]'))).toContain('text-rank-1');
  expect(first.querySelector('.size-avatar-lg')).not.toBeNull();
  const rewards = first.querySelector('[data-figure="rewards"]');
  expect(rewards?.textContent).toBe('$504,967');
  expect(classes(rewards)).toEqual(expect.arrayContaining(['text-md', 'font-semibold', 'text-success']));
  const paid = first.querySelector('[data-figure="rewards-amount"]');
  expect(paid?.textContent).toBe('504,967 USDL');
  expect(classes(paid)).toEqual(expect.arrayContaining(['text-sm', 'text-text-muted']));
  const holders = first.querySelector('[data-figure="holders"]');
  expect(holders?.textContent).toBe('14,648');
  expect(classes(holders)).toEqual(expect.arrayContaining(['text-md', 'font-semibold']));
}

function p18EmptyStateShowsOnceInsideTheTableCard() {
  const view = mount(<HolderRewardsTable rows={[]} order={defaultOrder} onOrderChange={noop} hasMore={false} onLoadMore={noop} />);
  const cardElement = view.querySelector('[data-holder-rewards-table-card]');
  expect(classes(cardElement)).toEqual(expect.arrayContaining(card));
  expect(cardElement?.textContent?.match(/No holder rewards paid yet/g)).toHaveLength(1);
  expect(cardElement?.querySelector('a[href="/create?strategy=airdrop"]')?.textContent).toBe('Launch one');
  // The empty panel takes no surface of its own inside the card.
  expect(cardElement?.querySelector('tbody [class*="bg-surface-1"]')).toBeNull();
}

function p18GridCardsTakeTheCardSurfaceAndHairline() {
  const view = mount(
    <HolderRewardTokenCard rank={1} name="Pill" symbol="PILL" image={null} tokenAddress={tokenA} href={`/coin/${poolA}`} createdAt="2026-09-14T10:00:00.000Z" distributedRaw="504967000000" mcapRaw="61000000000" holdersPaid={875} />
  );
  const article = view.querySelector('article');
  expect(classes(article)).toEqual(expect.arrayContaining(card));
  expect(classes(article)).not.toContain('rounded-md');
  expect(classes(view.querySelector('[data-rank-crown]'))).toContain('text-rank-1');
  expect(view.querySelector('.size-avatar-lg')).not.toBeNull();
  expect(classes(view.querySelector('[data-figure="rewards"]'))).toEqual(expect.arrayContaining(['text-md', 'font-semibold', 'text-success']));
  expect(view.querySelector('[data-figure="mcap"]')?.textContent).toBe('$61K');
  expect(view.querySelector('[data-figure="holders"]')?.textContent).toBe('875');
}

test(p18HeaderCarriesASemiboldHeadingAMutedLineAndA36pxAction.name, p18HeaderCarriesASemiboldHeadingAMutedLineAndA36pxAction);
test(p18FiguresSitInThreeColumnsWithoutCardsAndOneFinePrintLine.name, p18FiguresSitInThreeColumnsWithoutCardsAndOneFinePrintLine);
test(p18TopPayingCardHasAHeadRowAndRuleFreeRows.name, p18TopPayingCardHasAHeadRowAndRuleFreeRows);
test(p18ControlsAreBordered32pxMenusAndSquares.name, p18ControlsAreBordered32pxMenusAndSquares);
test(p18ScopeLineShowsOnlyWhileMoreCoinsExist.name, p18ScopeLineShowsOnlyWhileMoreCoinsExist);
test(p18TableSitsInACardWithA32pxHeadAnd56pxRuledRows.name, p18TableSitsInACardWithA32pxHeadAnd56pxRuledRows);
test(p18EmptyStateShowsOnceInsideTheTableCard.name, p18EmptyStateShowsOnceInsideTheTableCard);
test(p18GridCardsTakeTheCardSurfaceAndHairline.name, p18GridCardsTakeTheCardSurfaceAndHairline);
