'use client';

import { formatCompactUsd, formatUsd } from '@/lib/format';
import { formatCompactNumber, formatDate } from '@/lib/locale/formatters';
import type { OhlcCandle } from '@/lib/api';
import { fill } from '@/widgets/portfolio/words';
import { Facts } from './Facts';
import type { MarketWindow } from './detailQueries';
import { DetailSection } from './Section';
import { useTokenDetailLocale, useTokenDetailWords } from './words';

export interface MarketStatsCardProps {
  paxPrice: number;
  circulatingSupply?: number | null;
  ohlcData: OhlcCandle[];
  window: MarketWindow | null;
}

export function marketDayRange(candles: readonly OhlcCandle[], window: MarketWindow | null) {
  if (
    !window ||
    window.to - window.from !== 86_400_000 ||
    !Number.isFinite(window.intervalMs) ||
    window.intervalMs <= 0 ||
    window.intervalMs > 86_400_000
  )
    return null;
  const day = candles
    .filter(
      (c) =>
        c.timestamp >= window.from &&
        c.timestamp < window.to &&
        Number.isFinite(c.high) &&
        Number.isFinite(c.low) &&
        c.low >= 0 &&
        c.high >= c.low
    )
    .sort((a, b) => a.timestamp - b.timestamp);
  if (
    day.length < 2 ||
    Math.min(window.to, day[day.length - 1].timestamp + window.intervalMs) - day[0].timestamp <
      72_000_000
  )
    return null;
  return { high: Math.max(...day.map((c) => c.high)), low: Math.min(...day.map((c) => c.low)) };
}

export function MarketStatsCard({
  paxPrice,
  circulatingSupply,
  ohlcData,
  window,
}: MarketStatsCardProps) {
  const words = useTokenDetailWords();
  const locale = useTokenDetailLocale();
  if (paxPrice <= 0) return null;
  const range = marketDayRange(ohlcData, window);
  const supplyKnown =
    circulatingSupply != null && Number.isFinite(circulatingSupply) && circulatingSupply > 0;
  const footnote =
    range && window
      ? fill(words.window, {
          from: formatDate(window.from, locale, { timeStyle: 'short' }),
          to: formatDate(window.to, locale, { timeStyle: 'short' }),
        })
      : undefined;
  return (
    <DetailSection title={words.market}>
      <Facts
        footnote={footnote}
        facts={[
          supplyKnown && {
            label: words.marketCap,
            value: formatCompactUsd(paxPrice * circulatingSupply),
          },
          supplyKnown && {
            label: words.circulating,
            value: `${formatCompactNumber(circulatingSupply, locale)} PAX`,
          },
          { label: words.high24h, value: range ? formatUsd(range.high) : '—' },
          { label: words.low24h, value: range ? formatUsd(range.low) : '—' },
        ]}
      />
    </DetailSection>
  );
}
