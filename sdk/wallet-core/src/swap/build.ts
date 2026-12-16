import { ethers } from 'ethers';
import type { SwapTransaction, ReviewedRequest } from './ports.js';
import {
  CONTRACTS,
  TOKENS,
  NATIVE_TOKEN,
  PECOR_ABI,
  PECOR_ROUTER_ABI,
  SIDIORA_ROUTER_ABI,
  ERC20_ABI,
} from './sdk/index.js';
import { vaultApproval } from './sdk/pecor.js';
import { routerApproval } from './sdk/sidiora.js';
import {
  toCentralSwapAddress,
  isSidioraToken,
  VAULT_ADAPTER_ID,
  SIDIORA_ADAPTER_ID,
} from './constants.js';
import { assertQuoteNetwork, getSwapNetwork } from './network.js';
import { confirmSwap } from './recovery.js';
import type { SwapQuote, SwapParams } from './types.js';

export type SwapBuildStaleCause = 'expired' | 'network' | 'account' | 'inputs' | 'nonce' | 'state';

export class SwapBuildStaleError extends Error {
  constructor(
    public override readonly cause: SwapBuildStaleCause,
    public readonly sentTransactions = 0
  ) {
    super(`Swap build is stale: ${cause} (${sentTransactions} transactions sent)`);
    this.name = 'SwapBuildStaleError';
  }
}

export type SwapBuildTransaction = Readonly<
  Required<Pick<SwapTransaction, 'to' | 'data' | 'value' | 'chainId' | 'nonce'>>
>;
export type SwapBuildEntry =
  | { readonly kind: 'swap'; readonly transaction: SwapBuildTransaction }
  | {
      readonly kind: 'approval';
      readonly token: string;
      readonly spender: string;
      readonly amount: bigint;
      readonly unlimited: false;
      readonly transaction: SwapBuildTransaction;
    };

type Frozen<T> = T extends object ? { readonly [K in keyof T]: Frozen<T[K]> } : T;

export interface SwapBuild {
  readonly account: string;
  readonly chainId: number;
  readonly quote: Frozen<SwapQuote>;
  readonly params: Frozen<SwapParams> & { readonly deadline: number };
  readonly minimumOut: bigint;
  readonly transactions: readonly SwapBuildEntry[];
}

type EncodedTransaction = Pick<SwapBuildTransaction, 'to' | 'data' | 'value'>;
type Approval = {
  token: string;
  spender: string;
  amount: bigint;
  unlimited: false;
  requiredAllowance: bigint;
  transaction: EncodedTransaction;
};
const builds = new WeakMap<SwapBuild, { quote: SwapQuote; params: SwapParams }>();

function freeze<T>(value: T): T {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
  return value;
}

function equal(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  if (!left || !right || typeof left !== 'object' || typeof right !== 'object') return false;
  const l = Object.keys(left);
  const r = Object.keys(right);
  return (
    l.length === r.length &&
    l.every(
      (key) =>
        Object.prototype.hasOwnProperty.call(right, key) &&
        equal((left as Record<string, unknown>)[key], (right as Record<string, unknown>)[key])
    )
  );
}

export function assertSwapBuildInputs(
  build: SwapBuild,
  quote: SwapQuote,
  params: SwapParams
): void {
  const inputs = builds.get(build);
  if (
    !inputs ||
    !equal(quote, inputs.quote) ||
    (!equal(params, inputs.params) && !equal(params, build.params))
  ) {
    throw new SwapBuildStaleError('inputs');
  }
}

export function assertSwapBuildNetwork(build: SwapBuild, sentTransactions = 0): void {
  try {
    assertQuoteNetwork(build.quote.network!);
  } catch (error) {
    throw new SwapBuildStaleError(
      error instanceof Error && error.message.includes('expired') ? 'expired' : 'network',
      sentTransactions
    );
  }
}

export async function assertSwapBuildNonce(
  build: SwapBuild,
  nonce: number,
  sentTransactions = 0
): Promise<void> {
  try {
    const pending = await getSwapNetwork().provider.getTransactionCount(build.account, 'pending');
    if (pending !== nonce) throw new SwapBuildStaleError('nonce', sentTransactions);
  } catch (error) {
    if (error instanceof SwapBuildStaleError) throw error;
    throw new SwapBuildStaleError('nonce', sentTransactions);
  }
}

export function v4Approval(tokenAddress: string, amount: bigint): Approval {
  return {
    token: tokenAddress,
    spender: CONTRACTS.PECORRouter,
    amount,
    unlimited: false,
    requiredAllowance: amount,
    transaction: {
      to: tokenAddress as `0x${string}`,
      data: new ethers.Interface(ERC20_ABI).encodeFunctionData('approve', [
        CONTRACTS.PECORRouter,
        amount,
      ]) as `0x${string}`,
      value: 0n,
    },
  };
}

export function swapApproval(quote: SwapQuote): Approval | undefined {
  switch (quote.protocol) {
    case 'pecor':
      return toCentralSwapAddress(quote.tokenIn) === NATIVE_TOKEN.address
        ? undefined
        : vaultApproval(toCentralSwapAddress(quote.tokenIn), BigInt(quote.amountIn));
    case 'sidiora':
      return routerApproval(
        launchpadInQuote(quote, quote.tokenIn) ? quote.tokenIn.address : TOKENS.USDL.address,
        BigInt(quote.amountIn)
      );
    case 'sidiora-multihop':
      return routerApproval(quote.tokenIn.address, BigInt(quote.amountIn));
    case 'pecor-v4-multihop':
      return v4Approval(toCentralSwapAddress(quote.tokenIn), BigInt(quote.amountIn));
  }
}

export function deriveSwapTransaction(quote: SwapQuote, params: SwapParams): EncodedTransaction {
  const amountIn = BigInt(quote.amountIn);
  const minimumOut = (BigInt(quote.amountOut) * BigInt(10000 - params.slippageBps)) / 10000n;
  const deadline = swapDeadline(quote, params);
  let to: string;
  let data: string;
  let value = 0n;
  switch (quote.protocol) {
    case 'pecor': {
      const tokenIn = toCentralSwapAddress(quote.tokenIn);
      const tokenOut = toCentralSwapAddress(quote.tokenOut);
      to = CONTRACTS.PECOR;
      const abi = new ethers.Interface(PECOR_ABI);
      if (tokenIn === NATIVE_TOKEN.address) {
        value = amountIn;
        data = abi.encodeFunctionData('swapExactInNative', [
          tokenOut === NATIVE_TOKEN.address ? NATIVE_TOKEN.wrappedAddress : tokenOut,
          minimumOut,
          deadline,
        ]);
      } else if (tokenOut === NATIVE_TOKEN.address) {
        data = abi.encodeFunctionData('swapExactInToNative', [
          tokenIn,
          amountIn,
          minimumOut,
          deadline,
        ]);
      } else {
        data = abi.encodeFunctionData('swapExactIn', [
          tokenIn,
          tokenOut,
          amountIn,
          minimumOut,
          deadline,
        ]);
      }
      break;
    }
    case 'sidiora': {
      if (!quote.poolAddress) throw new Error('Sidiora quote missing pool address');
      to = CONTRACTS.Router;
      data = new ethers.Interface(SIDIORA_ROUTER_ABI).encodeFunctionData(
        launchpadInQuote(quote, quote.tokenIn) ? 'sell' : 'buy',
        [quote.poolAddress, amountIn, minimumOut, deadline]
      );
      break;
    }
    case 'sidiora-multihop': {
      to = CONTRACTS.Router;
      data = new ethers.Interface(SIDIORA_ROUTER_ABI).encodeFunctionData(
        'swapTokenForToken',
        sidioraMultihopArguments(quote, params)
      );
      break;
    }
    case 'pecor-v4-multihop': {
      to = CONTRACTS.PECORRouter;
      data = new ethers.Interface(PECOR_ROUTER_ABI).encodeFunctionData(
        'swapMultiHop',
        v4MultihopArguments(quote, params)
      );
      break;
    }
    default:
      throw new Error(`Unknown swap protocol: ${quote.protocol}`);
  }
  return { to: to as `0x${string}`, data: data as `0x${string}`, value };
}

async function deriveTransactions(
  quote: SwapQuote,
  params: SwapParams,
  account: string,
  provider: ethers.Provider,
  nonce: number
): Promise<SwapBuildEntry[]> {
  const swap = deriveSwapTransaction(quote, params);
  const approval = swapApproval(quote);
  const entries: SwapBuildEntry[] = [];
  if (approval) {
    const token = new ethers.Contract(approval.token, ERC20_ABI, provider);
    const allowance: bigint = await token.getFunction('allowance')(account, approval.spender);
    if (allowance < approval.requiredAllowance) {
      entries.push({
        kind: 'approval',
        token: approval.token,
        spender: approval.spender,
        amount: approval.amount,
        unlimited: approval.unlimited,
        transaction: { ...approval.transaction, chainId: quote.network!.chainId, nonce },
      });
    }
  }
  entries.push({
    kind: 'swap',
    transaction: { ...swap, chainId: quote.network!.chainId, nonce: nonce + entries.length },
  });
  return entries;
}

export async function buildSwap(
  quote: SwapQuote,
  params: SwapParams,
  account: string
): Promise<SwapBuild> {
  if (!quote.network) throw new Error('Swap build requires a quote network');
  assertQuoteNetwork(quote.network);
  if (!ethers.isAddress(account) || params.recipient.toLowerCase() !== account.toLowerCase())
    throw new Error('Swap recipient does not match the account');
  const inputs = freeze(structuredClone({ quote, params }));
  const confirmed = confirmSwap(inputs.quote, inputs.params, inputs.quote.network!);
  const fixedParams = {
    ...confirmed.params,
    deadline: Math.min(
      confirmed.params.deadline,
      Math.floor(inputs.quote.network!.expiresAt / 1000)
    ),
  };
  const provider = getSwapNetwork().provider;
  if ((await provider.getNetwork()).chainId !== BigInt(inputs.quote.network!.chainId))
    throw new Error('Swap provider chain mismatch');
  const nonce = await provider.getTransactionCount(account, 'pending');
  if (!Number.isSafeInteger(nonce) || nonce < 0 || !Number.isSafeInteger(nonce + 1))
    throw new Error('Invalid swap pending nonce');
  const transactions = await deriveTransactions(
    inputs.quote,
    fixedParams,
    account,
    provider,
    nonce
  );
  assertQuoteNetwork(inputs.quote.network!);
  const build: SwapBuild = freeze({
    account,
    chainId: inputs.quote.network!.chainId,
    quote: inputs.quote,
    params: fixedParams,
    minimumOut: BigInt(confirmed.minimumOut),
    transactions,
  });
  builds.set(build, inputs);
  return build;
}

export function swapReviews(build: SwapBuild): ReviewedRequest[] {
  if (!builds.has(build)) throw new SwapBuildStaleError('inputs');
  return build.transactions.map(({ transaction }) => ({
    kind: 'transaction',
    account: build.account,
    transaction,
  }));
}

export async function validateSwapBuild(signer: ethers.Signer, build: SwapBuild): Promise<void> {
  assertSwapBuildNetwork(build);
  try {
    if ((await signer.getAddress()).toLowerCase() !== build.account.toLowerCase())
      throw new SwapBuildStaleError('account');
  } catch {
    throw new SwapBuildStaleError('account');
  }
  const provider = getSwapNetwork().provider;
  try {
    if (
      !signer.provider ||
      (await signer.provider.getNetwork()).chainId !== BigInt(build.chainId) ||
      (await provider.getNetwork()).chainId !== BigInt(build.chainId)
    )
      throw new SwapBuildStaleError('network');
  } catch {
    throw new SwapBuildStaleError('network');
  }
  const first = build.transactions[0];
  if (!first) throw new SwapBuildStaleError('state');
  const nonce = first.transaction.nonce;
  await assertSwapBuildNonce(build, nonce);
  let current: SwapBuildEntry[];
  try {
    current = await deriveTransactions(build.quote, build.params, build.account, provider, nonce);
  } catch (error) {
    assertSwapBuildNetwork(build);
    if (build.params.deadline <= Math.floor(Date.now() / 1000))
      throw new SwapBuildStaleError('expired');
    throw new SwapBuildStaleError('state');
  }
  if (!equal(current, build.transactions)) throw new SwapBuildStaleError('state');
  assertSwapBuildNetwork(build);
  if (build.params.deadline <= Math.floor(Date.now() / 1000))
    throw new SwapBuildStaleError('expired');
}

type SidioraMultihopArguments = [
  tokenIn: string,
  tokenOut: string,
  amountIn: bigint,
  minAmountOut: bigint,
  deadline: bigint,
];

type SidioraMultihopReturn = [amountOut: bigint, intermediateUsdl: bigint];

export function prepareSidioraMultihop(
  runner: ethers.ContractRunner,
  quote: SwapQuote,
  params: SwapParams
) {
  const router = new ethers.Contract(CONTRACTS.Router, SIDIORA_ROUTER_ABI, runner);
  const method: ethers.ContractMethod<SidioraMultihopArguments, SidioraMultihopReturn> =
    router.getFunction('swapTokenForToken');
  const args = sidioraMultihopArguments(quote, params);
  return { router, method, args };
}

function sidioraMultihopArguments(quote: SwapQuote, params: SwapParams) {
  return [
    quote.tokenIn.address,
    quote.tokenOut.address,
    BigInt(quote.amountIn),
    (BigInt(quote.amountOut) * BigInt(10000 - params.slippageBps)) / 10000n,
    swapDeadline(quote, params),
  ] satisfies SidioraMultihopArguments;
}

type V4Hop = Readonly<{
  tokenIn: string;
  tokenOut: string;
  adapterId: string;
  minAmountOut: bigint;
}>;

type V4MultihopArguments = [
  hops: readonly V4Hop[],
  amountIn: bigint,
  amountOutMin: bigint,
  deadline: bigint,
];

export function prepareV4Multihop(
  runner: ethers.ContractRunner,
  quote: SwapQuote,
  params: SwapParams
) {
  const args = v4MultihopArguments(quote, params);
  const router = new ethers.Contract(CONTRACTS.PECORRouter, PECOR_ROUTER_ABI, runner);
  const method: ethers.ContractMethod<V4MultihopArguments, bigint> =
    router.getFunction('swapMultiHop');
  return { router, method, args };
}

function v4MultihopArguments(quote: SwapQuote, params: SwapParams) {
  const inIsSidiora = launchpadInQuote(quote, quote.tokenIn);
  const outIsSidiora = launchpadInQuote(quote, quote.tokenOut);
  const tokenIn = toCentralSwapAddress(quote.tokenIn);
  const tokenOut = toCentralSwapAddress(quote.tokenOut);
  if (
    quote.protocol !== 'pecor-v4-multihop' ||
    inIsSidiora === outIsSidiora ||
    tokenIn === NATIVE_TOKEN.address ||
    tokenOut === NATIVE_TOKEN.address ||
    tokenIn.toLowerCase() === TOKENS.USDL.address.toLowerCase() ||
    tokenOut.toLowerCase() === TOKENS.USDL.address.toLowerCase()
  ) {
    throw new Error('Invalid V4 multihop route');
  }
  if (
    !Number.isInteger(params.slippageBps) ||
    params.slippageBps < 0 ||
    params.slippageBps >= 10000
  ) {
    throw new Error('Invalid V4 multihop slippage');
  }
  const amountIn = BigInt(quote.amountIn);
  const amountOutMin = (BigInt(quote.amountOut) * BigInt(10000 - params.slippageBps)) / 10000n;
  if (amountIn <= 0n || amountOutMin <= 0n) {
    throw new Error('V4 multihop requires positive input and minimum output');
  }
  const now = Math.floor(Date.now() / 1000);
  const expiry = params.deadline ?? now + 300;
  if (!Number.isSafeInteger(expiry) || expiry <= now) {
    throw new Error('V4 multihop confirmation has expired or has an invalid expiry');
  }
  const hops: readonly [V4Hop, V4Hop] = Object.freeze([
    Object.freeze({
      tokenIn,
      tokenOut: TOKENS.USDL.address,
      adapterId: inIsSidiora ? SIDIORA_ADAPTER_ID : VAULT_ADAPTER_ID,
      minAmountOut: 0n,
    }),
    Object.freeze({
      tokenIn: TOKENS.USDL.address,
      tokenOut,
      adapterId: inIsSidiora ? VAULT_ADAPTER_ID : SIDIORA_ADAPTER_ID,
      minAmountOut: amountOutMin,
    }),
  ]);
  return Object.freeze([
    hops,
    amountIn,
    amountOutMin,
    BigInt(expiry),
  ] satisfies V4MultihopArguments);
}

function launchpadInQuote(quote: SwapQuote, token: SwapQuote['tokenIn']): boolean {
  return quote.network ? isSidioraToken(token) : token.isLaunchpad === true;
}

function swapDeadline(quote: SwapQuote, params: SwapParams): bigint {
  return quote.network
    ? BigInt(
        Math.min(
          params.deadline ?? Math.floor(quote.network.expiresAt / 1000),
          Math.floor(quote.network.expiresAt / 1000)
        )
      )
    : BigInt(Math.floor(Date.now() / 1000) + (params.deadline ?? 300));
}
