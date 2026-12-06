import type { TokenPrice, TokenSeries } from '@/lib/market';
import type { WalletTokenHolding } from '@/lib/data';
import { shortenAddress } from '@/lib/format';

export function tokenViewPrice(
  price: TokenPrice | undefined,
  fallback: {
    native?: boolean;
    nativePrice?: number;
    crossversePrice?: number;
    poolPrice?: string;
    holding?: Partial<Pick<WalletTokenHolding, 'price_usd' | 'value_usd' | 'balance'>> | null;
  } = {}
): number | null {
  const holding = fallback.holding;
  const candidates = fallback.native
    ? [fallback.nativePrice]
    : [
        fallback.crossversePrice,
        Number(fallback.poolPrice) / 1e18,
        holding?.price_usd,
        Number(holding?.balance) > 0 ? Number(holding?.value_usd) / Number(holding?.balance) : null,
      ];
  for (const value of [price?.state === 'live' ? price.price : null, ...candidates]) {
    if (typeof value !== 'string' && typeof value !== 'number') continue;
    const number = Number(value);
    if (Number.isFinite(number) && number > 0) return number;
  }
  return null;
}

export type TokenChartView = {
  state: TokenSeries['state'] | 'loading';
  points: { time: number; price: number }[];
  retry: boolean;
};

export function tokenChartView(series: TokenSeries | undefined, failed = false): TokenChartView {
  if (failed || series?.state === 'failed') return { state: 'failed', points: [], retry: true };
  if (!series) return { state: 'loading', points: [], retry: false };
  return {
    state: series.state,
    points:
      series.state === 'ok'
        ? series.points.map((point) => ({ time: point.timestamp, price: point.close }))
        : [],
    retry: false,
  };
}

export function tokenViewIdentity(
  tokenId: string,
  symbols: readonly (string | null | undefined)[],
  names: readonly (string | null | undefined)[]
): { symbol: string; name: string } {
  const symbol = symbols.find((value) => value?.trim())?.trim() || shortenAddress(tokenId);
  const name = names.find((value) => value?.trim())?.trim() || symbol;
  return { symbol, name };
}
