import { afterEach, expect, test, vi } from 'vitest';
import type { RankedPool, RankingCategory, RankingsResponse } from '../api';
import { PAXEER_CONFIG } from '../constants';
import { BlockscoutApiError } from '../data/client';
import type { Token } from '../data/types/token';
import { WALLET_CHAIN_HEADER } from '../wallet-read-contract';
import { readDiscoverList } from './list';

const token: Token = {
  address_hash: '0x1111111111111111111111111111111111111111',
  name: 'Discover token',
  symbol: 'DISC',
  decimals: '6',
  type: 'ERC-20',
  holders_count: '9007199254740993',
  exchange_rate: '0.12345678901234567890123456789',
  volume_24h: '123456789.123456789',
  total_supply: '1000000000000',
  icon_url: '/tokens/discover.png',
  circulating_market_cap: '999999999999999999.123456789',
};

function rankingResponse(category: RankingCategory, items: RankedPool[] = []): Response {
  const result: RankingsResponse = { category, items, total: items.length, limit: 20, offset: 0 };
  return Response.json(result);
}

function explorerResponse(items: Token[]): Response {
  return Response.json(
    { items, next_page_params: null },
    { headers: { [WALLET_CHAIN_HEADER]: String(PAXEER_CONFIG.chainId) } }
  );
}

function stubReads(
  category: RankingCategory,
  ranking: Response | Error,
  explorer?: Response | Error
) {
  const requests: string[] = [];
  const rankingUrl = `/wallet/api/sdk/ranking/rankings/${category}?limit=20&offset=0`;
  const explorerUrl = `${PAXEER_CONFIG.blockscoutApiBase}/api/v2/tokens?items_count=50&chain_id=${PAXEER_CONFIG.chainId}`;
  vi.stubGlobal(
    'fetch',
    vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
      requests.push(url);
      const response = url === rankingUrl ? ranking : url === explorerUrl ? explorer : undefined;
      if (response === undefined) throw new Error(`Unexpected discover request: ${url}`);
      if (response instanceof Error) throw response;
      return response;
    })
  );
  return { requests, rankingUrl, explorerUrl };
}

afterEach(() => vi.unstubAllGlobals());

async function discover_list_uses_the_ranking_when_it_has_items() {
  const items: RankedPool[] = [
    {
      poolAddress: '0x2222222222222222222222222222222222222222',
      score: 42,
      rank: 1,
      stats: { price: '0.01', volume24h: '100', holderCount: 7 },
    },
  ];
  for (const category of [
    'trending',
    'breakout',
    'new',
    'top_volume',
    'unusual',
    'movers',
  ] as const) {
    const { requests, rankingUrl } = stubReads(category, rankingResponse(category, items));
    await expect(readDiscoverList(category)).resolves.toEqual({ source: 'ranking', items });
    expect(requests).toEqual([rankingUrl]);
  }
}

async function discover_list_takes_the_explorer_tokens_when_the_ranking_is_empty() {
  const unpriced: Token = {
    ...token,
    address_hash: '0x3333333333333333333333333333333333333333',
    decimals: '0',
    exchange_rate: null,
    circulating_market_cap: null,
    holders_count: '0',
    volume_24h: null,
    icon_url: null,
  };
  const { requests, rankingUrl, explorerUrl } = stubReads(
    'trending',
    rankingResponse('trending'),
    explorerResponse([
      token,
      { ...token, type: 'ERC-721' },
      { ...token, type: 'ERC-1155' },
      { ...token, type: 'ERC-404' },
      { ...token, type: null },
      { ...token, name: '' },
      { ...token, name: '   ' },
      { ...token, symbol: '' },
      { ...token, symbol: '   ' },
      unpriced,
    ])
  );
  await expect(readDiscoverList('trending')).resolves.toEqual({
    source: 'explorer',
    items: [
      {
        address: token.address_hash,
        name: token.name,
        symbol: token.symbol,
        decimals: '6',
        price: '0.12345678901234567890123456789',
        marketCap: '999999999999999999.123456789',
        holders: '9007199254740993',
        volume24h: '123456789.123456789',
        iconUrl: '/tokens/discover.png',
      },
      {
        address: unpriced.address_hash,
        name: unpriced.name,
        symbol: unpriced.symbol,
        decimals: '0',
        price: null,
        marketCap: null,
        holders: '0',
        volume24h: null,
        iconUrl: null,
      },
    ],
  });
  expect(requests).toEqual([rankingUrl, explorerUrl]);
}

async function discover_list_takes_the_explorer_tokens_when_the_ranking_read_breaks() {
  for (const failure of [
    new Error('Ranking connection closed'),
    new Response(null, { status: 503 }),
  ]) {
    const { requests, rankingUrl, explorerUrl } = stubReads(
      'trending',
      failure,
      explorerResponse([{ ...token, exchange_rate: '0' }])
    );
    await expect(readDiscoverList('trending')).resolves.toEqual({
      source: 'explorer',
      items: [
        {
          address: token.address_hash,
          name: token.name,
          symbol: token.symbol,
          decimals: token.decimals,
          price: '0',
          marketCap: token.circulating_market_cap,
          holders: token.holders_count,
          volume24h: token.volume_24h,
          iconUrl: token.icon_url,
        },
      ],
    });
    expect(requests).toEqual([rankingUrl, explorerUrl]);
  }
}

async function discover_list_breaks_only_when_both_sources_break() {
  const { requests, rankingUrl, explorerUrl } = stubReads(
    'trending',
    new Response(null, { status: 503 }),
    new Response('Token list unavailable', { status: 429, statusText: 'Too Many Requests' })
  );
  const result = readDiscoverList('trending');
  await expect(result).rejects.toBeInstanceOf(BlockscoutApiError);
  await expect(result).rejects.toMatchObject({ status: 429, body: 'Token list unavailable' });
  expect(requests).toEqual([rankingUrl, explorerUrl]);

  stubReads('trending', rankingResponse('trending'), new Response(null, { status: 502 }));
  await expect(readDiscoverList('trending')).resolves.toEqual({ source: 'ranking', items: [] });

  stubReads('trending', new Error('Ranking connection closed'), explorerResponse([]));
  await expect(readDiscoverList('trending')).resolves.toEqual({ source: 'explorer', items: [] });

  const explorerFailure = new TypeError('Token list connection closed');
  stubReads('trending', new Error('Ranking connection closed'), explorerFailure);
  await expect(readDiscoverList('trending')).rejects.toBe(explorerFailure);
}

test(
  discover_list_uses_the_ranking_when_it_has_items.name,
  discover_list_uses_the_ranking_when_it_has_items
);
test(
  discover_list_takes_the_explorer_tokens_when_the_ranking_is_empty.name,
  discover_list_takes_the_explorer_tokens_when_the_ranking_is_empty
);
test(
  discover_list_takes_the_explorer_tokens_when_the_ranking_read_breaks.name,
  discover_list_takes_the_explorer_tokens_when_the_ranking_read_breaks
);
test(
  discover_list_breaks_only_when_both_sources_break.name,
  discover_list_breaks_only_when_both_sources_break
);

async function discover_nondefault_categories_keep_empty_rankings_and_report_read_errors() {
  for (const category of ['breakout', 'new', 'top_volume', 'unusual', 'movers'] as const) {
    const empty = stubReads(category, rankingResponse(category));
    await expect(readDiscoverList(category)).resolves.toEqual({ source: 'ranking', items: [] });
    expect(empty.requests).toEqual([empty.rankingUrl]);

    const failure = new TypeError('Ranking connection closed');
    const failed = stubReads(category, failure);
    await expect(readDiscoverList(category)).rejects.toBe(failure);
    expect(failed.requests).toEqual([failed.rankingUrl]);

    const unavailable = stubReads(category, new Response(null, { status: 503 }));
    await expect(readDiscoverList(category)).rejects.toThrow('503');
    expect(unavailable.requests).toEqual([unavailable.rankingUrl]);
  }
}

test(
  discover_nondefault_categories_keep_empty_rankings_and_report_read_errors.name,
  discover_nondefault_categories_keep_empty_rankings_and_report_read_errors
);
