import {
  decodeEventLog, decodeFunctionResult, encodeFunctionData, parseAbi,
  type Address, type Hex, type PublicClient, type TransactionReceipt,
} from 'viem';
import { minimumOutput } from '../trading/transaction-controls/domain';
import { address, raw } from './creation-domain';
import type { LaunchDeployment } from './creation-adapters';
import type { CreationDraftV2 } from './creation-storage';

const abi = parseAbi([
  'function createMarket(string,string,uint8,address) returns (address,address,uint256)',
  'function createMarketFor(address,string,string,uint8,address) returns (address,address,uint256)',
  'function multicall(bytes[]) returns (bytes[])',
  'function buy(address,uint256,uint256,uint256) returns (uint256)',
  'event Buy(address indexed pool,address indexed buyer,uint256 usdlIn,uint256 tokensOut)',
  'function virtualTokenDefault() view returns (uint256)',
  'function virtualUsdlDefault() view returns (uint256)',
  'function minFeeBps() view returns (uint256)',
  'function maxFeeBps() view returns (uint256)',
  'function baseFeeBps() view returns (uint256)',
  'function feeDecayRate() view returns (uint256)',
]);

export interface LaunchBuy {
  pool: Address;
  token: Address;
  output: string;
  deadline: number;
}

export function buyMinimum(buy: LaunchBuy) {
  const minimum = minimumOutput(raw(buy.output), 100);
  if (minimum <= 0n) throw new Error('Quote has no safe minimum output.');
  return minimum;
}

export function launchData(create: Hex, amount: string, buy?: LaunchBuy) {
  if (!buy) return create;
  const purchase = encodeFunctionData({
    abi, functionName: 'buy',
    args: [buy.pool, raw(amount), buyMinimum(buy), BigInt(buy.deadline)],
  });
  return encodeFunctionData({ abi, functionName: 'multicall', args: [[create, purchase]] });
}

// With zero allowance the router cannot pull the fee in eth_call. Preview
// the same factory entry as the router, using the creator's current nonce.
// At age zero FeeLib has no volatility or concentration contribution.
export async function previewBuy(
  client: PublicClient, deployment: LaunchDeployment, draft: CreationDraftV2,
  args: readonly [string, string, number, Address], blockNumber: bigint,
): Promise<LaunchBuy> {
  const config = (functionName: 'virtualTokenDefault' | 'virtualUsdlDefault' | 'baseFeeBps' | 'minFeeBps' | 'maxFeeBps' | 'feeDecayRate') =>
    client.readContract({ address: deployment.protocolConfig as Address, abi, functionName, blockNumber });
  const [{ result: [token, pool] }, tokens, usdl, base, min, max, decay] = await Promise.all([
    client.simulateContract({
      account: deployment.router as Address, address: deployment.factory as Address,
      abi, functionName: 'createMarketFor', args: [draft.creator as Address, ...args], blockNumber,
    }),
    config('virtualTokenDefault'), config('virtualUsdlDefault'), config('baseFeeBps'),
    config('minFeeBps'), config('maxFeeBps'), config('feeDecayRate'),
  ]);
  if (!tokens || !usdl || min > max || max >= 10000n) throw new Error('Invalid initial pool configuration.');
  const bps = base + decay > max ? max : base + decay < min ? min : base + decay;
  const input = raw(draft.firstBuyRaw);
  const net = input - input * bps / 10000n;
  const buy = {
    pool: address(pool) as Address, token: address(token) as Address,
    output: String(tokens * net / (usdl + net)), deadline: Math.floor(Date.now() / 1000) + 360,
  };
  buyMinimum(buy);
  return Object.freeze(buy);
}

export async function simulateLaunch(
  client: PublicClient, router: Address, creator: Address, data: Hex, buy: LaunchBuy,
) {
  const result = await client.call({ account: creator, to: router, data });
  if (!result.data) throw new Error('Missing launch simulation.');
  const [creation, purchase] = decodeFunctionResult({ abi, functionName: 'multicall', data: result.data });
  const [token, pool] = decodeFunctionResult({ abi, functionName: 'createMarket', data: creation });
  const output = decodeFunctionResult({ abi, functionName: 'buy', data: purchase });
  if (address(token) !== buy.token || address(pool) !== buy.pool || output < buyMinimum(buy))
    throw new Error('Initial purchase simulation changed.');
}

export function verifyLaunchBuy(
  receipt: Pick<TransactionReceipt, 'transactionHash' | 'blockHash' | 'logs'>,
  router: string, draft: CreationDraftV2, buy: LaunchBuy,
) {
  const fills = receipt.logs.flatMap(log => {
    if (address(log.address) !== address(router) || log.transactionHash !== receipt.transactionHash ||
        log.blockHash !== receipt.blockHash || log.removed) return [];
    try {
      return [decodeEventLog({ abi, eventName: 'Buy', topics: log.topics, data: log.data, strict: true }).args];
    } catch { return []; }
  });
  if (fills.length !== 1 || address(fills[0].pool) !== buy.pool ||
      address(fills[0].buyer) !== address(draft.creator) ||
      fills[0].usdlIn !== raw(draft.firstBuyRaw) || fills[0].tokensOut < buyMinimum(buy))
    throw new Error('First purchase proof unavailable. Check the original transaction.');
  return fills[0].tokensOut;
}
