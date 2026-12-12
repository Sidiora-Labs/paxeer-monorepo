import { createConfig, http, fallback } from 'wagmi';
import type { Chain } from 'viem';
import { chainReadClient } from './chain-reads';
import { getPaxeerRpcUrl, getPaxeerRpcUrls } from './rpc';

export const paxeer = {
  id: 125,
  name: 'Paxeer Network',
  nativeCurrency: { name: 'PAX', symbol: 'PAX', decimals: 18 },
  rpcUrls: {
    default: {
      get http() {
        return [getPaxeerRpcUrl()] as const;
      },
    },
  },
  blockExplorers: {
    default: { name: 'Paxscan', url: 'https://paxscan.paxeer.app' },
  },
} as const satisfies Chain;

export function readConfig() {
  const [primaryRpcUrl, fallbackRpcUrl] = getPaxeerRpcUrls();
  const primaryRpc = http(primaryRpcUrl, {
    retryCount: 0,
  });
  const transports = fallbackRpcUrl
    ? fallback(
        [primaryRpc, http(fallbackRpcUrl, { retryCount: 0 })],
        { retryCount: 1 },
      )
    : primaryRpc;
  return { chains: [paxeer] as const, ssr: true as const,
    client: () => chainReadClient(paxeer, transports) };
}

// Public quotes need the same chain transport without connector discovery,
// persisted account state or any writes to the returning user's wagmi cookie.
export function createReadConfig() {
  return createConfig({ ...readConfig(), storage: null, multiInjectedProviderDiscovery: false });
}
