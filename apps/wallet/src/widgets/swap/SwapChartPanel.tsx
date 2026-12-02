'use client';

/**
 * Desktop swap page, start column: the receive token's identity, its current rate from the live quote and the plot
 * area (320). No price history reaches the swap view, so the plot shows the unknown form instead of a drawn line.
 */
import { LineChart } from 'lucide-react';
import type { SwapQuote, SwapToken } from '@/lib/swap';
import { TokenLogo } from '@/components/ui';
import { HAIRLINE, TYPE } from '@/components/ui/kit-styles';
import { rewriteLogoUrl } from '@/lib/mediaProxy';
import { cn } from '@/lib/cn';
import { useLocale } from '@/providers/LocaleProvider';
import { rateText } from './swapFormat';

export function SwapChartPanel({
  token,
  quote,
  rateInverted,
}: {
  token: SwapToken;
  quote: SwapQuote | null;
  rateInverted: boolean;
}) {
  const t = useLocale().t.swap;
  return (
    <section
      aria-label={t.chart}
      data-ui="swap-chart"
      className={cn('flex min-w-chart-min flex-col gap-4 rounded-card bg-pax-container p-4', HAIRLINE)}
    >
      <div className="flex h-control-lg items-center gap-3">
        <TokenLogo symbol={token.symbol} src={rewriteLogoUrl(token.iconUrl)} size={40} ring="card" />
        <div className="min-w-0 flex-1">
          <p className={cn('truncate text-pax-light', TYPE.bodyStrong)}>{token.name}</p>
          <p className={cn('truncate text-pax-subtle', TYPE.rowSub)}>{token.symbol}</p>
        </div>
      </div>
      <p className={cn('tabular-nums text-pax-light', TYPE.title3)}>{quote ? rateText(quote, rateInverted) : '—'}</p>
      <div className="flex h-80 flex-col items-center justify-center gap-2 rounded-16 bg-pax-surface px-6 text-center">
        <LineChart aria-hidden="true" className="size-icon-lg text-pax-mid" />
        <p className={cn('text-pax-light', TYPE.bodyStrong)}>{t.chartUnavailable}</p>
        <p className={cn('text-pax-subtle', TYPE.rowSub)}>{t.chartHint}</p>
      </div>
    </section>
  );
}
