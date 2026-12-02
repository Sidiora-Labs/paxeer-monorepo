'use client';

/**
 * Token visibility filter state, persisted to localStorage.
 *
 * Two filters compose: a global "hide dust under $1" toggle and a per-token
 * visibility map. Both survive page reloads. Apply via `applyFilters` against
 * the raw holdings array.
 */

import { useCallback, useLayoutEffect, useState } from 'react';
import { useWalletState } from '@/providers/WalletProvider';
import { selectStorageAccount } from '@/platform/storage/registry';
import { portfolioFiltersRepository } from '@/platform/storage/repositories';

const DUST_THRESHOLD_USD = 1;

export interface TokenFiltersState {
  hideDust: boolean;
  hiddenTokens: Set<string>;
  toggleHideDust: () => void;
  toggleTokenVisibility: (address: string) => void;
  applyFilters: <T extends { contract_address?: string; value_usd?: string | number | null }>(
    holdings: T[]
  ) => T[];
}

export function useTokenFilters(): TokenFiltersState {
  const { activeAccount } = useWalletState();
  const address = activeAccount?.address.toLowerCase() ?? null;
  const read = () => ({ address, value: portfolioFiltersRepository.read(address) });
  const [stored, setStored] = useState(read);
  const current = stored.address === address ? stored : read();
  const { hideDust } = current.value;
  const hiddenTokens = new Set(current.value.hiddenTokens);

  useLayoutEffect(() => {
    selectStorageAccount(address);
    setStored({ address, value: portfolioFiltersRepository.read(address) });
  }, [address]);

  const toggleHideDust = useCallback(() => {
    const value = portfolioFiltersRepository.update(
      (current) => ({
        ...current,
        hideDust: !current.hideDust,
      }),
      address
    );
    setStored({ address, value });
  }, [address]);

  const toggleTokenVisibility = useCallback(
    (tokenAddress: string) => {
      const token = tokenAddress.toLowerCase();
      const value = portfolioFiltersRepository.update((current) => {
        const next = new Set(current.hiddenTokens);
        if (next.has(token)) next.delete(token);
        else next.add(token);
        return { ...current, hiddenTokens: [...next] };
      }, address);
      setStored({ address, value });
    },
    [address]
  );

  const applyFilters = useCallback(
    <T extends { contract_address?: string; value_usd?: string | number | null }>(
      holdings: T[]
    ): T[] => {
      return holdings.filter((h) => {
        const addr = (h.contract_address || '').toLowerCase();
        if (hiddenTokens.has(addr)) return false;
        if (hideDust) {
          const val = h.value_usd != null ? Number(h.value_usd) : null;
          if (val !== null && Number.isFinite(val) && val < DUST_THRESHOLD_USD && val >= 0)
            return false;
        }
        return true;
      });
    },
    [hideDust, hiddenTokens]
  );

  return { hideDust, hiddenTokens, toggleHideDust, toggleTokenVisibility, applyFilters };
}
