'use client';

/**
 * The swap view's quote group: Route · Rate · Fee · Price impact · Slippage · Minimum received. Phone: one row group
 * (rows 56) with info marks. Desktop: a 40 quote line (`<details>`, the rate in its summary) with rows of 28 inside (44 each below 1024, where touch is likely);
 * the line replaces the info dialog, so no info marks show there.
 */
import type { ReactNode } from 'react';
import { ArrowLeftRight, ChevronDown, Info } from 'lucide-react';
import type { SwapQuote } from '@/lib/swap';
import { IconButton, ListGroup, Skeleton } from '@/components/ui';
import { FOCUS_INSET, TYPE } from '@/components/ui/kit-styles';
import { cn } from '@/lib/cn';
import { useLocale } from '@/providers/LocaleProvider';
import { fill } from './wording';
import { impactLevel } from './swapButtonState';
import { percentText, rateText } from './swapFormat';
import type { InfoTopic } from './swapSession';
import { minReceived } from './util';

const INFO_KEY = {
  impact: 'aboutImpact',
  fee: 'aboutFee',
  slippage: 'aboutSlippage',
  minimum: 'aboutMinimum',
} as const satisfies Record<InfoTopic, string>;

function QuoteRow({
  label,
  info,
  onInfo,
  value,
  valueClass,
  trailing,
  onPress,
  pressLabel,
  compact = false,
}: {
  compact?: boolean;
  label: string;
  info?: InfoTopic;
  onInfo?: (topic: InfoTopic) => void;
  value: ReactNode;
  valueClass?: string;
  trailing?: ReactNode;
  onPress?: () => void;
  pressLabel?: string;
}) {
  const t = useLocale().t.swap;
  return (
    <div
      data-ui="quote-row"
      className={cn(
        'relative flex w-full items-center gap-2',
        compact ? 'min-h-hit lg:min-h-control-xs' : 'min-h-row bg-pax-card px-4'
      )}
    >
      {onPress && (
        <button
          type="button"
          aria-label={pressLabel}
          onClick={onPress}
          className={cn('absolute inset-0 active:bg-pax-control', FOCUS_INSET)}
        />
      )}
      <span
        className={cn(
          'relative flex min-w-0 flex-1 items-center text-pax-subtle',
          compact ? TYPE.rowSub : TYPE.body
        )}
      >
        <span className="truncate">{label}</span>
        {info && onInfo && !compact && (
          <IconButton
            label={t[INFO_KEY[info]]}
            glyph={16}
            onClick={() => onInfo(info)}
            className="-my-3 text-pax-mid"
          >
            <Info aria-hidden="true" />
          </IconButton>
        )}
      </span>
      <span
        className={cn(
          'pointer-events-none relative min-w-0 max-w-[60%] truncate text-right tabular-nums',
          compact ? TYPE.rowSubStrong : TYPE.bodyStrong,
          valueClass ?? 'text-pax-light'
        )}
      >
        {value}
      </span>
      {trailing}
    </div>
  );
}

export function QuoteRows({
  quote,
  quoting,
  slippageBps,
  rateInverted,
  onToggleRate,
  onInfo,
  onSlippage,
  details = false,
}: {
  /** Desktop: the 40 quote line as a `<details>` with rows of 28. */
  details?: boolean;
  quote: SwapQuote | null;
  quoting: boolean;
  slippageBps: number;
  rateInverted: boolean;
  onToggleRate: () => void;
  onInfo: (topic: InfoTopic) => void;
  onSlippage: () => void;
}) {
  const t = useLocale().t.swap;
  const bar = <Skeleton tone="card" className="ml-auto h-3 w-18" />;
  const show = (node: ReactNode) => (!quote && quoting ? bar : node);
  const level = impactLevel(quote?.priceImpact);
  let minimum: ReactNode = '—';
  if (quote) {
    try {
      minimum = `${minReceived(quote, slippageBps, quote.tokenOut.decimals)} ${quote.tokenOut.symbol}`;
    } catch {
      minimum = '—';
    }
  }
  const compact = details;
  const rows = (
    <>
      <QuoteRow compact={compact} label={t.route} value={show(quote?.protocolLabel)} />
      <QuoteRow
        compact={compact}
        label={t.rate}
        value={show(quote ? rateText(quote, rateInverted) : '')}
        trailing={
          quote ? (
            <IconButton
              label={t.invertRate}
              glyph={16}
              onClick={onToggleRate}
              className="-my-3 -mr-3 text-pax-mid"
            >
              <ArrowLeftRight aria-hidden="true" />
            </IconButton>
          ) : undefined
        }
      />
      <QuoteRow
        compact={compact}
        label={t.fee}
        info="fee"
        onInfo={onInfo}
        value={show(quote ? percentText(quote.feeBps / 100) : '')}
      />
      <QuoteRow
        compact={compact}
        label={t.priceImpact}
        info="impact"
        onInfo={onInfo}
        value={show(quote ? percentText(quote.priceImpact) : '')}
        valueClass={
          level === 'danger'
            ? 'text-pax-error'
            : level === 'warning'
              ? 'text-pax-warning'
              : undefined
        }
      />
      <QuoteRow
        compact={compact}
        label={t.slippage}
        info="slippage"
        onInfo={onInfo}
        value={`${(slippageBps / 100).toFixed(2)}%`}
        onPress={onSlippage}
        pressLabel={fill(t.slippageChip, { percent: (slippageBps / 100).toFixed(2) })}
      />
      <QuoteRow
        compact={compact}
        label={t.minimumReceived}
        info="minimum"
        onInfo={onInfo}
        value={show(minimum)}
      />
    </>
  );
  if (details)
    return (
      <details data-ui="quote-line" className="group rounded-16 bg-pax-surface px-4">
        <summary
          className={cn(
            'flex h-hit cursor-pointer list-none lg:h-control-md items-center gap-2 text-pax-subtle [&::-webkit-details-marker]:hidden',
            TYPE.rowSub,
            FOCUS_INSET
          )}
        >
          <span className="shrink-0">{t.rate}</span>
          <span
            className={cn(
              'min-w-0 flex-1 truncate text-right tabular-nums text-pax-light',
              TYPE.rowSubStrong
            )}
          >
            {show(quote ? rateText(quote, rateInverted) : '')}
          </span>
          <ChevronDown
            aria-hidden="true"
            className="size-icon-sm shrink-0 transition-transform duration-fast group-open:rotate-180"
          />
        </summary>
        <div role="group" aria-label={t.quote} className="flex flex-col pb-2">
          {rows}
        </div>
      </details>
    );
  return <ListGroup label={t.quote}>{rows}</ListGroup>;
}
