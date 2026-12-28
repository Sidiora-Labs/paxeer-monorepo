/**
 * Viem client helpers — wagmi-backed.
 *
 * Public client: standalone singleton (for read calls against Paxeer RPC).
 * Wallet client: fetched from wagmi on demand (injected provider signs).
 */
import { createPublicClient, http } from "viem";
import type { PublicClient, WalletClient } from "viem";
import {
  getWalletClient as wagmiGetWalletClient,
  getAccount,
} from "wagmi/actions";
import { paxeerChain } from "@paxeer-network/paxeer-backend/core/chain";
import { wagmiConfig } from "@paxeer-network/paxeer-backend/core/wagmi";
import {
  buildPaxeerSubmissionTransport,
  buildPaxeerTransport,
  getPaxeerRpcUrls,
  withGasEstimates,
} from "@paxeer-network/paxeer-backend/core/rpc";

let publicClientSingleton: PublicClient | null = null;
let submissionClientSingleton: PublicClient | null = null;
let endpointClients: readonly PublicClient[] | undefined;
let preflightEndpointClients: readonly PublicClient[] | undefined;

export function getPublicClient(): PublicClient {
  if (!publicClientSingleton) {
    // F-10: share the fallback transport between wagmi and the
    // standalone public client so reads and writes hit the same
    // healthy nodes. A single bad endpoint takes down only the
    // request that landed on it, not the whole UI.
    publicClientSingleton = createPublicClient({
      chain: paxeerChain,
      transport: withGasEstimates(buildPaxeerTransport()),
    });
  }
  return publicClientSingleton;
}

/** One client per endpoint, to find one that has reached a block the ranked first has not. */
export function getEndpointClients(): readonly PublicClient[] {
  endpointClients ??= getPaxeerRpcUrls().map((url) =>
    createPublicClient({
      chain: paxeerChain,
      transport: http(url, { timeout: 3_000, retryCount: 0 }),
    }),
  );
  return endpointClients;
}

/** Clients for the pinned write recheck. Keep this budget separate from reads. */
export function getPreflightEndpointClients(): readonly PublicClient[] {
  preflightEndpointClients ??= getPaxeerRpcUrls().map((url) =>
    createPublicClient({
      chain: paxeerChain,
      transport: withGasEstimates(
        http(url, { timeout: 8_000, retryCount: 0 }),
        [url],
      ),
    }),
  );
  return preflightEndpointClients;
}

/**
 * A write preflight client. RPC nodes can need several seconds to estimate
 * gas, so writes get a longer single-attempt budget while ordinary reads keep
 * their short timeout and endpoint failover.
 */
export function getSubmissionClient(): PublicClient {
  if (!submissionClientSingleton) {
    submissionClientSingleton = createPublicClient({
      chain: paxeerChain,
      transport: buildPaxeerSubmissionTransport(),
    });
  }
  return submissionClientSingleton;
}

/**
 * Get the wallet client from wagmi's injected provider.
 */
export async function getWalletClient(): Promise<WalletClient | null> {
  try {
    const client = await wagmiGetWalletClient(wagmiConfig);
    return client ?? null;
  } catch (err) {
    // Wallet not connected is the normal sad path; surface as warn so
    // it shows up in production sinks but doesn't page anyone.
    const msg = err instanceof Error ? err.message : String(err);
    console.warn("[viem:clients] getWalletClient failed:", msg);
    return null;
  }
}

/**
 * Get the connected account address without needing a wallet client.
 */
export function getConnectedAddress(): `0x${string}` | null {
  try {
    const acct = getAccount(wagmiConfig);
    return acct?.address ?? null;
  } catch {
    return null;
  }
}

/**
 * Get the connected account address from the wallet client.
 */
export async function getWalletAccount(): Promise<`0x${string}` | null> {
  const client = await getWalletClient();
  if (!client?.account) return null;
  return client.account.address;
}
