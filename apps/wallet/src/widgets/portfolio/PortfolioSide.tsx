'use client';

import { useMemo, useState } from 'react';
import { useWallet } from '@/providers/WalletProvider';
import { shortenAddress } from '@/lib/format';
import { PAXEER_CONFIG } from '@/lib/constants';
import { IconDisc } from '@/components/ui/identity';
import { maskFigure } from '@/components/ui/kit-styles';
import { ArrowDownLeft, ArrowUpRight } from 'lucide-react';
import { cn } from '@/lib/cn';
import {
  useTokenDetailHistoryQuery,
  type TokenDetailHistoryRow,
} from '@/widgets/tokenDetail/detailQueries';
import { signedAmount, tokenAmount } from './figures';
import { GhostPill, RegionMessage, SkeletonRows } from './states';
import { fill, usePortfolioWords } from './words';
import { usePortfolioValueQuery } from '@/lib/queries/portfolioValue';
import type { PortfolioValueRange } from '@/lib/api';
import { SegmentedControl } from '@/components/ui/primitives';
import { PriceChart } from '@/widgets/tokenDetail/PriceChart';

const RECENT_ROWS = 5;

function relativeTime(timestamp: string | null, locale?: string): string {
  if (!timestamp) return '';
  const then = Date.parse(timestamp);
  if (!Number.isFinite(then)) return '';
  const seconds = Math.round((then - Date.now()) / 1000);
  const format = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
  const steps: ReadonlyArray<readonly [Intl.RelativeTimeFormatUnit, number]> = [
    ['day', 86400],
    ['hour', 3600],
    ['minute', 60],
  ];
  for (const [unit, size] of steps) {
    if (Math.abs(seconds) >= size) return format.format(Math.round(seconds / size), unit);
  }
  return format.format(0, 'minute');
}

export function ValueChartCard({ address }: { address?: string }) {
  const w = usePortfolioWords();
  const [range, setRange] = useState<PortfolioValueRange>('30d');
  const history = usePortfolioValueQuery(address, range);
  const points =
    history.data?.points.map((point) => ({ time: point.timestamp, price: point.value })) ?? [];
  const state = history.isPending
    ? 'loading'
    : history.isError
      ? 'error'
      : points.length === 0
        ? 'empty'
        : 'ready';
  return (
    <section aria-label={w.valueTitle} className="min-w-0 rounded-card bg-pax-card p-4">
      <h2 className="text-title font-semibold text-pax-strong">{w.valueTitle}</h2>
      <div data-region-state={state} className="mt-2">
        {state === 'error' ? (
          <RegionMessage
            className="min-h-plot-desktop-narrow"
            tone="unavailable"
            text={w.historyFailed}
            action={{ label: w.tryAgain, onPress: () => void history.refetch() }}
          />
        ) : state === 'empty' ? (
          <RegionMessage className="min-h-plot-desktop-narrow" text={w.historyEmpty} />
        ) : (
          <PriceChart
            className="h-plot-desktop-narrow"
            points={points}
            loading={state === 'loading'}
            positive={points.length < 2 || points[points.length - 1].price >= points[0].price}
            label={history.data?.source === 'native' ? w.nativeHistory : w.valueTitle}
          />
        )}
      </div>
      {history.data?.source === 'native' && (
        <p className="mt-2 text-footnote text-pax-secondary">{w.nativeHistory}</p>
      )}
      <SegmentedControl
        label={w.historyRange}
        value={range}
        onChange={setRange}
        size="sm"
        className="mt-4 [&_button]:whitespace-nowrap"
        options={[
          { value: '1d', label: w.rangeDay },
          { value: '7d', label: w.rangeWeek },
          { value: '30d', label: w.rangeMonth },
          { value: '1y', label: w.rangeYear },
          { value: 'all', label: w.rangeAll },
        ]}
      />
    </section>
  );
}

export function RecentActivityCard({
  address,
  masked,
  onViewAll,
  onTxDetail,
}: {
  address?: string;
  masked: boolean;
  onViewAll: () => void;
  onTxDetail?: (hash: string) => void;
}) {
  const w = usePortfolioWords();
  const { chainId } = useWallet();
  const history = useTokenDetailHistoryQuery(address, chainId);
  const rows = useMemo<TokenDetailHistoryRow[]>(() => {
    const all = [...(history.data?.transactions ?? []), ...(history.data?.transfers ?? [])];
    return all
      .sort((a, b) => (Date.parse(b.timestamp ?? '') || 0) - (Date.parse(a.timestamp ?? '') || 0))
      .slice(0, RECENT_ROWS);
  }, [history.data]);
  const own = (address ?? '').toLowerCase();
  // The history source answers for the root chain only.
  const unavailable = chainId !== PAXEER_CONFIG.chainId || history.isError;

  return (
    <section aria-label={w.recentActivity} className="rounded-card bg-pax-card py-4">
      <div className="flex h-control-sm items-center justify-between px-4">
        <h2 className="text-title font-semibold text-pax-strong">{w.recentActivity}</h2>
        <GhostPill onClick={onViewAll}>{w.viewAll}</GhostPill>
      </div>
      <div className="mt-2">
        {unavailable ? (
          <RegionMessage
            tone="unavailable"
            text={w.activityFailed}
            action={{ label: w.tryAgain, onPress: () => void history.refetch() }}
          />
        ) : history.isPending ? (
          <SkeletonRows count={3} icon={32} />
        ) : rows.length === 0 ? (
          <RegionMessage text={w.noActivity} />
        ) : (
          <ul>
            {rows.map((row, index) => {
              const sent = row.fromAddress.toLowerCase() === own;
              const amount =
                row.decimals === null
                  ? fill(w.unknownAmount, { symbol: row.symbol })
                  : signedAmount(sent, tokenAmount(row.amountRaw, row.decimals), row.symbol);
              return (
                <li key={row.hash + index}>
                  <button
                    type="button"
                    onClick={() => onTxDetail?.(row.hash)}
                    className="flex h-row-settings w-full items-center gap-3 px-4 text-start outline-none transition-colors duration-fast hover:bg-pax-state-hover focus-visible:shadow-focus-inset"
                  >
                    <IconDisc size={40} className="size-icon-32">
                      {sent ? (
                        <ArrowUpRight aria-hidden="true" className="size-icon-sm" />
                      ) : (
                        <ArrowDownLeft aria-hidden="true" className="size-icon-sm" />
                      )}
                    </IconDisc>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-subhead font-medium text-pax-primary">
                        {sent ? w.sent : w.received}
                      </span>
                      <span className="flex min-w-0 text-footnote text-pax-secondary">
                        <span className="truncate">
                          {shortenAddress(sent ? row.toAddress : row.fromAddress)}
                        </span>
                        {row.timestamp && (
                          <span className="shrink-0 whitespace-pre">{` · ${relativeTime(row.timestamp)}`}</span>
                        )}
                      </span>
                    </span>
                    <span
                      className={cn(
                        'shrink-0 text-subhead tabular-nums',
                        sent ? 'text-pax-primary' : 'text-pax-success'
                      )}
                    >
                      {masked ? maskFigure('row') : amount}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}
