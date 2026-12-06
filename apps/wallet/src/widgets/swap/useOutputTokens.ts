'use client';

/**
 * Swap **output** token list — paxscan top tokens + launchpad tokens, merged
 * with the static SWAP_TOKENS fallback. Native PAX is always first.
 *
 * Cached by TanStack Query so navigating away and back doesn't refetch.
 */

import { useScopedQuery } from '@/lib/queries/scope';
import { SWAP_FORM_WORDS } from './swapButtonState';
import { PAX_ICON_URL } from '@/lib/constants';
import { fetchTopTokens } from '@/lib/api';
import {
  fetchLaunchpadTokens,
  getCachedLaunchpadTokens,
  SWAP_TOKENS,
  type SwapToken,
} from '@/lib/swap';
import { paxscanToSwapToken, supportedTokenDecimals } from './util';

const QUERY_KEY = ['swapOutputTokens'] as const;
const LIST_TTL = 60 * 60_000; // must match hlpmm-v2.ts LIST_TTL

interface OutputCatalogue {
  tokens: SwapToken[];
  warning: Error | null;
}

async function loadOutputTokens(): Promise<OutputCatalogue> {
  const [top, launchpad] = await Promise.allSettled([fetchTopTokens(), fetchLaunchpadTokens()]);
  const incomplete =
    top.status === 'rejected' ||
    launchpad.status === 'rejected' ||
    (launchpad.status === 'fulfilled' && !launchpad.value.discovery.complete);
  return {
    tokens: mergeOutputTokens(
      top.status === 'fulfilled'
        ? top.value.map(paxscanToSwapToken).filter((token): token is SwapToken => token !== null)
        : [],
      launchpad.status === 'fulfilled' ? launchpad.value : []
    ),
    warning: incomplete ? new Error(SWAP_FORM_WORDS.moreTokensFailed) : null,
  };
}

export function mergeOutputTokens(catalogue: SwapToken[], launchpad: SwapToken[]): SwapToken[] {
  const seen = new Set<string>(['native']);
  const merged: SwapToken[] = [
    {
      symbol: 'PAX',
      name: 'Paxeer',
      address: '',
      decimals: 18,
      isNative: true,
      iconUrl: PAX_ICON_URL,
    },
  ];
  for (const t of [...catalogue, ...launchpad, ...SWAP_TOKENS]) {
    const key = t.isNative ? 'native' : t.address.toLowerCase();
    if (!seen.has(key) && supportedTokenDecimals(t.decimals) !== null) {
      seen.add(key);
      merged.push(t);
    }
  }
  return merged;
}

export function useOutputTokenCatalogue(enabled = true) {
  const query = useScopedQuery<OutputCatalogue>({
    queryKey: QUERY_KEY,
    queryFn: loadOutputTokens,
    enabled,
    staleTime: LIST_TTL,
    gcTime: Infinity,
    refetchOnMount: 'always',
    refetchOnWindowFocus: false,
    refetchOnReconnect: true,
    initialData: () => ({
      tokens: mergeOutputTokens([], getCachedLaunchpadTokens()?.tokens ?? []),
      warning: null,
    }),
    initialDataUpdatedAt: () => getCachedLaunchpadTokens()?.updatedAt ?? 0,
  });
  const error = query.error ?? query.data?.warning ?? null;
  return {
    ...query,
    data: query.data?.tokens ?? mergeOutputTokens([], []),
    error,
    isError: !!error,
  };
}

export function useOutputTokens(): SwapToken[] {
  return useOutputTokenCatalogue().data;
}
