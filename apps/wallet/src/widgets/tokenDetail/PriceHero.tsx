'use client';

/**
 * Token price and the change over the selected range (or to the scrub point).
 * The price and change follow their interface type roles. Unknown price shows "—".
 */

import { formatPrice, formatCompactUsd } from '@/lib/format';
import { cn } from '@/lib/cn';
import { signOf } from '@/widgets/portfolio/figures';
import { usePortfolioWords } from '@/widgets/portfolio/words';
import { Figure } from './Figure';
import { formatNumber } from '@/lib/locale/formatters';
import { useTokenDetailLocale } from './words';

export interface PriceChangeInfo {
  pct: number;
  dollar: number;
  positive: boolean;
}

export interface PriceHeroProps {
  loading: boolean;
  displayPrice: number;
  change: PriceChangeInfo | null;
  periodLabel?: string;
}

const TONE = {
  up: 'text-pax-success',
  down: 'text-pax-danger',
  zero: 'text-pax-secondary',
} as const;
const PRICE = 'text-price font-semibold tracking-amount tabular-nums';
const CHANGE = 'min-h-6 text-body font-medium tabular-nums [overflow-wrap:anywhere]';

export function PriceHero({ loading, displayPrice, change, periodLabel }: PriceHeroProps) {
  const w = usePortfolioWords();
  const locale = useTokenDetailLocale();
  if (loading) {
    return (
      <div aria-hidden="true" className="flex flex-col gap-2 py-1">
        <span className="h-7 w-40 animate-pulse rounded-full bg-pax-container-high" />
        <span className="h-4 w-24 animate-pulse rounded-full bg-pax-container-high" />
      </div>
    );
  }
  if (displayPrice <= 0) {
    return (
      <div className="flex flex-col">
        <p
          data-role="token-price"
          aria-label={w.noPrice}
          className={cn(PRICE, 'text-pax-tertiary')}
        >
          —
        </p>
        <p className={cn(CHANGE, 'text-pax-secondary')}>{w.noPrice}</p>
      </div>
    );
  }
  const sign = change ? signOf(change.dollar) : 'zero';
  const pctSign = change ? signOf(Number(change.pct.toFixed(2))) : 'zero';
  const mark = (s: string) => (s === 'down' ? '−' : s === 'up' ? '+' : '');
  return (
    <div className="flex min-w-0 flex-col">
      <Figure
        role="token-price"
        text={formatPrice(displayPrice)}
        className={cn(PRICE, 'text-pax-strong')}
      />
      {change ? (
        <p data-role="token-change" className={cn(CHANGE, TONE[sign])}>
          {`${mark(sign)}${Math.abs(change.dollar) >= 1000 ? formatCompactUsd(Math.abs(change.dollar)) : formatPrice(Math.abs(change.dollar))} (${mark(pctSign)}${formatNumber(Math.abs(change.pct), locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%)${periodLabel ? ` · ${periodLabel}` : ''}`}
        </p>
      ) : (
        <p className={cn(CHANGE, 'text-pax-tertiary')}>—</p>
      )}
    </div>
  );
}
