import { readTransport } from './read-transport';
import { EXPLORER_BASE } from '@/core/explorer';
import { chainReadClient } from '@/core/chain-reads';
import { http, fallback, createConfig, createStorage, cookieStorage, type CreateConnectorFn } from 'wagmi';
import { type Chain } from 'viem';
import { injected, walletConnect } from 'wagmi/connectors';
import { getPaxeerRpcUrl, getPaxeerRpcUrls } from '@/core/rpc';
import { walletConnectProjectId } from '@/core/backend-origins';
import { getPaxeerWallet, paxeerEmbeddedConnector } from '@/core/wallet-sdk/embedded_sdk/embedded';
import { BRAND_ICONS, PRODUCT_NAME } from '@/core/brand';

export { getPaxeerRpcUrl };

/** Origin this deployment is served from; used for wallet pairing metadata. */
export const CANONICAL_ORIGIN = (process.env.NEXT_PUBLIC_CANONICAL_ORIGIN || 'https://launchpad.paxeer.app').replace(/\/+$/, '');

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
    default: { name: 'Paxscan', url: EXPLORER_BASE },
  },
} as const satisfies Chain;

export const appMetadata = {
  name: PRODUCT_NAME,
  description: 'Token launchpad on Paxeer Network',
  url: CANONICAL_ORIGIN,
  icons: [`${CANONICAL_ORIGIN}${BRAND_ICONS.app512}`],
} as const;

/** Set only when a WalletConnect project id is configured for this deployment. */
export const walletConnectConfigured = walletConnectProjectId() !== null;

/**
 * Set only when the Paxeer Embedded Wallet is configured for this deployment
 * (NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY present). The connector is created in
 * the browser only: the SDK singleton holds a Supabase session, which does not
 * exist on the server, and wagmi state is restored from cookies regardless of
 * the connector list.
 */
export const embeddedWalletConfigured =
  typeof window !== 'undefined' &&
  Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY);

function createConnectors(rpcUrl: string): CreateConnectorFn[] {
  const list: CreateConnectorFn[] = [];
  const embedded = typeof window !== 'undefined' ? getPaxeerWallet() : null;
  if (embedded) {
    list.push(paxeerEmbeddedConnector({ wallet: embedded, chainId: paxeer.id, rpcUrl }));
  }
  list.push(injected());
  // The CSP allows the WalletConnect hosts exactly when this id is set (core/backend-origins.ts).
  const wcProjectId = walletConnectProjectId();
  if (wcProjectId) {
    list.push(walletConnect({ projectId: wcProjectId, metadata: { ...appMetadata, icons: [...appMetadata.icons] } }));
  }
  return list;
}

/** Builds a fresh wagmi config. Callers should use {@link getWagmiConfig}. */
export function createWagmiConfig() {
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
  return createConfig({
    chains: [paxeer],
    connectors: createConnectors(primaryRpcUrl),
    multiInjectedProviderDiscovery: true,
    storage: createStorage({ storage: cookieStorage }),
    client: ({ chain }) => chainReadClient(chain, readTransport(transports, primaryRpcUrl, fallbackRpcUrl)),
    ssr: true,
  });
}

export type AppWagmiConfig = ReturnType<typeof createWagmiConfig>;

let browserConfig: AppWagmiConfig | undefined;

/**
 * The wagmi config for the current render.
 *
 * In the browser there is exactly one config for the page's lifetime, shared by
 * every provider. On the server a fresh config is returned on every call: a
 * wagmi config is a mutable store, and WagmiProvider's <Hydrate> writes the
 * request's cookie state into it during render. A module-level config would
 * carry one visitor's connected account into every later request that has no
 * wagmi cookie, so the server would render the connected branches while the
 * browser renders the disconnected ones (React error #418), and it would leak
 * that visitor's account into other people's pages.
 */
export function getWagmiConfig(): AppWagmiConfig {
  if (typeof window === 'undefined') return createWagmiConfig();
  browserConfig ??= createWagmiConfig();
  return browserConfig;
}
