'use client';

/** Info — name, symbol, network, contract (tap to copy), decimals, supply, market cap, holders, created. */

import { shortenAddress, formatUsd, formatCompactNumber, formatCompactUsd } from '@/lib/format';
import { SvgIcon } from '@/components/ui/SvgIcon';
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
  /** Copies the contract address; the caller shows the toast. */
  onCopyContract?: (address: string) => void;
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
  onCopyContract,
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
                <button
                  type="button"
                  aria-label={`Copy contract address ${shortenAddress(tokenId)}`}
                  onClick={() => onCopyContract?.(tokenId)}
                  className="relative inline-flex items-center gap-1.5 rounded-control outline-none before:absolute before:-inset-2 before:content-[''] focus-visible:shadow-focus"
                >
                  <span>{shortenAddress(tokenId)}</span>
                  <SvgIcon name="copy" className="size-icon-sm text-pax-secondary" />
                </button>
              ),
            },
          !isPax && { label: 'Decimals', value: String(tokenDecimals ?? 'Unknown') },
          totalSupply != null && totalSupply > 0 && { label: 'Total supply', value: formatCompactNumber(totalSupply) },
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
