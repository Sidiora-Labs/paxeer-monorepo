'use client';

/**
 * Networks and helpers of the receive sheet. The list hook reads the same saved preferences as the network
 * switcher (which does not export its preferences hook), so the switcher file stays unchanged.
 */
import { useEffect, useState } from 'react';
import type { CustodyMode } from '@/domains/shell';
import { RPC_CHANGED_EVENT } from '@/lib/constants';
import { rootNetwork, type Network } from '@/lib/networks';
import { preferencesRepository } from '@/platform/storage/repositories';

/** The root network first, then each saved virtual network once. */
export function receiveNetworks(saved: readonly Network[]): Network[] {
  const list: Network[] = [rootNetwork()];
  for (const network of saved) {
    if (network.kind !== 'virtual') continue;
    if (list.some((entry) => entry.chainId === network.chainId)) continue;
    list.push(network);
  }
  return list;
}

export function useReceiveNetworks(): Network[] {
  const read = () => {
    try {
      return receiveNetworks(preferencesRepository.read().networks);
    } catch {
      return [rootNetwork()];
    }
  };
  const [networks, setNetworks] = useState(read);
  useEffect(() => {
    const refresh = () => setNetworks(read());
    window.addEventListener(RPC_CHANGED_EVENT, refresh);
    window.addEventListener('storage', refresh);
    return () => {
      window.removeEventListener(RPC_CHANGED_EVENT, refresh);
      window.removeEventListener('storage', refresh);
    };
  }, []);
  return networks;
}

export interface CustodyWording {
  custodyEmbedded: string;
  custodyLocal: string;
  custodyInjected: string;
}

/** The wallet kind under the account name; null while the mode is unknown. */
export function custodyLabel(mode: CustodyMode | null, words: CustodyWording): string | null {
  if (mode === 'embedded') return words.custodyEmbedded;
  if (mode === 'local') return words.custodyLocal;
  if (mode === 'injected') return words.custodyInjected;
  return null;
}

/** Copies the address; false when the clipboard refused. */
export async function copyAddress(address: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(address);
    return true;
  } catch {
    return false;
  }
}

/**
 * Shares the plain address through the system sheet. Without one it copies instead. Returns what happened;
 * a share the person dismissed is 'dismissed'.
 */
export async function shareAddress(
  address: string,
  title: string
): Promise<'shared' | 'dismissed' | 'copied' | 'failed'> {
  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try {
      await navigator.share({ title, text: address });
      return 'shared';
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') return 'dismissed';
    }
  }
  return (await copyAddress(address)) ? 'copied' : 'failed';
}

export function resolveReceiveNetwork(
  page: string,
  networks: readonly Network[]
): Network | undefined {
  const match = /^qr\/(\d+)$/.exec(page);
  if (!match) return undefined;
  const chain = Number(match[1]);
  if (!Number.isSafeInteger(chain)) return undefined;
  return networks.find((network) => network.chainId === chain);
}

export function receiveNetworkLogo(network: Network): { symbol: string; token?: { native: true } } {
  return network.kind === 'root'
    ? { symbol: 'PAX', token: { native: true } }
    : { symbol: network.name };
}
