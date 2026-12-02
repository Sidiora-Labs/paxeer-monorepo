import { fetchRankings, type RankedPool, type RankingCategory } from '../api';
import { getTokens } from '../data/api/tokens';
import type { Token } from '../data/types/token';

export const DEFAULT_DISCOVER_CATEGORY = 'trending' satisfies RankingCategory;

export interface DiscoverToken {
  address: string;
  name: string;
  symbol: string;
  decimals: Token['decimals'];
  price: string | null;
  marketCap: string | null;
  holders: string | null;
  volume24h: string | null;
  iconUrl: string | null;
}

export type DiscoverList =
  | { source: 'ranking'; items: RankedPool[] }
  | { source: 'explorer'; items: DiscoverToken[] };

async function readExplorerList(): Promise<DiscoverList> {
  const tokens = await getTokens({ items_count: 50 });
  return {
    source: 'explorer',
    items: tokens.items
      .filter((token) => token.type === 'ERC-20' && token.name?.trim() && token.symbol?.trim())
      .map((token) => ({
        address: token.address_hash,
        name: token.name,
        symbol: token.symbol,
        decimals: token.decimals,
        price: token.exchange_rate,
        marketCap: token.circulating_market_cap,
        holders: token.holders_count,
        volume24h: token.volume_24h,
        iconUrl: token.icon_url,
      })),
  };
}

export async function readDiscoverList(category: RankingCategory): Promise<DiscoverList> {
  let items: RankedPool[];
  try {
    items = (await fetchRankings(category)).items;
  } catch (error) {
    if (category !== DEFAULT_DISCOVER_CATEGORY) throw error;
    return readExplorerList();
  }

  if (items.length > 0 || category !== DEFAULT_DISCOVER_CATEGORY) {
    return { source: 'ranking', items };
  }

  try {
    return await readExplorerList();
  } catch {
    return { source: 'ranking', items };
  }
}
