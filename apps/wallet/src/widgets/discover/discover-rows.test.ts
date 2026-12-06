import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { RowGroup, GroupRow } from './RowGroup';
import { expect, test } from 'vitest';
import type { EnrichedRankedToken } from '@/lib/api';
import type { DiscoverList, DiscoverToken } from '@/lib/discover/list';
import { tokenIconCandidates } from '@/lib/token-icons/icons';
import { discoverRows, type DiscoverRow } from './discoverRows';

const ranked: EnrichedRankedToken[] = [
  {
    poolAddress: '0x1111111111111111111111111111111111111111',
    tokenAddress: '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    name: 'Amber',
    symbol: 'AMB',
    logoUrl: '/tokens/amber.png',
    price: 2.5,
    priceChange24h: -3.5,
    rank: 4,
    volume24h: 100,
    marketCap: 200,
    holderCount: 20,
    score: 9,
    category: 'trending',
  },
  {
    poolAddress: '0x2222222222222222222222222222222222222222',
    tokenAddress: '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
    name: 'Birch',
    symbol: 'BIR',
    logoUrl: null,
    price: 0,
    priceChange24h: 6.25,
    rank: 2,
    volume24h: 300,
    marketCap: 400,
    holderCount: 30,
    score: 7,
    category: 'trending',
  },
];

const explorerTokens: DiscoverToken[] = [
  {
    address: '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    name: 'Amber',
    symbol: 'AMB',
    decimals: '18',
    price: '1.25',
    marketCap: null,
    holders: '10',
    volume24h: null,
    iconUrl: '/tokens/amber.png',
  },
  {
    address: '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
    name: 'Birch',
    symbol: 'BIR',
    decimals: '6',
    price: null,
    marketCap: null,
    holders: null,
    volume24h: null,
    iconUrl: null,
  },
];

const explorer: DiscoverList = { source: 'explorer', items: explorerTokens };
const explorerRows: DiscoverRow[] = [
  {
    key: '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    source: 'explorer',
    tokenAddress: '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    poolAddress: null,
    name: 'Amber',
    symbol: 'AMB',
    logoUrl: '/wallet/tokens/amber.png',
    price: 1.25,
    priceChange24h: null,
    rank: null,
  },
  {
    key: '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
    source: 'explorer',
    tokenAddress: '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
    poolAddress: null,
    name: 'Birch',
    symbol: 'BIR',
    logoUrl: '/wallet/api/token-icon/0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb/',
    price: null,
    priceChange24h: null,
    rank: null,
  },
];

function readState<T>(data: T | undefined, isFetching = false, isError = false) {
  return { data, isFetching, isError };
}

function discover_rows_come_from_the_ranking_while_it_has_items() {
  const expected = {
    state: 'rows',
    source: 'ranking',
    rows: [
      {
        key: ranked[0].poolAddress,
        source: 'ranking',
        tokenAddress: ranked[0].tokenAddress,
        poolAddress: ranked[0].poolAddress,
        name: 'Amber',
        symbol: 'AMB',
        logoUrl: '/tokens/amber.png',
        price: 2.5,
        priceChange24h: -3.5,
        rank: 4,
      },
      {
        key: ranked[1].poolAddress,
        source: 'ranking',
        tokenAddress: ranked[1].tokenAddress,
        poolAddress: ranked[1].poolAddress,
        name: 'Birch',
        symbol: 'BIR',
        logoUrl: null,
        price: 0,
        priceChange24h: 6.25,
        rank: 2,
      },
    ],
  };
  expect(discoverRows(readState(ranked), readState(explorer))).toEqual(expected);
  expect(discoverRows(readState(ranked, true, true), readState(explorer, true, true))).toEqual(
    expected
  );
}

function discover_rows_come_from_the_explorer_when_the_ranking_is_empty() {
  expect(discoverRows(readState([]), readState(explorer))).toEqual({
    state: 'rows',
    source: 'explorer',
    rows: explorerRows,
  });
}

function discover_rows_come_from_the_explorer_when_the_ranking_read_failed() {
  expect(discoverRows(readState(undefined, false, true), readState(explorer))).toEqual({
    state: 'rows',
    source: 'explorer',
    rows: explorerRows,
  });
  expect(discoverRows(readState(undefined, true, true), readState(explorer, true, true))).toEqual({
    state: 'rows',
    source: 'explorer',
    rows: explorerRows,
  });
}

function discover_state_without_a_row_is_loading_failed_or_empty() {
  const rankingEmpty = readState<EnrichedRankedToken[]>([]);
  const rankingFailed = readState<EnrichedRankedToken[]>(undefined, false, true);
  const listFailed = readState<DiscoverList>(undefined, false, true);
  const listRanking = readState<DiscoverList>({ source: 'ranking', items: [] });
  const listEmpty = readState<DiscoverList>({ source: 'explorer', items: [] });

  expect(discoverRows(rankingEmpty, readState(undefined, true))).toEqual({
    state: 'loading',
    source: null,
    rows: [],
  });
  expect(discoverRows(readState(undefined, true), listEmpty)).toEqual({
    state: 'loading',
    source: null,
    rows: [],
  });
  expect(discoverRows(rankingFailed, readState(undefined, true, true))).toEqual({
    state: 'loading',
    source: null,
    rows: [],
  });
  expect(discoverRows(rankingFailed, listFailed)).toEqual({
    state: 'failed',
    source: null,
    rows: [],
  });
  expect(discoverRows(rankingFailed, listRanking)).toEqual({
    state: 'failed',
    source: null,
    rows: [],
  });
  expect(discoverRows(rankingEmpty, listFailed)).toEqual({
    state: 'empty',
    source: null,
    rows: [],
  });
  expect(discoverRows(rankingEmpty, listEmpty)).toEqual({
    state: 'empty',
    source: null,
    rows: [],
  });
  expect(
    discoverRows(
      rankingEmpty,
      readState({
        source: 'ranking',
        items: [{ poolAddress: ranked[0].poolAddress, rank: 1, score: 5 }],
      })
    )
  ).toEqual({ state: 'empty', source: null, rows: [] });
  expect(
    discoverRows(
      rankingEmpty,
      readState({
        source: 'explorer',
        items: [{ ...explorerTokens[0], address: '0xinvalid' }],
      })
    )
  ).toEqual({ state: 'empty', source: null, rows: [] });
}

function discover_row_of_the_explorer_carries_what_the_explorer_knows() {
  const rates = ['1.25', '0', '', 'word', null, '-2', 'Infinity', 'NaN', '1e309', '   '];
  const tokens: DiscoverToken[] = rates.map((price, index) => ({
    ...explorerTokens[0],
    address:
      index === 0 ? '0xaAaAaAaAaAaAaAaAaAaAaAaAaAaAaAaAaAaAaAaA' : `0x${String(index).repeat(40)}`,
    price,
    iconUrl: index % 2 === 0 ? '/tokens/amber.png' : null,
  }));
  const result = discoverRows(
    readState([]),
    readState({
      source: 'explorer',
      items: [...tokens, { ...explorerTokens[0], address: '0xinvalid' }],
    })
  );

  expect(result.state).toBe('rows');
  expect(result.source).toBe('explorer');
  expect(result.rows).toHaveLength(tokens.length);
  expect(result.rows.map((row) => row.price)).toEqual([
    1.25,
    null,
    null,
    null,
    null,
    null,
    null,
    null,
    null,
    null,
  ]);
  expect(result.rows[0].key).toBe('0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa');
  result.rows.forEach((row, index) => {
    const token = tokens[index];
    expect(row).toEqual({
      key: token.address.toLowerCase(),
      source: 'explorer',
      tokenAddress: token.address.toLowerCase(),
      poolAddress: null,
      name: token.name,
      symbol: token.symbol,
      logoUrl: tokenIconCandidates({ address: token.address, icon_url: token.iconUrl })[0] ?? null,
      price: index === 0 ? 1.25 : null,
      priceChange24h: null,
      rank: null,
    });
  });
}

function discover_view_is_wired_to_both_reads() {
  const widget = readFileSync(join(__dirname, 'DiscoverWidget.tsx'), 'utf8');
  const list = readFileSync(join(__dirname, 'RankedTokenList.tsx'), 'utf8');
  expect(widget).toContain('useDiscoverListQuery');
  expect(widget).toContain('discoverRows');
  expect(widget).toContain('useRankingsQuery');
  expect(widget).toMatch(/import\s+\{\s*useDiscoverListQuery\s*\}\s+from\s+'@\/lib\/discover'/);
  expect(widget).toContain('useRankingsQuery(rankingCategory)');
  expect(widget).toContain('useDiscoverListQuery(rankingCategory)');
  expect(widget).toContain('discoverRows(rankings, list)');
  expect(widget).toContain('rankings.refetch()');
  expect(widget).toContain('list.refetch()');
  expect(widget).toContain('Tokens known to the explorer. Rankings are not available right now.');
  expect(widget).toContain('openExplorerPath(`/token/${address}`)');
  expect(list).toContain('DiscoverRow');
  expect(list).not.toContain('EnrichedRankedToken');
}

test(
  discover_rows_come_from_the_ranking_while_it_has_items.name,
  discover_rows_come_from_the_ranking_while_it_has_items
);
test(
  discover_rows_come_from_the_explorer_when_the_ranking_is_empty.name,
  discover_rows_come_from_the_explorer_when_the_ranking_is_empty
);
test(
  discover_rows_come_from_the_explorer_when_the_ranking_read_failed.name,
  discover_rows_come_from_the_explorer_when_the_ranking_read_failed
);
test(
  discover_state_without_a_row_is_loading_failed_or_empty.name,
  discover_state_without_a_row_is_loading_failed_or_empty
);
test(
  discover_row_of_the_explorer_carries_what_the_explorer_knows.name,
  discover_row_of_the_explorer_carries_what_the_explorer_knows
);
test(discover_view_is_wired_to_both_reads.name, discover_view_is_wired_to_both_reads);

function discover_group_titles_use_the_kit_eyebrow_and_card_inset() {
  const markup = renderToStaticMarkup(
    createElement(RowGroup, {
      title: 'Your names',
      className: 'px-gutter',
      children: createElement(GroupRow, { title: 'alice.pax' }),
    })
  );
  const heading = markup.match(/<h3[^>]*>/)?.[0];
  expect(heading).toBeDefined();
  expect(heading).toContain('data-ui="row-group-title"');
  expect(heading).toContain('px-4');
  expect(heading).not.toContain('px-gutter');
  expect(heading).toContain('text-footnote');
  expect(heading).toContain('uppercase');
  expect(markup).toContain('rounded-card');
  expect(markup).toContain('aria-label="Your names"');
}
test(
  discover_group_titles_use_the_kit_eyebrow_and_card_inset.name,
  discover_group_titles_use_the_kit_eyebrow_and_card_inset
);
