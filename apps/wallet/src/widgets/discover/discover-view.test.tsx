import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import type { DiscoverRow } from './discoverRows';
import { matchTokens, nameLabel } from './DiscoverSearch';
import { DISCOVER_APPS, FEATURED_APPS, DISCOVER_MESSAGES, matchApps } from './discoverApps';
import {
  categoryLabel,
  changeText,
  sortRows,
  viewRows,
  type DiscoverViewRow,
} from './discoverTokens';

function row(index: number, patch: Partial<DiscoverViewRow> = {}): DiscoverViewRow {
  const hex = String(index).padStart(2, '0');
  return {
    key: `k${index}`,
    source: 'ranking',
    tokenAddress: `0x${hex.repeat(20)}`,
    poolAddress: `0x${'f'.repeat(38)}${hex}`,
    name: `Token ${index}`,
    symbol: `T${index}`,
    logoUrl: null,
    price: index,
    priceChange24h: index - 2,
    rank: index,
    position: index,
    marketCap: index * 10,
    volume24h: 100 - index,
    ...patch,
  } as DiscoverViewRow;
}

test('rank sort keeps list order and flips', () => {
  const rows = [row(2), row(1), row(3)];
  expect(sortRows(rows, 'rank', 'desc').map((r) => r.position)).toEqual([1, 2, 3]);
  expect(sortRows(rows, 'rank', 'asc').map((r) => r.position)).toEqual([3, 2, 1]);
});

test('figure sorts run high to low by default and keep rows without the figure last', () => {
  const rows = [row(1), row(2, { price: null }), row(3)];
  expect(sortRows(rows, 'price', 'desc').map((r) => r.key)).toEqual(['k3', 'k1', 'k2']);
  expect(sortRows(rows, 'price', 'asc').map((r) => r.key)).toEqual(['k1', 'k3', 'k2']);
  expect(sortRows(rows, 'volume', 'desc').map((r) => r.key)).toEqual(['k1', 'k2', 'k3']);
});

test('change text carries a sign and a true minus', () => {
  expect(changeText(1.234)).toEqual({ text: '+1.23%', sign: 'up' });
  expect(changeText(-0.5)).toEqual({ text: '−0.50%', sign: 'down' });
  expect(changeText(0)).toEqual({ text: '+0.00%', sign: 'zero' });
  expect(changeText(null)).toBeNull();
});

test('view rows take their position from the rank or the list order and their figures from the pool', () => {
  const base = row(1);
  const { position: _p, marketCap: _m, volume24h: _v, ...plain } = base;
  const rows = viewRows(
    [{ ...(plain as DiscoverRow), rank: null }],
    [{ poolAddress: base.poolAddress, marketCap: 42, volume24h: 7 } as never]
  );
  expect(rows[0]).toMatchObject({ position: 1, marketCap: 42, volume24h: 7 });
  expect(categoryLabel('top_volume')).toBe('Volume');
});

test('search matches names, symbols and address prefixes once each', () => {
  const rows = [row(1), row(11), row(1)];
  expect(matchTokens(rows, 'token 1').map((r) => r.key)).toEqual(['k1', 'k11']);
  expect(matchTokens(rows, 't11').map((r) => r.key)).toEqual(['k11']);
  expect(matchTokens(rows, '0x0101').map((r) => r.key)).toEqual(['k1']);
  expect(matchTokens(rows, '0x01')).toEqual([]);
  expect(matchTokens(rows, '  ')).toEqual([]);
});

test('a query names a .pax label only when it is valid', () => {
  expect(nameLabel('Alice.pax')).toBe('alice');
  expect(nameLabel('ab')).toBeNull();
  expect(nameLabel('no spaces')).toBeNull();
});

test('the discover views register the tab root and the rankings page', () => {
  const route = readFileSync(join(__dirname, 'shell-route.tsx'), 'utf8');
  expect(route).toMatch(/screen: 'discover',\s*kind: 'tab'/);
  expect(route).toContain("screen: 'discover-tokens'");
  const page = readFileSync(join(__dirname, 'DiscoverTokensPage.tsx'), 'utf8');
  expect(page).toContain('overlayId="discover-tokens-category"');
  expect(page).toContain('overlayId="discover-tokens-sort"');
  const root = readFileSync(join(__dirname, 'DiscoverWidget.tsx'), 'utf8');
  expect(root).toContain("const SEARCH_OVERLAY = 'discover-search'");
  expect(root).toContain('overlayId="discover-category"');
  expect(root).toContain('data-discover-see-all');
  expect(root).not.toContain('ConfirmDrawer');
});

function wallet_apps_use_internal_navigation_glyphs() {
  const surfaces = DISCOVER_APPS.filter((app) => app.target.kind === 'surface');
  expect(surfaces).toHaveLength(6);
  expect(surfaces.every((app) => !app.leaves)).toBe(true);
  expect(
    DISCOVER_APPS.filter(
      (app) => app.target.kind === 'external' || app.target.kind === 'explorer'
    ).every((app) => app.leaves)
  ).toBe(true);
  expect(
    FEATURED_APPS.filter((app) => app.target.kind === 'surface').every((app) => !app.leaves)
  ).toBe(true);
}
test(wallet_apps_use_internal_navigation_glyphs.name, wallet_apps_use_internal_navigation_glyphs);

function discover_apps_have_distinct_titles_and_one_internal_launchpad() {
  expect(new Set(DISCOVER_APPS.map((app) => app.id)).size).toBe(DISCOVER_APPS.length);
  expect(new Set(DISCOVER_APPS.map((app) => app.title)).size).toBe(DISCOVER_APPS.length);
  const launchpads = DISCOVER_APPS.filter((app) => app.title === 'Launchpad');
  expect(launchpads).toHaveLength(1);
  expect(launchpads[0].target).toEqual({ kind: 'surface', href: '/surfaces/launchpad' });
  expect(matchApps('la').filter((app) => app.title === 'Launchpad')).toEqual(launchpads);
  expect(FEATURED_APPS[0].target).toEqual(launchpads[0].target);
  expect(DISCOVER_APPS.find((app) => app.surface === 'web-data')?.sub).toBe(
    'Search the web and pay per request'
  );
  for (const messages of Object.values(DISCOVER_MESSAGES)) {
    expect(Object.keys(messages)).toEqual(Object.keys(DISCOVER_MESSAGES.en));
    for (const message of Object.values(messages)) expect(message.trim().length).toBeGreaterThan(0);
  }
}
test(
  discover_apps_have_distinct_titles_and_one_internal_launchpad.name,
  discover_apps_have_distinct_titles_and_one_internal_launchpad
);
