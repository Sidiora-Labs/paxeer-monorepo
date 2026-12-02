'use client';

/** 24h performance — pool tokens only: volume, trades, unique traders, 24h high / low. Values only. */

import { formatUsd, formatPrice, formatCompactUsd } from '@/lib/format';
import type { SidioraPoolStats } from '@/lib/api';
import { formatNumber } from '@/lib/locale/formatters';
import { RegionMessage } from '@/widgets/portfolio/states';
import { usePortfolioWords } from '@/widgets/portfolio/words';
import { useTokenDetailWords, useTokenDetailLocale } from './words';
import { Facts } from './Facts';
import { DetailSection } from './Section';

export interface PerformanceCardProps {
  stats: SidioraPoolStats | null;
  unavailable?: boolean;
  onRetry?: () => void;
}

export function PerformanceCard({ stats, unavailable, onRetry }: PerformanceCardProps) {
  const words = useTokenDetailWords();
  const locale = useTokenDetailLocale();
  const w = usePortfolioWords();
  if (unavailable)
    return (
      <DetailSection title={words.performance}>
        <RegionMessage
          tone="unavailable"
          text={words.poolUnavailable}
          action={onRetry ? { label: w.tryAgain, onPress: onRetry } : undefined}
        />
        <p className="text-footnote text-pax-secondary">{words.poolSource}</p>
      </DetailSection>
    );
  if (!stats) return null;
  const volume24h = stats.volume24h ? parseFloat(stats.volume24h) / 1e6 : 0;
  const trades24h = (stats.buyCount24h || 0) + (stats.sellCount24h || 0);
  const uniqueTraders = stats.uniqueTraders24h || 0;
  return (
    <DetailSection title={words.performance}>
      <Facts
        facts={[
          {
            label: words.volume,
            value: volume24h >= 1000 ? formatCompactUsd(volume24h) : formatUsd(volume24h),
          },
          { label: words.trades, value: formatNumber(trades24h, locale) },
          uniqueTraders > 0 && {
            label: words.uniqueTraders,
            value: formatNumber(uniqueTraders, locale),
          },
          Boolean(stats.high24h) && {
            label: words.high24h,
            value: formatPrice(parseFloat(stats.high24h!) / 1e18),
          },
          Boolean(stats.low24h) && {
            label: words.low24h,
            value: formatPrice(parseFloat(stats.low24h!) / 1e18),
          },
        ]}
      />
    </DetailSection>
  );
}
