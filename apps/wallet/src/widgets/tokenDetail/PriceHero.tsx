'use client';

/**
 * Token price and the change over the selected range (or to the scrub point).
 * Phone: price 28, change 15. Desktop: price 36, change 20. Unknown price shows "—".
 */

import { formatPrice } from '@/lib/format';
import { cn } from '@/lib/cn';
import { signOf } from '@/widgets/portfolio/figures';
import { usePortfolioWords } from '@/widgets/portfolio/words';
import { Figure } from './Figure';

export interface PriceChangeInfo {
  pct: number;
  dollar: number;
  positive: boolean;
}

export interface PriceHeroProps {
  loading: boolean;
  displayPrice: number;
  change: PriceChangeInfo | null;
}

const TONE = { up: 'text-pax-success', down: 'text-pax-danger', zero: 'text-pax-secondary' } as const;
const PRICE = 'text-price font-semibold tracking-amount tabular-nums desktop:text-amount';
const CHANGE = 'min-h-6 text-subhead font-medium tabular-nums desktop:text-size-20';

export function PriceHero({ loading, displayPrice, change }: PriceHeroProps) {
  const w = usePortfolioWords();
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
        <p data-role="token-price" aria-label={w.noPrice} className={cn(PRICE, 'text-pax-tertiary')}>
          —
        </p>
        <p className={cn(CHANGE, 'text-pax-secondary')}>{w.noPrice}</p>
      </div>
    );
  }
  const sign = change ? signOf(change.dollar) : 'zero';
  const pctSign = change ? signOf(Number(change.pct.toFixed(2))) : 'zero';
  const mark = (s: string) => (s === 'down' ? '−' : '+');
  return (
    <div className="flex min-w-0 flex-col">
      <Figure role="token-price" text={formatPrice(displayPrice)} className={cn(PRICE, 'text-pax-strong')} />
      {change ? (
        <p data-role="token-change" className={cn(CHANGE, TONE[sign])}>
          {`${mark(sign)}${formatPrice(Math.abs(change.dollar))} (${mark(pctSign)}${Math.abs(change.pct).toFixed(2)}%)`}
        </p>
      ) : (
        <p className={cn(CHANGE, 'text-pax-tertiary')}>—</p>
      )}
    </div>
  );
}
