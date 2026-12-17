'use client';

import { useQuery } from '@tanstack/react-query';
import { dataApiUrl } from '@/core/sdk-config';

/** Public profile rows come from separate portfolio and user services.
 * Load the API's list policy alongside them, once per browser session. */
export function usePublicCoins(owner = false) {
  const { data } = useQuery({
    queryKey: ['public-coin-exclusions'],
    enabled: !owner,
    staleTime: Infinity,
    queryFn: async ({ signal }) => {
      const response = await fetch(dataApiUrl('/v2/public-coin-exclusions'), { signal, credentials: 'omit' });
      if (!response.ok) throw new Error('Public coin list unavailable');
      const addresses: string[] = await response.json();
      return new Set(addresses.map(address => address.toLowerCase()));
    },
  });
  return owner ? null : data;
}

export function visibleCoin(hidden: ReturnType<typeof usePublicCoins>, token: string) {
  return hidden === null || (!!hidden && !hidden.has(token.toLowerCase()));
}
