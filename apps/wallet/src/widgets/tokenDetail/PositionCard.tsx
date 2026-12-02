'use client';

/**
 * "Your balance": the account's amount of the token, its value and the value change over the
 * range. Desktop: balance 30, value 15, and the action band at the foot of the card.
 */

import type { ReactNode } from 'react';
import { formatUsd } from '@/lib/format';
import type { TokenIconInput } from '@/lib/token-icons/icons';
import { useTokenDetailWords } from './words';
import { TokenLogo } from '@/components/ui/identity';
import { maskFigure } from '@/components/ui/kit-styles';
import { cn } from '@/lib/cn';
import { signOf } from '@/widgets/portfolio/figures';
import { useBalanceMasked } from '@/widgets/portfolio/balanceMask';
import { SkeletonRows } from '@/widgets/portfolio/states';
import { usePortfolioWords } from '@/widgets/portfolio/words';
import { DetailSection } from './Section';
import { Figure } from './Figure';

export interface PositionCardProps {
  loading?: boolean;
  /** Kept for callers; the page's identity row names the token. */
  name: string;
  symbol: string;
  logo?: string;
  token?: TokenIconInput;
  precisionKnown?: boolean;
  priceKnown?: boolean;
  /** Amount text without the symbol. */
  amount: string;
  valueUsd: number;
  /** balance × the range's price change; null when the range has no change. */
  changeUsd: number | null;
  /** Desktop: the action band inside the card. */
  actions?: ReactNode;
}

const TONE = {
  up: 'text-pax-success',
  down: 'text-pax-danger',
  zero: 'text-pax-secondary',
} as const;

export function PositionCard({
  loading = false,
  symbol,
  logo,
  token,
  precisionKnown = true,
  priceKnown = true,
  amount,
  valueUsd,
  changeUsd,
  actions,
}: PositionCardProps) {
  const words = useTokenDetailWords();
  const w = usePortfolioWords();
  const masked = useBalanceMasked();
  const sign = changeUsd === null ? 'zero' : signOf(changeUsd);
  return (
    <DetailSection title={w.yourBalance}>
      {loading ? (
        <div className="-mx-4">
          <SkeletonRows count={1} />
        </div>
      ) : (
        <div className="flex items-center gap-3">
          <TokenLogo
            symbol={symbol}
            src={logo}
            token={token}
            size={40}
            className="desktop:hidden"
          />
          <div className="min-w-0 flex-1">
            {precisionKnown ? (
              <Figure
                text={masked ? maskFigure('row') : `${amount} ${symbol}`}
                className="text-title font-semibold tabular-nums text-pax-strong desktop:text-price desktop:tracking-amount"
              />
            ) : (
              <p className="text-subhead text-pax-secondary">{words.amountUnavailable}</p>
            )}
            <p className="text-subhead tabular-nums text-pax-secondary">
              {masked
                ? maskFigure('row')
                : !priceKnown || !precisionKnown
                  ? '—'
                  : formatUsd(valueUsd)}
              {!masked && priceKnown && precisionKnown && changeUsd !== null && (
                <span className={cn('ms-2', TONE[sign])}>
                  {`${sign === 'down' ? '−' : sign === 'up' ? '+' : ''}${formatUsd(Math.abs(changeUsd))}`}
                </span>
              )}
            </p>
          </div>
        </div>
      )}
      {actions && <div className="mt-2">{actions}</div>}
    </DetailSection>
  );
}
