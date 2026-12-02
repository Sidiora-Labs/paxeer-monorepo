'use client';

/**
 * Token-scoped activity: native transactions for PAX, transfers of the contract otherwise
 * (filtered by the caller), as one row group of 56. Ten rows, then "Show more".
 */

import { useState } from 'react';
import { IconDisc } from '@/components/ui/identity';
import { maskFigure, shortForm } from '@/components/ui/kit-styles';
import { ArrowDownLeft, ArrowUpRight } from 'lucide-react';
import { ActivityRow, ListGroup } from '@/components/ui/rows';
import { StatusBadge } from '@/widgets/transactions/TransactionRow';
import { useTokenDetailWords } from './words';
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
  const words = useTokenDetailWords();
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
          <ListGroup role="list" label={w.activity} className="min-w-0">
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
              const counterparty = sent ? row.toAddress : row.fromAddress;
              return (
                <ActivityRow
                  key={row.hash + index}
                  icon={
                    <span className="relative shrink-0">
                      <IconDisc size={40}>
                        {sent ? (
                          <ArrowUpRight aria-hidden="true" className="size-icon-md" />
                        ) : (
                          <ArrowDownLeft aria-hidden="true" className="size-icon-md" />
                        )}
                      </IconDisc>
                      <StatusBadge
                        kind={row.status === 'done' ? (sent ? 'sent' : 'received') : row.status}
                      />
                    </span>
                  }
                  title={sent ? w.sent : w.received}
                  sub={
                    row.status === 'pending' ? (
                      words.pending
                    ) : row.status === 'failed' ? (
                      words.failed
                    ) : (
                      <span
                        className="font-mono [overflow-wrap:anywhere]"
                        aria-label={counterparty}
                      >
                        {fill(sent ? w.toAddress : w.fromAddress, {
                          address: shortForm(counterparty),
                        })}
                      </span>
                    )
                  }
                  amount={masked ? maskFigure('row') : amount}
                  direction={sent ? 'out' : 'in'}
                  status={row.status}
                  onClick={onTxDetail ? () => onTxDetail(row.hash) : undefined}
                  className="min-w-0 [overflow-wrap:anywhere]"
                />
              );
            })}
          </ListGroup>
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
