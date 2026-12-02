'use client';

/** Info — name, symbol, network, contract (tap to copy), decimals, supply, market cap, holders, created. */

import { shortenAddress, formatUsd, formatCompactNumber, formatCompactUsd } from '@/lib/format';
import { CopyButton } from '@/components/ui/controls';
import { tokenDetailWords as words } from './words';
import { Facts } from './Facts';
import { DetailSection } from './Section';

export interface InfoCardProps {
  isPax: boolean;
  tokenId: string;
  tokenName: string;
  tokenSymbol: string;
  tokenDecimals: number | null;
  totalSupply: number | null;
  marketCap: number;
  holderCount: number;
  createdAt: number | null;
}

export function InfoCard({
  isPax,
  tokenId,
  tokenName,
  tokenSymbol,
  tokenDecimals,
  totalSupply,
  marketCap,
  holderCount,
  createdAt,
}: InfoCardProps) {
  return (
    <DetailSection title="Info">
      <Facts
        facts={[
          { label: 'Name', value: tokenName },
          { label: 'Symbol', value: tokenSymbol },
          { label: 'Network', value: 'Paxeer' },
          !isPax &&
            Boolean(tokenId) && {
              label: 'Contract',
              value: (
                <span className="inline-flex min-w-0 flex-wrap items-center justify-end gap-1">
                  <span className="font-mono" aria-label={tokenId}>
                    {shortenAddress(tokenId)}
                  </span>
                  <CopyButton value={tokenId} label={words.copyContract} glyph={16} />
                </span>
              ),
            },
          !isPax && { label: 'Decimals', value: String(tokenDecimals ?? 'Unknown') },
          totalSupply != null &&
            totalSupply > 0 && { label: 'Total supply', value: formatCompactNumber(totalSupply) },
          marketCap > 0 && {
            label: 'Market cap',
            value: marketCap >= 1000 ? formatCompactUsd(marketCap) : formatUsd(marketCap),
          },
          holderCount > 0 && { label: 'Holders', value: holderCount.toLocaleString() },
          Boolean(createdAt) && {
            label: 'Created',
            value: new Date((createdAt ?? 0) * 1000).toLocaleDateString('en-GB', {
              day: 'numeric',
              month: 'short',
              year: 'numeric',
            }),
          },
        ]}
      />
    </DetailSection>
  );
}
