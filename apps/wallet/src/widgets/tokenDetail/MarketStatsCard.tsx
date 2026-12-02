'use client';

/**
 * Market — PAX / WPAX only: market cap, circulating supply, and the 24h
 * high / low when the day's candles cover the whole window.
 */

import { formatUsd } from '@/lib/format';
import type { OhlcCandle } from '@/lib/api';
import { Facts } from './Facts';
import type { MarketWindow } from './detailQueries';
import { DetailSection } from './Section';

const PAX_CIRCULATING = 500_000_000;

export interface MarketStatsCardProps {
  paxPrice: number;
  ohlcData: OhlcCandle[];
  window: MarketWindow | null;
}

function windowTime(ms: number): string {
  return new Date(ms).toLocaleString(undefined, {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
}

export function MarketStatsCard({ paxPrice, ohlcData, window }: MarketStatsCardProps) {
  if (paxPrice <= 0) return null;

  const last24h = window
    ? ohlcData
        .filter((c) => c.timestamp >= window.from && c.timestamp < window.to)
        .sort((a, b) => a.timestamp - b.timestamp)
    : [];
  const has24hData = Boolean(
    window &&
      window.to - window.from === 86_400_000 &&
      window.intervalMs > 0 &&
      last24h.length > 0 &&
      last24h[0].timestamp === window.from &&
      last24h[last24h.length - 1].timestamp + window.intervalMs === window.to &&
      last24h.every(
        (c, i) =>
          Number.isFinite(c.high) &&
          Number.isFinite(c.low) &&
          (i === 0 || c.timestamp - last24h[i - 1].timestamp === window.intervalMs)
      )
  );

  const footnote = !has24hData
    ? '24h range unavailable: incomplete coverage'
    : window
      ? `Window ${windowTime(window.from)} – ${windowTime(window.to)}`
      : undefined;

  return (
    <DetailSection title="Market">
      <Facts
        footnote={footnote}
        facts={[
          { label: 'Market cap', value: formatUsd(paxPrice * PAX_CIRCULATING) },
          { label: 'Circulating', value: '500M PAX' },
          has24hData && { label: '24h high', value: formatUsd(Math.max(...last24h.map((c) => c.high))) },
          has24hData && { label: '24h low', value: formatUsd(Math.min(...last24h.map((c) => c.low))) },
        ]}
      />
    </DetailSection>
  );
}
