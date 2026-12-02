'use client';

/**
 * Derive the swap **input** token list from the cached portfolio.
 *
 * Includes native PAX always, plus any ERC-20 holding with a non-zero
 * balance. Loading and unavailable portfolios keep only native PAX.
 */

import { useMemo } from 'react';
import { PAX_ICON_URL } from '@/lib/constants';
import { usePortfolioQuery } from '@/lib/queries';
import { SWAP_TOKENS, type SwapToken } from '@/lib/swap';
import { supportedTokenDecimals } from './util';

export function useHeldTokens(address: string | undefined): SwapToken[] {
  return useHeldTokenCatalogue(address).data;
}

export function useHeldTokenCatalogue(address: string | undefined) {
  const portfolioQuery = usePortfolioQuery(address);
  const data = useMemo<SwapToken[]>(() => {
    const portfolio = portfolioQuery.data;
    if (!portfolio) return [SWAP_TOKENS[0]];

    const list: SwapToken[] = [
      {
        symbol: 'PAX',
        name: 'Paxeer',
        address: '',
        decimals: 18,
        isNative: true,
        iconUrl: PAX_ICON_URL,
      },
    ];

    if (portfolio.token_holdings) {
      portfolio.token_holdings.forEach((h) => {
        const decimals = supportedTokenDecimals(h.decimals);
        if (decimals === null) return;
        if (!/^\d+$/.test(h.balance_raw || '0') || !h.contract_address) return;
        const bal = BigInt(h.balance_raw || '0');
        if (bal > BigInt(0)) {
          list.push({
            symbol: h.symbol || '???',
            name: h.name || 'Unknown',
            address: (h.contract_address || '').toLowerCase(),
            decimals,
            iconUrl: h.icon_url || undefined,
          });
        }
      });
    }

    return list;
  }, [portfolioQuery.data]);
  return { ...portfolioQuery, data };
}
