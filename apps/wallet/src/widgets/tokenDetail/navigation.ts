import { networkForChainId, type Network } from '@/lib/networks';
import { preferencesRepository } from '@/platform/storage/repositories';

export type TokenActionRoute = { readonly name: 'swap' | 'receive'; readonly token: string };

export function tokenExplorerPath(
  tokenId: string,
  chainId: number | null,
  network: Pick<Network, 'chainId' | 'explorerUrl'> = networkForChainId(
    chainId,
    preferencesRepository.read().networks
  )
): string | null {
  if (chainId === null) return null;
  if (network.chainId !== chainId || !network.explorerUrl) return null;
  if (tokenId === 'pax') return '';
  if (!/^0x[0-9a-f]{40}$/i.test(tokenId)) return null;
  return `/token/${tokenId}`;
}
