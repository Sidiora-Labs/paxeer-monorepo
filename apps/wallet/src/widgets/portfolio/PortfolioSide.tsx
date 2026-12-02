'use client';

/**
 * Desktop side column of the Wallet tab: the value chart card and the recent activity card
 * (five rows of 52, "View all" to Activity).
 *
 * The wallet reads no value history of the portfolio yet, so the chart card shows its
 * unknown form at the plot's final height (a data need, not drawn from guesses).
 */

import { useMemo } from 'react';
import { useWallet } from '@/providers/WalletProvider';
import { shortenAddress } from '@/lib/format';
import { PAXEER_CONFIG } from '@/lib/constants';
import { IconDisc } from '@/components/ui/identity';
import { maskFigure } from '@/components/ui/kit-styles';
import { ArrowDownLeft, ArrowUpRight } from 'lucide-react';
import { cn } from '@/lib/cn';
import { useTokenDetailHistoryQuery, type TokenDetailHistoryRow } from '@/widgets/tokenDetail/detailQueries';
import { signedAmount, tokenAmount } from './figures';
import { GhostPill, RegionMessage, SkeletonRows } from './states';
import { fill, usePortfolioWords } from './words';

const RECENT_ROWS = 5;
// Plot height: the blueprint's 220 has no size token yet (needs file); the 160 plot token stands in.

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

export function ValueChartCard() {
  const w = usePortfolioWords();
  return (
    <section aria-label={w.valueTitle} className="rounded-card bg-pax-card p-4">
      <h2 className="text-title font-semibold text-pax-strong">{w.valueTitle}</h2>
      <div data-region-state="unknown" className="mt-2 flex h-plot items-center justify-center rounded-inset bg-pax-container-high">
        <p className="px-4 text-center text-subhead text-pax-secondary">{w.valueHistoryNone}</p>
      </div>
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
