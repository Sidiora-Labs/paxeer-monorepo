'use client';

/**
 * The total of the Wallet tab: the display figure (44/52, fitted in the kit's ramp steps, never cut),
 * the day change in tone and the PAX price. Centred on the phone; on the desktop it is the
 * start of the overview row and aligns to the start. Masked through the session's flag.
 */

import { useId, type ReactNode } from 'react';
import { formatPrice, formatUsd } from '@/lib/format';
import { maskFigure } from '@/components/ui/kit-styles';
import { cn } from '@/lib/cn';
import { useBalanceMasked } from './balanceMask';
import { Figure } from '@/widgets/tokenDetail/Figure';
import { signOf } from './figures';
import { fill, usePortfolioWords } from './words';
import { GhostPill } from './states';

export interface HeroBalanceProps {
  totalUsd: number | null;
  loading: boolean;
  paxPrice: number | null;
  dailyPnlUsd: string | null;
  dailyPnlPercent: string | null;
  /** No figures could be read: the total shows "—" and the lines below hide. */
  unavailable?: boolean;
  priceUnavailable?: boolean;
  onRetryPrice?: () => void;
  unpricedTokens?: number;
  unknownPrecisionTokens?: number;
  changeExclusions?: number;
  /** Desktop: controls at the end of the change line (the eye button). */
  trailing?: ReactNode;
}

const TONE = {
  up: 'text-pax-success',
  down: 'text-pax-danger',
  zero: 'text-pax-secondary',
} as const;

export function HeroBalance({
  totalUsd,
  loading,
  paxPrice,
  dailyPnlUsd,
  dailyPnlPercent,
  unavailable = false,
  trailing,
  priceUnavailable = false,
  onRetryPrice,
  unpricedTokens = 0,
  unknownPrecisionTokens = 0,
  changeExclusions = 0,
}: HeroBalanceProps) {
  const labelId = useId();
  const masked = useBalanceMasked();
  const w = usePortfolioWords();

  const pnl = dailyPnlUsd != null ? Number(dailyPnlUsd) : null;
  const pnlValid = pnl !== null && Number.isFinite(pnl);
  const pct =
    dailyPnlPercent != null && Number.isFinite(Number(dailyPnlPercent))
      ? Number(dailyPnlPercent)
      : null;
  const sign = pnlValid ? signOf(pnl) : 'zero';
  const mark = sign === 'down' ? '−' : sign === 'up' ? '+' : '';
  const changeText = pnlValid
    ? `${mark}${formatUsd(Math.abs(pnl))}${pct !== null && sign !== 'zero' ? ` (${mark}${Math.abs(pct).toFixed(1)}%)` : ''}`
    : null;
  const totalText =
    unavailable || priceUnavailable || totalUsd === null
      ? '—'
      : masked
        ? maskFigure('total')
        : formatUsd(totalUsd);

  return (
    <section
      aria-labelledby={labelId}
      data-region="total"
      className="flex flex-col items-center px-4 pt-2 text-center desktop:items-start desktop:px-0 desktop:pt-0 desktop:text-start"
    >
      {/* Accessible name of the block; also the text the render check waits for. */}
      <p id={labelId} className="sr-only">
        {w.totalBalance}
      </p>
      {loading ? (
        <div
          aria-hidden="true"
          className="flex w-full flex-col items-center gap-2 py-2 desktop:items-start"
        >
          <span className="h-10 w-48 animate-pulse rounded-full bg-pax-container-high" />
          <span className="h-4 w-28 animate-pulse rounded-full bg-pax-container-high" />
        </div>
      ) : (
        <div className="flex w-full min-w-0 items-center gap-3">
          {/* The kit's stepped fit (ramp steps down to the floor, then the compact step): one line, never "…". */}
          <Figure
            as="h1"
            role="total"
            text={totalText}
            className={cn(
              'text-display font-semibold tracking-display tabular-nums',
              'flex-1 desktop:w-auto desktop:flex-initial',
              unavailable || priceUnavailable ? 'text-pax-tertiary' : 'text-pax-strong'
            )}
          />
          {trailing}
        </div>
      )}
      {!loading && !unavailable && !priceUnavailable && changeText && (
        <div className="mt-1 flex min-h-6 flex-wrap items-center justify-center gap-x-3 gap-y-1 desktop:justify-start">
          {changeText && (
            <p
              aria-label={masked ? `${w.today} ${maskFigure('row')}` : `${w.today} ${changeText}`}
              className={cn(
                'text-subhead font-medium tabular-nums',
                masked ? 'text-pax-secondary' : TONE[sign]
              )}
            >
              {masked ? maskFigure('row') : changeText}
              <span className="ms-1 text-pax-secondary">{w.today}</span>
            </p>
          )}
        </div>
      )}
      {!loading && !unavailable && paxPrice !== null && paxPrice > 0 && (
        <p className="mt-1 text-footnote tabular-nums text-pax-secondary desktop:hidden">
          PAX {masked ? maskFigure('row') : formatPrice(paxPrice)}
        </p>
      )}
      {!loading && !unavailable && priceUnavailable && (
        <div className="mt-1 flex flex-wrap items-center justify-center gap-2 desktop:justify-start">
          <p className="text-footnote text-pax-secondary">{w.priceUnavailable}</p>
          <GhostPill className="min-h-hit" onClick={onRetryPrice}>
            {w.tryAgain}
          </GhostPill>
        </div>
      )}
      {!loading && !unavailable && unpricedTokens > 0 && (
        <p className="mt-1 text-footnote text-pax-secondary">
          {fill(w.unpricedTokens, { n: unpricedTokens })}
        </p>
      )}
      {!loading && !unavailable && unknownPrecisionTokens > 0 && (
        <p className="mt-1 text-footnote text-pax-secondary">
          {fill(w.unknownPrecision, { n: unknownPrecisionTokens })}
        </p>
      )}
      {!loading && !unavailable && changeText && changeExclusions > 0 && (
        <p className="mt-1 text-footnote text-pax-secondary">
          {fill(w.changeExclusions, { n: changeExclusions })}
        </p>
      )}
    </section>
  );
}
