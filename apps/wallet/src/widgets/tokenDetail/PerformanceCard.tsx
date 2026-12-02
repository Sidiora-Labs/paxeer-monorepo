'use client';

/** 24h performance — pool tokens only: volume, trades, unique traders, 24h high / low. Values only. */

import { formatUsd, formatPrice, formatCompactUsd } from '@/lib/format';
import type { SidioraPoolStats } from '@/lib/api';
import { RegionMessage } from '@/widgets/portfolio/states';
import { usePortfolioWords } from '@/widgets/portfolio/words';
import { tokenDetailWords as words } from './words';
import { Facts } from './Facts';
import { DetailSection } from './Section';

export interface PerformanceCardProps {
  stats: SidioraPoolStats | null;
  unavailable?: boolean;
  onRetry?: () => void;
}

export function PerformanceCard({ stats, unavailable, onRetry }: PerformanceCardProps) {
  const w = usePortfolioWords();
  if (unavailable)
    return (
      <DetailSection title="24h performance">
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
    <DetailSection title="24h performance">
      <Facts
        facts={[
          {
            label: 'Volume',
            value: volume24h >= 1000 ? formatCompactUsd(volume24h) : formatUsd(volume24h),
          },
          { label: 'Trades', value: trades24h.toLocaleString() },
          uniqueTraders > 0 && { label: 'Unique traders', value: uniqueTraders.toLocaleString() },
          Boolean(stats.high24h) && {
            label: '24h high',
            value: formatPrice(parseFloat(stats.high24h!) / 1e18),
          },
          Boolean(stats.low24h) && {
            label: '24h low',
            value: formatPrice(parseFloat(stats.low24h!) / 1e18),
          },
        ]}
      />
    </DetailSection>
  );
}
