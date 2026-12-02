'use client';

/** Info — name, symbol, network, contract (tap to copy), decimals, supply, market cap, holders, created. */

import { formatUsd, formatCompactUsd } from '@/lib/format';
import { shortForm } from '@/components/ui/kit-styles';
import { formatCompactNumber, formatDate, formatNumber } from '@/lib/locale/formatters';
import { CopyButton } from '@/components/ui/controls';
import { useTokenDetailWords, useTokenDetailLocale } from './words';
import { Facts } from './Facts';
import { DetailSection } from './Section';

export interface InfoCardProps {
  isPax: boolean;
  tokenId: string;
  tokenName: string;
  tokenSymbol: string;
  networkName: string | null;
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
  networkName,
  tokenDecimals,
  totalSupply,
  marketCap,
  holderCount,
  createdAt,
}: InfoCardProps) {
  const words = useTokenDetailWords();
  const locale = useTokenDetailLocale();
  return (
    <DetailSection title={words.info}>
      <Facts
        facts={[
          { label: words.name, value: tokenName },
          { label: words.symbol, value: tokenSymbol },
          { label: words.network, value: networkName ?? '—' },
          !isPax &&
            Boolean(tokenId) && {
              label: words.contract,
              value: (
                <span className="inline-flex min-w-0 flex-wrap items-center justify-end gap-1">
                  <span className="font-mono" aria-label={tokenId}>
                    {shortForm(tokenId)}
                  </span>
                  <CopyButton value={tokenId} label={words.copyContract} glyph={16} />
                </span>
              ),
            },
          !isPax && {
            label: words.decimals,
            value: tokenDecimals === null ? words.unknown : formatNumber(tokenDecimals, locale),
          },
          totalSupply != null &&
            totalSupply > 0 && {
              label: words.totalSupply,
              value: formatCompactNumber(totalSupply, locale),
            },
          marketCap > 0 && {
            label: words.marketCap,
            value: marketCap >= 1000 ? formatCompactUsd(marketCap) : formatUsd(marketCap),
          },
          holderCount > 0 && { label: words.holders, value: formatNumber(holderCount, locale) },
          Boolean(createdAt) && {
            label: words.created,
            value: formatDate((createdAt ?? 0) * 1000, locale, { timeStyle: 'short' }),
          },
        ]}
      />
    </DetailSection>
  );
}
