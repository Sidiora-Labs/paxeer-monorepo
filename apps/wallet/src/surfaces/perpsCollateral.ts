import {
  PAXEER_CHAIN_ID,
  ethQuantity,
  type ExchangeModule,
  type ModuleProvider,
  type ModuleTransaction,
} from '@sidioralabs/paxeer-wallet';
import { decodeFunctionData, parseAbi } from 'viem';
import { TOKENS } from '@/lib/constants';
import { parseSurfaceAmount, parseSurfaceId } from './useSurface';

export interface PerpsCollateral {
  readonly address: string;
  readonly decimals: number;
  readonly symbol: string;
}

export const PERPS_COLLATERAL_QUERY =
  'query WalletPerpsCollateral { collateralTokens { tokenAddress decimals isActive } }';

const COLLATERAL_CALLS = parseAbi([
  'function openPosition(uint256 marketId, address collateralToken, uint256 collateralAmount, uint256 leverage, bool isLong)',
  'function deposit(address token, uint256 amount)',
  'function withdraw(address token, uint256 amount)',
]);

export function perpsCollateralEndpoint(raw: string | undefined): string | null {
  if (!raw) return null;
  const origin = new URL(raw);
  if (
    !['http:', 'https:'].includes(origin.protocol) ||
    origin.username ||
    origin.password ||
    origin.pathname !== '/' ||
    origin.search ||
    origin.hash
  )
    throw new Error('The perps gateway must be an HTTP origin.');
  return new URL('/graphql', origin).href;
}

export async function readPerpsCollateral(
  endpoint: string | null
): Promise<readonly PerpsCollateral[]> {
  if (!endpoint) throw new Error('Perps collateral configuration is unavailable.');
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ query: PERPS_COLLATERAL_QUERY }),
    cache: 'no-store',
  });
  if (!response.ok) throw new Error('Perps collateral configuration is unavailable.');
  const answer: unknown = await response.json();
  if (
    typeof answer !== 'object' ||
    answer === null ||
    !('data' in answer) ||
    ('errors' in answer && (!Array.isArray(answer.errors) || answer.errors.length > 0))
  )
    throw new Error('Invalid perps collateral configuration.');
  const data = answer.data;
  if (
    typeof data !== 'object' ||
    data === null ||
    !('collateralTokens' in data) ||
    !Array.isArray(data.collateralTokens)
  )
    throw new Error('Invalid perps collateral configuration.');
  const seen = new Set<string>();
  const tokens: PerpsCollateral[] = [];
  for (const token of data.collateralTokens) {
    if (
      typeof token !== 'object' ||
      token === null ||
      typeof token.tokenAddress !== 'string' ||
      !/^0x[0-9a-fA-F]{40}$/.test(token.tokenAddress) ||
      BigInt(token.tokenAddress) === 0n ||
      !Number.isInteger(token.decimals) ||
      token.decimals < 0 ||
      token.decimals > 255 ||
      typeof token.isActive !== 'boolean' ||
      seen.has(token.tokenAddress.toLowerCase())
    )
      throw new Error('Invalid perps collateral configuration.');
    const address = token.tokenAddress.toLowerCase();
    seen.add(address);
    if (!token.isActive) continue;
    const known = Object.values(TOKENS).find((entry) => entry.address?.toLowerCase() === address);
    tokens.push({ address, decimals: token.decimals, symbol: known?.symbol ?? address });
  }
  if (tokens.length === 0) throw new Error('No active perps collateral is available.');
  return tokens;
}

export function requirePerpsCollateral(
  tokens: readonly PerpsCollateral[],
  address: string
): PerpsCollateral {
  const token = tokens.find((entry) => entry.address.toLowerCase() === address.toLowerCase());
  if (!token) throw new Error('Unsupported perps collateral.');
  return token;
}

export function buildPerpsPosition(
  module: ExchangeModule,
  tokens: readonly PerpsCollateral[],
  order: {
    marketId: string;
    collateralToken: string;
    collateralAmount: string;
    leverage: string;
    isLong: boolean;
  }
): { tx: ModuleTransaction; pull: bigint } {
  const token = requirePerpsCollateral(tokens, order.collateralToken);
  const pull = parseSurfaceAmount(order.collateralAmount, token.decimals);
  return {
    tx: module.openPosition({
      marketId: parseSurfaceId(order.marketId),
      collateralToken: token.address,
      collateralAmount: pull,
      leverage: parseSurfaceAmount(order.leverage, 18),
      isLong: order.isLong,
    }),
    pull,
  };
}

export async function perpsCollateralApproval(
  module: ExchangeModule,
  provider: ModuleProvider,
  endpoint: string | null,
  owner: string,
  transaction: ModuleTransaction,
  expected: PerpsCollateral
): Promise<ModuleTransaction | undefined> {
  const call = decodeFunctionData({
    abi: COLLATERAL_CALLS,
    data: transaction.data as `0x${string}`,
  });
  const address = call.functionName === 'openPosition' ? call.args[1] : call.args[0];
  const amount = call.functionName === 'openPosition' ? call.args[2] : call.args[1];
  const token = requirePerpsCollateral(await readPerpsCollateral(endpoint), address);
  if (token.decimals !== expected.decimals || token.address !== expected.address)
    throw new Error('Perps collateral configuration changed; review the amount again.');
  // Bind the configuration to the venue network before any allowance or signature request.
  if ((await ethQuantity(provider, 'eth_chainId')) !== BigInt(PAXEER_CHAIN_ID))
    throw new Error('Perps collateral is unavailable on this network.');
  if (call.functionName === 'withdraw') return undefined;
  return module.approval(owner, token.address, amount);
}

export interface PerpsMarket {
  readonly id: string;
  readonly name: string;
  readonly symbol: string;
  readonly maxLeverage: string;
  readonly enabled: boolean;
}

export interface PerpsAccountItem {
  readonly id: string;
  readonly marketId: string;
  readonly isLong: boolean;
}

export interface PerpsChoices {
  readonly markets: readonly PerpsMarket[];
  readonly positions: readonly PerpsAccountItem[];
  readonly orders: readonly PerpsAccountItem[];
}

export const PERPS_CHOICES_QUERY = `query WalletPerpsChoices($userAddress: String!, $offset: Int!) {
  markets { marketId name symbol maxLeverage enabled }
  positions(userAddress: $userAddress, status: "open", limit: 100, offset: $offset) {
    positionId userAddress marketId isLong status
  }
  orders(userAddress: $userAddress, status: "active", limit: 100, offset: $offset) {
    orderId userAddress marketId isLong status
  }
}`;

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export async function readPerpsChoices(
  endpoint: string | null,
  owner: string
): Promise<PerpsChoices> {
  if (!endpoint) throw new Error('Perps markets are unavailable.');
  const positions: PerpsAccountItem[] = [];
  const orders: PerpsAccountItem[] = [];
  let markets: PerpsMarket[] = [];
  for (let offset = 0; ; offset += 100) {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      cache: 'no-store',
      body: JSON.stringify({
        query: PERPS_CHOICES_QUERY,
        variables: { userAddress: owner.toLowerCase(), offset },
      }),
    });
    if (!response.ok) throw new Error('Perps markets are unavailable.');
    const answer: unknown = await response.json();
    if (
      !record(answer) ||
      ('errors' in answer && (!Array.isArray(answer.errors) || answer.errors.length)) ||
      !record(answer.data)
    )
      throw new Error('Invalid perps markets.');
    const data = answer.data;
    if (
      !Array.isArray(data.markets) ||
      !Array.isArray(data.positions) ||
      !Array.isArray(data.orders)
    )
      throw new Error('Invalid perps markets.');
    const pageMarkets = new Map<string, PerpsMarket>();
    for (const market of data.markets) {
      if (
        !record(market) ||
        !Number.isSafeInteger(market.marketId) ||
        Number(market.marketId) < 0 ||
        typeof market.name !== 'string' ||
        !market.name.trim() ||
        typeof market.symbol !== 'string' ||
        typeof market.maxLeverage !== 'string' ||
        typeof market.enabled !== 'boolean'
      )
        throw new Error('Invalid perps market.');
      const id = String(market.marketId);
      if (pageMarkets.has(id) || parseSurfaceAmount(market.maxLeverage, 18) === 0n)
        throw new Error('Invalid perps market.');
      pageMarkets.set(id, {
        id,
        name: market.name,
        symbol: market.symbol,
        maxLeverage: market.maxLeverage,
        enabled: market.enabled,
      });
    }
    if (offset === 0) markets = [...pageMarkets.values()];
    else if (JSON.stringify(markets) !== JSON.stringify([...pageMarkets.values()]))
      throw new Error('Perps markets changed while reading.');
    const append = (rows: unknown[], target: PerpsAccountItem[], key: string, status: string) => {
      if (rows.length > 100) throw new Error('Invalid perps account page.');
      for (const row of rows) {
        if (
          !record(row) ||
          typeof row[key] !== 'string' ||
          typeof row.userAddress !== 'string' ||
          row.userAddress.toLowerCase() !== owner.toLowerCase() ||
          row.status !== status ||
          typeof row.isLong !== 'boolean' ||
          !Number.isSafeInteger(row.marketId)
        )
          throw new Error('Invalid perps account item.');
        const id = row[key];
        if (typeof id !== 'string') throw new Error('Invalid perps account item.');
        parseSurfaceId(id);
        if (target.some((item) => item.id === id) || !pageMarkets.has(String(row.marketId)))
          throw new Error('Invalid perps account item.');
        target.push({ id, marketId: String(row.marketId), isLong: row.isLong });
      }
    };
    append(data.positions, positions, 'positionId', 'open');
    append(data.orders, orders, 'orderId', 'active');
    if (data.positions.length < 100 && data.orders.length < 100)
      return { markets, positions, orders };
  }
}
