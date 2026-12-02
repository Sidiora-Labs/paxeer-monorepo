'use client';

/**
 * Token-scoped activity: native transactions for PAX, transfers of the contract otherwise
 * (filtered by the caller), as one row group of 56. Ten rows, then "Show more".
 */

import { useState } from 'react';
import { shortenAddress } from '@/lib/format';
import { IconDisc } from '@/components/ui/identity';
import { maskFigure } from '@/components/ui/kit-styles';
import { ArrowDownLeft, ArrowUpRight } from 'lucide-react';
import { cn } from '@/lib/cn';
import { signedAmount, tokenAmount } from '@/widgets/portfolio/figures';
import { useBalanceMasked } from '@/widgets/portfolio/balanceMask';
import { GhostPill, RegionMessage, SkeletonRows } from '@/widgets/portfolio/states';
import { fill, usePortfolioWords } from '@/widgets/portfolio/words';
import type { TokenDetailHistoryRow } from './detailQueries';
import { DetailSection } from './Section';

const VISIBLE_ROWS = 10;

export interface ActivityFeedProps {
  rows: TokenDetailHistoryRow[];
  walletAddress: string;
  loading: boolean;
  unavailable?: boolean;
  onTxDetail?: (hash: string) => void;
}

export function ActivityFeed({
  rows,
  walletAddress,
  loading,
  unavailable,
  onTxDetail,
}: ActivityFeedProps) {
  const w = usePortfolioWords();
  const masked = useBalanceMasked();
  const [expanded, setExpanded] = useState(false);
  const addr = walletAddress.toLowerCase();
  const shown = expanded ? rows : rows.slice(0, VISIBLE_ROWS);
  return (
    <DetailSection title={w.activity}>
      {unavailable ? (
        <RegionMessage text={w.activityUnavailable} />
      ) : loading ? (
        <div className="-mx-4">
          <SkeletonRows count={3} />
        </div>
      ) : rows.length === 0 ? (
        <RegionMessage text={w.noActivity} />
      ) : (
        <>
          <ul className="-mx-4">
            {shown.map((row, index) => {
              const sent = row.fromAddress.toLowerCase() === addr;
              const amount =
                row.decimals === null ? (
                  <span className="text-pax-tertiary">
                    {fill(w.unknownAmount, { symbol: row.symbol })}
                  </span>
                ) : (
                  signedAmount(sent, tokenAmount(row.amountRaw, row.decimals), row.symbol)
                );
              return (
                <li key={row.hash + index}>
                  <button
                    type="button"
                    onClick={() => onTxDetail?.(row.hash)}
                    className="flex min-h-row w-full items-center gap-3 ps-4 text-start outline-none transition-colors duration-fast hover:bg-pax-state-hover active:bg-pax-state-pressed focus-visible:shadow-focus-inset"
                  >
                    <IconDisc size={40}>
                      {sent ? (
                        <ArrowUpRight aria-hidden="true" className="size-icon-md" />
                      ) : (
                        <ArrowDownLeft aria-hidden="true" className="size-icon-md" />
                      )}
                    </IconDisc>
                    <span
                      className={cn(
                        'flex min-w-0 flex-1 flex-wrap items-center gap-3 self-stretch py-2 pe-4',
                        index > 0 && 'shadow-[inset_0_1px_0_var(--color-border-separator)]'
                      )}
                    >
                      <span className="min-w-0 flex-1 basis-24">
                        <span className="block break-words text-body font-medium text-pax-primary">
                          {sent ? w.sent : w.received}
                        </span>
                        <span className="block break-words text-footnote text-pax-secondary">
                          {fill(sent ? w.toAddress : w.fromAddress, {
                            address: shortenAddress(sent ? row.toAddress : row.fromAddress),
                          })}
                        </span>
                      </span>
                      <span
                        className={cn(
                          'min-w-0 max-w-full break-words text-end text-subhead tabular-nums [overflow-wrap:anywhere]',
                          sent ? 'text-pax-primary' : 'text-pax-success'
                        )}
                      >
                        {masked ? maskFigure('row') : amount}
                      </span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
          {rows.length > VISIBLE_ROWS && (
            <div className="flex justify-center">
              <GhostPill aria-expanded={expanded} onClick={() => setExpanded((open) => !open)}>
                {expanded ? w.showLess : w.showMore}
              </GhostPill>
            </div>
          )}
        </>
      )}
    </DetailSection>
  );
}
