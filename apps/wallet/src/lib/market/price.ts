import type { PaxPriceResponse } from '../api';
import { getBlockscoutClient } from '../data/client';
import type { ChainStats } from '../data/api/stats';
import type { Token } from '../data/types/token';
import { marketIdentity, positiveDecimal, type MarketReadOptions } from './token';
import { walletApiUrl } from '../constants';

export function tokenMarketPriceUrl(
  market: NonNullable<ReturnType<typeof marketIdentity>['market']>,
  symbol: string
): string {
  return walletApiUrl(`/wallet/api/market/${market}/price?symbol=${encodeURIComponent(symbol)}`);
}

export type TokenPrice =
  | { price: string; source: 'explorer' | 'market'; state: 'live'; read_at: string }
  | { price: null; source: 'none'; state: 'unavailable'; read_at: string };

export async function resolveTokenPrice(
  tokenId: string,
  options: MarketReadOptions = {}
): Promise<TokenPrice> {
  const identity = marketIdentity(tokenId, options);
  const readOptions = { ...options, chainId: identity.chainId };
  try {
    const client = getBlockscoutClient();
    const rate = identity.nativeSymbol
      ? (await client.get<ChainStats>('/v2/stats', undefined, readOptions)).coin_price
      : (
          await client.get<Token>(
            `/v2/tokens/${encodeURIComponent(identity.address)}`,
            undefined,
            readOptions
          )
        ).exchange_rate;
    const price = positiveDecimal(rate);
    if (price !== null)
      return { price, source: 'explorer', state: 'live', read_at: new Date().toISOString() };
  } catch {
    // A missing explorer rate allows a read from the token's registered market.
  }

  if (identity.market && identity.symbol) {
    try {
      const response = await fetch(tokenMarketPriceUrl(identity.market, identity.symbol), {
        headers: { Accept: 'application/json' },
      });
      if (response.ok) {
        const data: PaxPriceResponse = await response.json();
        const price = positiveDecimal(data.price);
        if (price !== null)
          return { price, source: 'market', state: 'live', read_at: new Date().toISOString() };
      }
    } catch {
      // Unavailable sources carry no numeric price.
    }
  }
  return { price: null, source: 'none', state: 'unavailable', read_at: new Date().toISOString() };
}
