'use client';

// Installs the postMessage EIP-1193 bridge when this app runs inside the
// PaxPort wallet iframe; it must evaluate before the wagmi config so the
// injected connector sees the bridged provider as window.ethereum.
import '@/core/iframe-bridge-init';
import { usePathname } from 'next/navigation';
import { useAccount } from 'wagmi';
import { SpendProvider } from './spend-limits';
import { useMemo, type ReactNode } from 'react';
import { cookieStorage, createConfig, createStorage, http, WagmiProvider, type State } from 'wagmi';
import { injected } from 'wagmi/connectors';
import QueryProvider, { PrincipalCacheBarrier } from './query-provider';
import Web3Provider from './web3-provider';
import ToastProvider from '@/ui/shared/toast-provider';
import { WalletRuntimeProvider } from '@/core/wallet-sdk/runtime';
import {
  resolvePrivateFixtureAuthorityProfileV1,
  RuntimeAuthorityProvider,
  useRuntimeAuthority,
  type PrivateFixtureAuthorityProfileV1,
} from '@/core/runtime-authority';
import { RecoveryAddress } from '@/core/wallet-sdk/account-restore';
import { chainReadClient } from '@/core/chain-reads';
import { TradeExecutionProvider } from '@/widgets/trading/transaction-controls/deployment-context';
import { embeddedWalletEndpoints } from '@/core/backend-origins';
import { getPaxeerWallet, PaxeerProvider, paxeerEmbeddedConnector } from '@/core/wallet-sdk/embedded_sdk/embedded';
import { paxeer } from '@/core/wagmi-config';
import { PRIVATE_FIXTURE_WAGMI_STORAGE_KEY } from '@/core/network/deployment';

export function createPrivateFixtureWagmiStorage() {
  return createStorage({ key: PRIVATE_FIXTURE_WAGMI_STORAGE_KEY, storage: cookieStorage });
}

// A private chain must never ask the production gateway to sign a fixture order.
function localWalletConfigured() {
  const endpoints = embeddedWalletEndpoints();
  return !!endpoints && [endpoints.apiUrl, endpoints.supabaseUrl].every(url =>
    ['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname));
}

export function createPrivateFixtureWagmiConfig(profile: PrivateFixtureAuthorityProfileV1) {
  const wallet = localWalletConfigured() ? getPaxeerWallet() : null;
  const router = profile.roles.Router.address;
  return createConfig({
    chains: [
      {
        ...paxeer,
        rpcUrls: { default: { http: [profile.publicRPC] } },
      },
    ],
    connectors: wallet ? [injected(), paxeerEmbeddedConnector({
      wallet, chainId: profile.chainId, rpcUrl: profile.publicRPC,
      fixtureDeployment: { router, spender: router, usdl: profile.roles.USDL.address },
    })] : [injected()],
    storage: createPrivateFixtureWagmiStorage(),
    client: ({ chain }) => chainReadClient(chain, http(profile.publicRPC, { retryCount: 0 })),
    ssr: true,
  });
}

function PrivateFixtureWeb3Provider({
  profile,
  initialState,
  children,
}: {
  profile: PrivateFixtureAuthorityProfileV1;
  initialState?: State;
  children: ReactNode;
}) {
  const config = useMemo(() => createPrivateFixtureWagmiConfig(profile), [profile]);
  return (
    <WagmiProvider config={config} initialState={initialState}>
      {localWalletConfigured() ? <PaxeerProvider>{children}</PaxeerProvider> : children}
    </WagmiProvider>
  );
}

function RuntimeProviders({ children }: { children: ReactNode }) {
  const { authority } = useRuntimeAuthority();
  const { connector, address, chainId } = useAccount();
  const pathname = usePathname();
  const wallet = connector?.id === 'paxeer-embedded' && address ? getPaxeerWallet() : null;

  return (
    <WalletRuntimeProvider authority={authority?.network}>
      <TradeExecutionProvider deployment={authority?.tradeDeployment}>
        <PrincipalCacheBarrier>
          <ToastProvider />
          <SpendProvider wallet={wallet} scope={pathname + address + connector?.uid + chainId}>{children}</SpendProvider>
        </PrincipalCacheBarrier>
      </TradeExecutionProvider>
    </WalletRuntimeProvider>
  );
}

export default function AppProviders({
  children,
  recoveringWallet,
  wagmiInitialState,
  privateFixtureProfile,
  privateFixtureProfileInput,
}: {
  children: ReactNode;
  recoveringWallet?: string;
  wagmiInitialState?: State;
  privateFixtureProfile?: PrivateFixtureAuthorityProfileV1;
  privateFixtureProfileInput?: string;
}) {
  const configured = useMemo(() => {
    try {
      const profile = resolvePrivateFixtureAuthorityProfileV1({
        privateFixtureProfile,
        privateFixtureProfileInput,
      });
      if (profile === undefined) return {};
      if (typeof window !== 'undefined' && window.location.origin !== profile.applicationOrigin)
        throw new Error('Approved local network origin is unavailable');
      return { profile };
    } catch (error) {
      return {
        error: error instanceof Error ? error.message : 'Approved network input is unavailable',
      };
    }
  }, [privateFixtureProfile, privateFixtureProfileInput]);
  if (configured.error) {
    console.error('[app-providers]', configured.error);
    return (
      <p role="status" className="p-4 text-sm text-text-muted">
        Something went wrong, reload the page
      </p>
    );
  }
  const runtime = (
    <RuntimeAuthorityProvider
      key={
        configured.profile
          ? `${configured.profile.revision.revisionSha256}:${configured.profile.networkSha256}`
          : 'production'
      }
      privateFixtureProfile={configured.profile}
    >
      <RecoveryAddress.Provider value={recoveringWallet}><RuntimeProviders>{children}</RuntimeProviders></RecoveryAddress.Provider>
    </RuntimeAuthorityProvider>
  );
  return (
    <QueryProvider>
      {configured.profile ? (
        <PrivateFixtureWeb3Provider profile={configured.profile} initialState={wagmiInitialState}>
          {runtime}
        </PrivateFixtureWeb3Provider>
      ) : (
        <Web3Provider initialState={wagmiInitialState}>{runtime}</Web3Provider>
      )}
    </QueryProvider>
  );
}
