import { formatSpotPrice, statsMarketCap, statsSpotPrice } from '@/core/market/pool-stats-display';
import { scaleRawInteger, USDL_DECIMALS } from '@/core/market/market-units';
import type { PoolStats } from '@/core/market/use-stats-batch';
import { formatCompactUsd } from '@/utils/format';
import type { ChartMode } from './udf-datafeed';

/** Keep the exact label alongside the numeric coordinate required by TradingView. */
export function chartQuote(stats: PoolStats | null | undefined, mode: ChartMode) {
  if (mode === 'price') {
    const price = statsSpotPrice(stats).value;
    return price === null ? null : { value: Number(price), label: formatSpotPrice(price) };
  }
  const raw = statsMarketCap(stats).value;
  return raw === null ? null : {
    value: Number(scaleRawInteger(raw, USDL_DECIMALS)),
    label: formatCompactUsd(raw, { raw: true, compact: true }),
  };
}

export function chartFormatter(mode: ChartMode, current: () => ReturnType<typeof chartQuote>) {
  return {
    format(value: number) {
      const quote = current();
      if (quote && value === quote.value) return quote.label;
      if (mode === 'mcap') return formatCompactUsd(value);
      return formatSpotPrice(value.toFixed(18).replace(/0+$/, ''));
    },
  };
}
