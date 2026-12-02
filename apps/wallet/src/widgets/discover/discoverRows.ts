import type { EnrichedRankedToken, RankingCategory } from '@/lib/api';
import { DEFAULT_DISCOVER_CATEGORY, type DiscoverList } from '@/lib/discover/list';
import { tokenIconCandidates } from '@/lib/token-icons/icons';

export type DiscoverRow = {
  key: string;
  source: 'ranking' | 'explorer';
  tokenAddress: string;
  poolAddress: string | null;
  name: string;
  symbol: string;
  logoUrl: string | null;
  price: number | null;
  priceChange24h: number | null;
  rank: number | null;
};

type DiscoverRead<T> = {
  category?: RankingCategory;
  data?: T;
  isFetching: boolean;
  isError: boolean;
};

type DiscoverRowsResult = {
  state: 'rows' | 'loading' | 'failed' | 'empty';
  source: DiscoverRow['source'] | null;
  rows: DiscoverRow[];
};

export function discoverRows(
  ranking: DiscoverRead<EnrichedRankedToken[]>,
  list: DiscoverRead<DiscoverList>
): DiscoverRowsResult {
  if (ranking.data?.length) {
    return {
      state: 'rows',
      source: 'ranking',
      rows: ranking.data.map((token) => ({
        key: token.poolAddress,
        source: 'ranking',
        tokenAddress: token.tokenAddress,
        poolAddress: token.poolAddress,
        name: token.name,
        symbol: token.symbol,
        logoUrl: token.logoUrl,
        price: token.price,
        priceChange24h: token.priceChange24h,
        rank: token.rank,
      })),
    };
  }

  if (
    list.data?.source === 'explorer' &&
    (list.category ?? DEFAULT_DISCOVER_CATEGORY) === DEFAULT_DISCOVER_CATEGORY
  ) {
    const rows: DiscoverRow[] = list.data.items
      .filter((token) => /^0x[0-9a-fA-F]{40}$/.test(token.address))
      .map((token) => {
        const address = token.address.toLowerCase();
        const rate = token.price?.trim() ? Number(token.price) : NaN;
        return {
          key: address,
          source: 'explorer',
          tokenAddress: address,
          poolAddress: null,
          name: token.name,
          symbol: token.symbol,
          logoUrl: tokenIconCandidates({ address, icon_url: token.iconUrl })[0] ?? null,
          price: Number.isFinite(rate) && rate > 0 ? rate : null,
          priceChange24h: null,
          rank: null,
        };
      });
    if (rows.length) return { state: 'rows', source: 'explorer', rows };
  }

  return {
    state: ranking.isFetching || list.isFetching ? 'loading' : ranking.isError ? 'failed' : 'empty',
    source: null,
    rows: [],
  };
}

export function compareDiscoverRowNames(a: DiscoverRow, b: DiscoverRow): number {
  return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
}
