'use client';

import { useState } from 'react';
import { LineChart } from 'lucide-react';
import type { SwapToken } from '@/lib/swap';
import { CHAIN_ID, TOKENS } from '@/lib/swap/sdk/addresses';
import { useWallet } from '@/providers/WalletProvider';
import { SegmentedControl, TokenLogo } from '@/components/ui';
import { HAIRLINE, TYPE } from '@/components/ui/kit-styles';
import { rewriteLogoUrl } from '@/lib/mediaProxy';
import { cn } from '@/lib/cn';
import { useLocale } from '@/providers/LocaleProvider';
import {
  TIME_PERIODS,
  useTokenCandlesQuery,
  useTokenMetaQuery,
  type TimePeriod,
} from '@/lib/queries';
import {
  fetchPaxHistory,
  fetchSidCandles,
  fetchSidioraCandles,
  fetchCrossverseHistory,
  getCrossverseSymbol,
  SID_TOKEN_ADDRESS,
} from '@/lib/api';
import { PriceChart } from '@/widgets/tokenDetail/PriceChart';
import { PriceHero } from '@/widgets/tokenDetail/PriceHero';
import { usePortfolioWords } from '@/widgets/portfolio/words';

export async function loadSwapCandles(
  token: SwapToken,
  period: TimePeriod,
  pool: string | null,
  wrapped: boolean
) {
  const config = TIME_PERIODS.find((item) => item.id === period)!;
  if (token.isNative || wrapped)
    return (await fetchPaxHistory(wrapped ? 'WPAX' : 'PAX', config.paxRes, config.paxCount)).ohlc;
  if (token.address.toLowerCase() === SID_TOKEN_ADDRESS.toLowerCase())
    return (await fetchSidCandles(config.resolution, config.countback)).ohlc;
  const symbol = getCrossverseSymbol(token.address);
  if (symbol) return (await fetchCrossverseHistory(symbol, config.paxRes, config.paxCount)).ohlc;
  if (pool) return (await fetchSidioraCandles(pool, config.resolution, config.countback)).ohlc;
  return [];
}

export function SwapChartPanel({ token }: { token: SwapToken }) {
  const t = useLocale().t.swap;
  const w = usePortfolioWords();
  const { chainId } = useWallet();
  const [period, setPeriod] = useState<TimePeriod>('1D');
  const id = token.isNative ? 'pax' : token.address.toLowerCase();
  const wrapped = chainId === CHAIN_ID && id === TOKENS.WPAX9.address.toLowerCase();
  const knownSource =
    !!token.isNative ||
    wrapped ||
    id === SID_TOKEN_ADDRESS.toLowerCase() ||
    !!getCrossverseSymbol(id);
  const metadata = useTokenMetaQuery(id, !!token.isNative, wrapped, { enabled: !knownSource });
  const pool = metadata.data?.public?.pool_address ?? null;
  const candles = useTokenCandlesQuery(id, period, pool, !!token.isNative, wrapped, {
    queryKey: ['swapCandles', chainId, id, period, pool],
    enabled: knownSource || !metadata.isPending,
    queryFn: () => loadSwapCandles(token, period, pool, wrapped),
  });
  const loading = (!knownSource && metadata.isPending) || (candles.isPending && candles.isFetching);
  const error = (!knownSource && metadata.isError) || candles.isError;
  const points = (candles.data ?? []).map((candle) => ({
    time: candle.timestamp,
    price: candle.close,
  }));
  const first = points[0]?.price;
  const last = points[points.length - 1]?.price ?? 0;
  const change =
    first !== undefined && first > 0 && points.length > 1
      ? { dollar: last - first, pct: ((last - first) / first) * 100, positive: last >= first }
      : null;
  return (
    <section
      aria-label={t.chart}
      data-ui="swap-chart"
      className={cn('flex min-w-0 flex-col gap-4 rounded-card bg-pax-container p-4', HAIRLINE)}
    >
      <div className="flex min-h-control-lg items-center gap-3">
        <TokenLogo
          symbol={token.symbol}
          src={rewriteLogoUrl(token.iconUrl)}
          size={40}
          ring="card"
        />
        <div className="min-w-0 flex-1">
          <p className={cn('text-pax-light', TYPE.bodyStrong)}>{token.name}</p>
          <p className={cn('text-pax-subtle', TYPE.rowSub)}>{token.symbol}</p>
        </div>
      </div>
      <div className="min-h-row-tall">
        <PriceHero loading={loading} displayPrice={error ? 0 : last} change={change} />
      </div>
      {!loading && !error && points.length === 0 ? (
        <div className="flex h-80 flex-col items-center justify-center gap-2 rounded-16 bg-pax-surface px-6 text-center">
          <LineChart aria-hidden="true" className="size-icon-lg text-pax-mid" />
          <p className={cn('text-pax-light', TYPE.bodyStrong)}>{t.chartUnavailable}</p>
          <p className={cn('text-pax-subtle', TYPE.rowSub)}>{t.chartHint}</p>
        </div>
      ) : (
        <PriceChart
          key={`${id}:${loading ? 'loading' : 'loaded'}`}
          points={points}
          loading={loading}
          refetching={!loading && candles.isFetching}
          error={error}
          onRetry={() => {
            if (!knownSource && metadata.isError) void metadata.refetch();
            else void candles.refetch();
          }}
          positive={change?.positive ?? true}
          label={t.chart}
          className="h-80"
        />
      )}
      <SegmentedControl
        label={w.priceRange}
        value={period}
        options={TIME_PERIODS.filter((item) => item.id !== '1H').map((item) => ({
          value: item.id,
          label: item.id === 'ALL' ? '1Y' : item.label,
        }))}
        onChange={setPeriod}
      />
    </section>
  );
}
