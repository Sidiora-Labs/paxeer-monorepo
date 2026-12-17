'use client';

import { useEffect, useState } from 'react';
import type { Address } from 'viem';
import { getPublicClient } from '@/core/wallet-sdk/client';
import type { SearchEntity } from '@/core/app-foundation/search-client';

/** Offer a profile shortcut only after checking the exact address, including contracts outside the coin index. */
export function useWalletAddress(query: string, coins: SearchEntity[]) {
  const address = /^0x[0-9a-f]{40}$/i.test(query) ? query.toLowerCase() as Address : null;
  const [wallet, setWallet] = useState<Address | null>(null);
  const knownContract = address && coins.some(row =>
    row.token_address?.toLowerCase() === address || row.pool_address?.toLowerCase() === address);
  useEffect(() => {
    setWallet(null);
    if (!address || knownContract) return;
    const controller = new AbortController();
    const { signal } = controller;
    void getPublicClient(undefined, signal).getBytecode({ address, blockTag: 'latest' }).then(code => {
      if (!signal.aborted && !code) setWallet(address);
    }).catch(() => { /* Unknown addresses have no shortcut. */ });
    return () => controller.abort();
  }, [address, knownContract]);
  return !knownContract && wallet === address ? wallet : null;
}
