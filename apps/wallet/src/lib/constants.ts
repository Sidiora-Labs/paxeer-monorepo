import { TOKENS as SWAP_SDK_TOKENS } from '@/lib/swap/sdk/addresses';
import { preferencesRepository } from '../platform/storage/repositories';
import { networkForChainId } from './networks';

export function walletApiUrl(base: string, path = ''): string {
  const input = path ? `${base.replace(/\/+$/, '')}/${path.replace(/^\/+/, '')}` : base;
  const suffixAt = input.search(/[?#]/);
  const pathname = suffixAt === -1 ? input : input.slice(0, suffixAt);
  const suffix = suffixAt === -1 ? '' : input.slice(suffixAt);
  return `${pathname.replace(/\/+$/, '')}/${suffix}`;
}

const WALLET_API_BASE = '/wallet/api/wallet';

export const PAXEER_CONFIG = {
  rpcUrl: process.env.NEXT_PUBLIC_PAXEER_RPC_URL ?? '',
  chainId: Number(process.env.NEXT_PUBLIC_CHAIN_ID) || 125,
  explorerBase: 'https://paxscan.io',
  // Same-origin proxy paths. The Next route handler at
  // `/wallet/api/wallet/[...path]` forwards to BLOCKSCOUT_UPSTREAM_BASE on the
  // server. Keeping these as relative paths means no upstream host ever
  // ships in the client bundle, and Capacitor + PWA share one origin.
  paxscanApi: WALLET_API_BASE,
  // Cutover: the proxy upstream (BLOCKSCOUT_UPSTREAM_BASE) now points at the
  // first-party paxeer-indexer read API, which serves the Blockscout v2
  // contract at /api/v2 and the wallet BFF (portfolio/holdings/balance,
  // market, candles, ws/stream) at /api/v1. The deprecated Sidiora
  // portfolio/spot bases use the same-origin proxy so every legacy
  // caller also lands on the indexer.
  portfolioApiBase: WALLET_API_BASE,
  blockscoutApiBase: WALLET_API_BASE,
  /** @deprecated Use blockscoutApiBase — kept for callers that hit /api/v2 directly */
  indexerApiBase: `${WALLET_API_BASE}/api/v2`,
  spotApiBase: WALLET_API_BASE,
  sessionTimeoutMs: 15 * 60 * 1000,
  encryptionTimeoutMs: 30 * 60 * 1000,
} as const;

/**
 * Return the saved active virtual network's RPC URL, then the user's
 * valid customRpc, otherwise the environment-backed default.
 *
 * Client-only — reads from the preferencesRepository.  Server routes
 * should keep using PAXEER_CONFIG.rpcUrl directly because the server
 * has no access to browser localStorage.
 */
export function getActiveRpcUrl(): string {
  // Guard: this function is called from client code only.
  // On the server (SSR / API routes), fall through to the default.
  if (typeof window === 'undefined') return PAXEER_CONFIG.rpcUrl;
  try {
    const preferences = preferencesRepository.read();
    const active = networkForChainId(preferences.activeChainId, preferences.networks);
    if (active.kind === 'virtual') return active.rpcUrl;
    const custom = preferences.customRpc;
    if (custom && typeof custom === 'string') {
      const parsed = new URL(custom);
      if (parsed.protocol === 'https:' && !parsed.username && !parsed.password) {
        return parsed.toString();
      }
    }
  } catch {
    // Corrupt or missing preference — fall through.
  }
  return PAXEER_CONFIG.rpcUrl;
}

export const RPC_CHANGED_EVENT = 'paxport:rpc-changed';

export interface RpcValidationResult {
  url: string;
  chainId: number;
  latencyMs: number;
}

export async function validateRpcEndpoint(input: string): Promise<RpcValidationResult> {
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    throw new Error('Enter a valid RPC URL.');
  }
  if (url.protocol !== 'https:' || url.username || url.password) {
    throw new Error('RPC endpoints must use HTTPS and cannot contain credentials.');
  }
  const startedAt = performance.now();
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 'paxport-rpc-check',
      method: 'eth_chainId',
      params: [],
    }),
    signal: AbortSignal.timeout(10_000),
    cache: 'no-store',
  });
  if (!response.ok) {
    throw new Error(`RPC returned HTTP ${response.status}.`);
  }
  const payload = (await response.json()) as {
    jsonrpc?: unknown;
    id?: unknown;
    result?: unknown;
    error?: { message?: unknown };
  };
  if (payload.error) {
    throw new Error(
      typeof payload.error.message === 'string'
        ? payload.error.message
        : 'RPC rejected the chain check.'
    );
  }
  if (
    payload.jsonrpc !== '2.0' ||
    payload.id !== 'paxport-rpc-check' ||
    typeof payload.result !== 'string' ||
    !/^0x[0-9a-f]+$/i.test(payload.result)
  ) {
    throw new Error('RPC returned an invalid eth_chainId response.');
  }
  const chainId = Number.parseInt(payload.result, 16);
  if (chainId !== PAXEER_CONFIG.chainId) {
    throw new Error(
      `RPC is connected to chain ${chainId}; PaxPort requires chain ${PAXEER_CONFIG.chainId}.`
    );
  }
  return {
    url: url.toString(),
    chainId,
    latencyMs: Math.max(0, Math.round(performance.now() - startedAt)),
  };
}

export function announceRpcChanged(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event(RPC_CHANGED_EVENT));
  }
}

export const PAX_ICON_URL =
  'https://raw.githubusercontent.com/Paxeer-Network/Paxeer-Network-Brand-Kit/refs/heads/main/PaxeerNetworkInvertedsymbol.png';

export const TOKENS: Record<
  string,
  {
    symbol: string;
    name: string;
    decimals: number;
    native?: boolean;
    address?: string;
    isStablecoin?: boolean;
  }
> = {
  PAX: { symbol: 'PAX', name: 'Paxeer', decimals: 18, native: true },
  USDC: {
    symbol: 'USDC',
    name: 'USD Coin',
    decimals: 6,
    address: SWAP_SDK_TOKENS.USDC.address,
    isStablecoin: true,
  },
  USDT: {
    symbol: 'USDT',
    name: 'Tether USD',
    decimals: 6,
    address: SWAP_SDK_TOKENS.USDT.address,
    isStablecoin: true,
  },
  USDL: {
    symbol: 'USDL',
    name: 'Liquidity USD',
    decimals: 6,
    address: SWAP_SDK_TOKENS.USDL.address,
    isStablecoin: true,
  },
  WPAX9: {
    symbol: 'WPAX9',
    name: 'Wrapped PAX',
    decimals: 18,
    address: SWAP_SDK_TOKENS.WPAX9.address,
  },
  SID: { ...SWAP_SDK_TOKENS.SID },
  MTX: {
    symbol: 'MTX',
    name: 'Matrix  Token',
    decimals: 6,
    address: process.env.NEXT_PUBLIC_MTX || '0x471368EF4E11c6f8647e6743031Dfc346cB8A99c',
  },
  PAXIE: {
    symbol: 'PAXIE',
    name: 'Paxie',
    decimals: 6,
    address: process.env.NEXT_PUBLIC_PAXIE || '0x21AEd826Df2e4dd3dE3B29b7347a7aCF61F19b21',
  },
  FLIP: {
    symbol: 'FLIP',
    name: 'CoinFlip',
    decimals: 6,
    address: process.env.NEXT_PUBLIC_FLIP || '0xEB5272560d247Df28646abB17E9A42737eEa0092',
  },
  MISFITZ: {
    symbol: 'MISFITZ',
    name: 'Misfitz',
    decimals: 6,
    address: process.env.NEXT_PUBLIC_MISFITZ || '0xA87aF44F951598B7298668aC2A65D2943fA6B87B',
  },
  AGGIE: {
    symbol: 'AGGIE',
    name: 'Aggie Finance',
    decimals: 6,
    address: process.env.NEXT_PUBLIC_AGGIE || '0x3583567817921070a5d1665da55e2B40881D5593',
  },
};
