import { useMemo, useState, useEffect, type PropsWithChildren } from "react";
import {
  useAccount,
  useDisconnect,
  useSwitchChain,
} from "@paxeer-network/paxeer-backend/walletRuntime";
import {
  WalletConnectorContext,
  type WalletState,
} from "@paxeer-network/hooks";
import { ChainNamespace } from "@paxeer-network/types";
import { paxeerChain } from "@paxeer-network/paxeer-backend/core/chain";
import type { EvmInitialProps, SolanaInitialProps } from "./types";
import { keptResolvedWallet, walletResolveStarts } from "./resolvedWallet";
import {
  usePaxeer,
  PAXEER_CONNECTOR_ID,
} from "@paxeer-network/paxeer-backend/core/wallet/embedded";
import { walletLabel } from "./walletLabel";
export interface WalletConnectorProviderProps {
  evmInitial?: EvmInitialProps;
  solanaInitial?: SolanaInitialProps;
}
export const WalletConnectorProvider = ({
  children,
}: PropsWithChildren<WalletConnectorProviderProps>) => {
  const auth = usePaxeer();
  const account = useAccount();
  const { disconnectAsync } = useDisconnect();
  const { switchChainAsync, isPending: settingChain } = useSwitchChain();
  const [connecting, setConnecting] = useState(false);
  const [resolved, setResolved] = useState<{
    connector: NonNullable<typeof account.connector>;
    provider: WalletState["provider"];
  } | null>(null);
  useEffect(() => {
    let alive = true;
    const connector = account.connector;
    if (keptResolvedWallet(resolved, account.status, connector) === null) {
      setResolved(null);
    }
    // Keep a resolved provider through reconnects of the same connector.
    // The first provider resolve waits until the account status is connected.
    if (
      walletResolveStarts(resolved, account.status, connector) &&
      typeof connector?.getProvider === "function"
    ) {
      void (async () => {
        try {
          const provider = await connector.getProvider();
          if (
            alive &&
            provider &&
            typeof provider === "object" &&
            "request" in provider &&
            typeof provider.request === "function"
          ) {
            setResolved({
              connector,
              provider: provider as WalletState["provider"],
            });
          }
        } catch {
          // A locked or removed wallet stays disconnected in the native UI.
        }
      })();
    }
    return () => {
      alive = false;
    };
  }, [account.connector, account.status, resolved]);
  const kept = keptResolvedWallet(resolved, account.status, account.connector);
  const provider = kept?.provider ?? null;
  const wallet = useMemo<WalletState | null>(
    () =>
      account.address && provider
        ? {
            label: walletLabel(account.connector?.name, provider),
            icon: "/icons/favicon.svg",
            provider,
            accounts: [{ address: account.address }],
            chains: [
              {
                id: account.chainId ?? paxeerChain.id,
                namespace: ChainNamespace.evm,
              },
            ],
          }
        : null,
    [account.address, account.chainId, account.connector, provider],
  );
  const value = useMemo(
    () => ({
      connect: async (options?: {
        autoSelect?: { disableModals?: boolean };
      }) => {
        // WagmiProvider restores saved connections. SDK silent-restore calls
        // must never open an interactive picker while that work is pending.
        if (options?.autoSelect?.disableModals) return wallet ? [wallet] : [];
        setConnecting(true);
        try {
          return await new Promise<WalletState[]>((resolve, reject) =>
            window.dispatchEvent(
              new CustomEvent("paxeer-network:wallet-picker", {
                detail: { resolve, reject },
              }),
            ),
          );
        } finally {
          setConnecting(false);
        }
      },
      disconnect: async () => {
        const embedded = account.connector?.id === PAXEER_CONNECTOR_ID;
        await disconnectAsync();
        if (embedded) await auth.signOut();
        setResolved(null);
        return [];
      },
      connecting,
      setChain: async ({ chainId }: { chainId: number | string }) => {
        await switchChainAsync({ chainId: Number(chainId) });
        return { success: true };
      },
      chains: [
        {
          id: paxeerChain.id,
          label: paxeerChain.name,
          namespace: ChainNamespace.evm,
          rpcUrl: paxeerChain.rpcUrls.default.http[0],
        },
      ],
      wallet,
      connectedChain: wallet?.chains[0] ?? null,
      settingChain,
      namespace: wallet ? ChainNamespace.evm : null,
    }),
    [connecting, disconnectAsync, switchChainAsync, wallet, settingChain],
  );
  return (
    <WalletConnectorContext.Provider value={value as any}>
      {children}
    </WalletConnectorContext.Provider>
  );
};
