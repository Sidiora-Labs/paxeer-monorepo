'use client';

import { useProfit } from './profit-window';
import { profitDefinition } from '@/core/market/profit';
import { formatUtc } from '@/utils/utc';
import { surfaceSpacing, launchpadGeometry } from '@/app/presentation-tokens';
import { useEffect, useId, useMemo, useState, type ReactNode } from 'react';
import { ArrowDownRight, ArrowDownToLine, ArrowUpRight, ChevronDown, CircleDollarSign } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button, Chip, IconButton, SegmentedControl, Skeleton, UnavailableState } from '@/ui/primitives';
import { formatPercent, formatCompactUsd } from '@/utils/format';
import { openAccountMenu } from '@/shell/account-menu-store';
import { isSignedOutError } from '@/core/market/unsupported';
import { SignedOutState } from '@/ui/shared/signed-out-state';
import { MaskedAmount } from './balance-visibility';
import { isPortfolioPending } from './account-transport';
import { PortfolioUnavailable } from './portfolio-chain';
import { PortfolioChart } from './portfolio-chart';
import { portfolioIssue, portfolioWindows, seriesPoints, usePortfolio, useValueHistory, windowProfit, type PortfolioWindow } from './portfolio-transport';
import { PortfolioIssueState } from './portfolio-issue-state';
import { Dash, useProfileIssue } from './profile-issues';

export interface PortfolioBlockProps {
  wallet: string;
  isOwner: boolean;
  className?: string;
  notice?: ReactNode;
}

const COLLAPSE_KEY = 'sidiora_portfolio_chart_collapsed';

function readCollapsed(): boolean {
  try { return window.localStorage.getItem(COLLAPSE_KEY) === '1'; } catch { return false; }
}

function persistCollapsed(collapsed: boolean) {
  try { if (collapsed) window.localStorage.setItem(COLLAPSE_KEY, '1'); else window.localStorage.removeItem(COLLAPSE_KEY); } catch { /* preference lives for this page only */ }
}

/** "1,843.41" -> large integer part and smaller fraction part, one text node for assistive tech. */
export function splitAmount(text: string): { integer: string; fraction: string | null } {
  const dot = text.indexOf('.');
  if (dot < 0) return { integer: text, fraction: null };
  return { integer: text.slice(0, dot), fraction: text.slice(dot) };
}

const deltaClass = { gain: 'bg-percent-up-soft text-percent-up', loss: 'bg-percent-down-soft text-percent-down', flat: 'bg-surface-2 text-text-muted' } as const;

/**
 * Portfolio value with split typography, window result and period,
 * a range control, quote asset, Deposit for the owner and the
 * collapsible value chart. Every amount honours the balance visibility toggle.
 */
export function PortfolioBlock({ wallet, isOwner, className, notice }: PortfolioBlockProps) {
  const portfolio = usePortfolio(wallet, isOwner);
  const owner = portfolio.owner;
  const { range, setRange, query: profit } = useProfit(wallet);
  const [collapsed, setCollapsed] = useState(false);
  useEffect(() => { setCollapsed(readCollapsed()); }, []);
  const book = portfolio.loadable.state === 'ready' ? portfolio.loadable.data : null;
  const history = useValueHistory(wallet, owner, book);
  const items = history.state === 'ready' ? history.data.items : null;
  const points = useMemo(() => items ? seriesPoints(items, range) : [], [items, range]);
  const partial = points.some(point => !point.complete);
  const amounts = items?.at(-1)?.windows?.[range];
  const delta = amounts ? windowProfit(amounts) : null;

  const issue = portfolioIssue(portfolio.loadable, owner);
  const summary = portfolio.loadable.state === 'ready' ? portfolio.loadable.data.data.summary : null;
  const pending = portfolio.loadable.state === 'ready' && isPortfolioPending(portfolio.loadable.data);
  const receipt = book?.receiptAsOf;
  const asOf = !pending && summary?.positionCount ? receipt ?? summary.watermark : null;
  const stale = portfolio.loadable.state === 'ready' && !!portfolio.loadable.stale;
  const valueRaw = summary && !pending ? summary.completeValueUsdlRaw ?? summary.pricedSubtotalUsdlRaw : null;
  const partialValue = !pending && !!summary && summary.unpricedAssetCount > 0 && summary.completeValueUsdlRaw === null;
  const decimals = portfolio.loadable.state === 'ready' ? portfolio.loadable.data.decimals : 6;
  const quote = portfolio.loadable.state === 'ready' ? portfolio.loadable.data.quoteAsset : 'USDL';
  const amount = valueRaw !== null ? splitAmount(formatCompactUsd(valueRaw, { raw: true, decimals})) : null;
  const chartId = `${useId()}-portfolio-chart`;
  const valueFailed = portfolio.loadable.state === 'error' && !issue && !(owner && isSignedOutError(portfolio.loadable.error));
  const historyFailed = history.state === 'error' && !(owner && isSignedOutError(history.error));
  const valueCollected = useProfileIssue('portfolio-value', valueFailed && portfolio.loadable.state === 'error' ? { label: 'Portfolio value', error: portfolio.loadable.error, retry: portfolio.loadable.retry } : null);
  const historyCollected = useProfileIssue('portfolio-history', historyFailed && history.state === 'error' ? { label: 'Portfolio chart', error: history.error, retry: history.retry } : null);

  const toggleCollapsed = () => setCollapsed(value => { persistCollapsed(!value); return !value; });
  const rangeAvailable = points.length > 0 || !!profit.data;

  return (
    <section aria-labelledby="portfolio-value-title" className={cn('flex flex-col gap-3 rounded-lg bg-surface-1 p-4', className)} data-profile-section="portfolio">
      <div data-portfolio-head className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 grow">
          <h2 id="portfolio-value-title" className="text-base font-semibold text-text">Portfolio value</h2>
          {portfolio.loadable.state === 'loading' ? (
            <Skeleton width={surfaceSpacing(45)} height={surfaceSpacing(10)} label="Loading portfolio value" className="max-w-full" />
          ) : pending ? (
            <p role="status" className="text-sm text-text-muted">No portfolio value yet{owner ? ' · Being prepared' : ''}</p>
          ) : amount ? (
            <p data-numeric dir="ltr" className="flex w-fit items-baseline tabular-nums text-text">
              <MaskedAmount className="inline-flex items-baseline">
                <span className="text-2xl font-bold">{amount.integer}</span>
                {amount.fraction ? <span className="text-lg font-semibold text-text-muted">{amount.fraction}</span> : null}
              </MaskedAmount>
            </p>
          ) : issue ? (
            <PortfolioIssueState issue={issue} variant="inline" className="max-w-md" />
          ) : portfolio.loadable.state === 'unsupported' ? (
            <UnavailableState variant="inline" title="Portfolio value" operation={portfolio.loadable.operation} status={portfolio.loadable.status} notServed={portfolio.loadable.notServed} error={portfolio.loadable.error} onRetry={portfolio.refetch} />
          ) : valueFailed && valueCollected ? (
            <p data-numeric className="text-2xl font-bold"><Dash label="Portfolio value" /></p>
          ) : portfolio.loadable.state === 'error' ? (
            owner && isSignedOutError(portfolio.loadable.error)
              ? <SignedOutState variant="inline" title="Sign in to see your portfolio value" />
              : <p role="alert" className="text-sm text-danger">Can't load portfolio value right now</p>
          ) : null}
          {partialValue && summary ? <p className="text-sm text-warning [unicode-bidi:plaintext]">{summary.unpricedAssetCount} {summary.unpricedAssetCount === 1 ? 'coin has' : 'coins have'} no price yet, so this total leaves them out.</p> : null}
          <div className="mt-1 flex flex-wrap items-baseline gap-x-2 text-sm font-semibold">
            {profit.data?.profitRaw != null ? (
              <span title={profitDefinition}>
                <MaskedAmount>Profit {formatCompactUsd(profit.data.profitRaw, { raw: true, signed: true })} {range}{profit.data.quality === 'partial' ? ' partial' : ''}</MaskedAmount>
              </span>
            ) : null}
            {history.state === 'loading' ? (
              <Skeleton width={surfaceSpacing(35)} height={surfaceSpacing(4)} label="Loading value change" />
            ) : delta ? (
              <>
                <MaskedAmount className={cn('inline-flex whitespace-nowrap [direction:ltr] items-center gap-1 rounded-xs px-1.5 py-0.5 text-num-sm tabular-nums', deltaClass[delta.tone])}>
                  {delta.tone === 'gain' ? <ArrowUpRight aria-hidden="true" className="size-3" /> : delta.tone === 'loss' ? <ArrowDownRight aria-hidden="true" className="size-3" /> : null}Value change {formatCompactUsd(delta.absRaw, { raw: true, decimals, signed: true })}{delta.pct !== null ? ` (${formatPercent(delta.pct)})` : ''}{delta.partial ? ' partial' : ''}
                </MaskedAmount>
                <span className="text-xs text-text-faint">{range}</span>
              </>
            ) : null}
          </div>
        </div>
        <div data-portfolio-controls className="flex shrink-0 items-center gap-2 [&_button]:rounded-xs md:[&_button]:min-h-control-height-sm">
          {rangeAvailable ? (
            <SegmentedControl<PortfolioWindow>
              label="Time range"
              size="sm"
              options={portfolioWindows.map(value => ({ value, label: value }))}
              value={range}
              onChange={setRange}
            />
          ) : null}
          <IconButton
            label={collapsed ? 'Expand portfolio chart' : 'Collapse portfolio chart'}
            icon={<ChevronDown className={cn('transition-transform duration-fast', !collapsed && 'rotate-180')} />}
            size="sm"
            aria-expanded={!collapsed}
            aria-controls={chartId}
            onClick={toggleCollapsed}
          />
        </div>
      </div>
      {asOf && Number.isFinite(Date.parse(asOf.observedAt)) ? (
        <p dir="ltr" className="w-fit text-xs tabular-nums text-text-faint">
          As of <time dateTime={asOf.observedAt}>{formatUtc(asOf.observedAt)}</time><span className="sr-only"> · Block {asOf.height}</span>
        </p>
      ) : null}
      {stale || valueFailed || (portfolio.loadable.state === 'unsupported' && (portfolio.loadable.status ?? 500) >= 500)
        ? <PortfolioUnavailable wallet={wallet} stale={stale} /> : null}
      <div data-portfolio-balance className="flex flex-wrap items-center gap-2">
        <Chip variant="token" size="md" icon={<CircleDollarSign />} className="hover:bg-surface-2 hover:text-text-muted">
          <span className="sr-only">Quoted in </span>{quote}
        </Chip>
        {owner ? <Button variant="secondary" size="md" icon={<ArrowDownToLine />} onClick={() => openAccountMenu('receive')}>Deposit</Button> : null}
      </div>

      {collapsed ? notice : null}
      <div id={chartId} hidden={collapsed} className={cn(!collapsed && 'relative flex flex-col justify-center gap-3 [&:has([data-profile-notice])_[data-portfolio-chart-loading]]:invisible')}>
        {collapsed ? null : notice}
        {collapsed ? null : history.state === 'loading' ? (
          <div data-portfolio-chart-loading className="h-38 md:h-40"><Skeleton variant="block" label="Loading portfolio chart" className="size-full" /></div>
        ) : history.state === 'ready' ? (
          points.length === 0 ? (
            <p className="py-4 text-center text-sm text-text-muted">No trades yet.</p>
          ) : (
            <>
              <PortfolioChart points={points} tone={partial ? 'flat' : delta?.tone ?? 'flat'} height={launchpadGeometry.chart.portfolioCompactHeight} />
              {partial ? <p className="text-sm text-warning [unicode-bidi:plaintext]">Some prices are missing. The chart includes priced coins only.</p> : null}
            </>
          )
        ) : history.state === 'unsupported' ? (
          <div className="flex items-center justify-center rounded-md bg-surface-1 px-4 text-center">
            <UnavailableState variant="inline" title="Portfolio chart" operation={history.operation} status={history.status} notServed={history.notServed} message={history.message} />
          </div>
        ) : owner && isSignedOutError(history.error) ? (
          <SignedOutState variant="inline" title="Sign in to see your value history" />
        ) : historyCollected ? (
          <div aria-hidden="true" data-chart-placeholder className="min-h-40 rounded-md bg-surface-1" />
        ) : (
          <p role="alert" className="text-sm text-danger">Can't load the chart right now</p>
        )}
      </div>

    </section>
  );
}
