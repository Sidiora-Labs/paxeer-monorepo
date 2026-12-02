import { ethers } from 'ethers';
import {
  CONTRACTS,
  NATIVE_TOKEN,
  MAX_UINT256,
  PECOR_ABI,
  SIDIORA_ROUTER_ABI,
  PECOR_ROUTER_ABI,
  ERC20_ABI,
  approveVault,
  approveRouter as sidioraApproveRouter,
} from '@/lib/swap/sdk';
import { toCentralSwapAddress } from './constants';
import type { SwapQuote, SwapParams } from './types';
import { assertQuoteNetwork, getSwapNetwork } from './network';
import { SwapRecovery } from './recovery';
import type { SwapStorage } from './storage';
import {
  assertSwapBuildInputs,
  assertSwapBuildNetwork,
  assertSwapBuildNonce,
  validateSwapBuild,
  deriveSwapTransaction,
  swapApproval,
  v4Approval,
  prepareV4Multihop,
  SwapBuildStaleError,
  type SwapBuild,
} from './build';
export { prepareSidioraMultihop, prepareV4Multihop } from './build';

export interface SwapResult {
  hash: string;
  receipt: ethers.TransactionReceipt;
}

export class SwapRevertedError extends Error {
  constructor(public readonly receipt: ethers.TransactionReceipt) {
    super(`Swap transaction reverted: ${receipt.hash}`);
    this.name = 'SwapRevertedError';
  }
}

function swapResult(receipt: ethers.TransactionReceipt): SwapResult {
  if (receipt.status === 0) throw new SwapRevertedError(receipt);
  return { hash: receipt.hash, receipt };
}

async function awaitSwapReceipt(
  tx: ethers.TransactionResponse,
  recovery?: SwapRecovery
): Promise<SwapResult> {
  recovery?.submitted(tx.hash);
  const receipt = await tx.wait();
  if (!receipt) throw new Error(`Swap transaction has no receipt: ${tx.hash}`);
  if (recovery) await recovery.reconcile();
  return swapResult(receipt);
}

// ── Approval helper (approves PECORRouter for ERC20 swaps) ─────────────────
export async function ensureApproval(
  signer: ethers.Signer,
  tokenAddress: string
): Promise<boolean> {
  return approveVault(tokenAddress, signer, MAX_UINT256);
}

// ── Execute swap — dispatches by protocol ───────────────────────────────────
//
// Accepts any ethers.Signer so the same SDK drives `EmbeddedSigner`
// (Paxeer-managed, delegates `sendTransaction` to
// connect.paxportwallet.com) and `FundedSigner`. Read calls
// inside this module hit `signer.provider` regardless of custody model.
export async function executeSwap(
  signer: ethers.Signer,
  quote: SwapQuote,
  params: SwapParams,
  options: { storage?: SwapStorage; build?: SwapBuild } = {}
): Promise<SwapResult> {
  if (options.build !== undefined) {
    assertSwapBuildInputs(options.build, quote, params);
    await validateSwapBuild(signer, options.build);
    return executeBuiltSwap(signer, options.build, options.storage);
  }
  let recovery: SwapRecovery | undefined;
  if (quote.network) {
    assertQuoteNetwork(quote.network);
    const wallet = await signer.getAddress();
    if (
      wallet.toLowerCase() !== params.recipient.toLowerCase() ||
      !signer.provider ||
      signer.provider !== getSwapNetwork().provider ||
      (await signer.provider.getNetwork()).chainId !== BigInt(quote.network.chainId)
    ) {
      throw new Error('Swap signer does not match the confirmed wallet and chain');
    }
    recovery = new SwapRecovery(wallet, quote.network, options.storage);
    const confirmed = recovery.begin(quote, params);
    quote = confirmed.quote;
    params = confirmed.params;
  }
  try {
    switch (quote.protocol) {
      case 'pecor':
        return await executePecorSwap(signer, quote, params, recovery);
      case 'sidiora':
        return await executeSidioraSwap(signer, quote, params, recovery);
      case 'sidiora-multihop':
        return await executeSidioraMultihop(signer, quote, params, recovery);
      case 'pecor-v4-multihop':
        return await executeV4Multihop(signer, quote, params, recovery);
      default:
        throw new Error(`Unknown swap protocol: ${(quote as SwapQuote).protocol}`);
    }
  } catch (error) {
    if (ethers.isError(error, 'CALL_EXCEPTION') && error.receipt?.status === 0) {
      throw new SwapRevertedError(error.receipt);
    }
    throw error;
  }
}

// ── PECOR V3 ─────────────────────────────────────────────────────────────────

async function executePecorSwap(
  signer: ethers.Signer,
  quote: SwapQuote,
  params: SwapParams,
  recovery?: SwapRecovery
): Promise<SwapResult> {
  const transaction = deriveSwapTransaction(quote, params);
  const tokenIn = toCentralSwapAddress(quote.tokenIn);
  if (tokenIn !== NATIVE_TOKEN.address) await approveVault(tokenIn, signer, BigInt(quote.amountIn));
  await beforeSwapSubmission(quote, recovery);
  return awaitSwapReceipt(await sendSwapTransaction(signer, quote, transaction), recovery);
}

// ── Sidiora direct buy/sell ───────────────────────────────────────────────

async function executeSidioraSwap(
  signer: ethers.Signer,
  quote: SwapQuote,
  params: SwapParams,
  recovery?: SwapRecovery
): Promise<SwapResult> {
  const transaction = deriveSwapTransaction(quote, params);
  const approval = swapApproval(quote)!;
  await sidioraApproveRouter(approval.token, signer);
  await beforeSwapSubmission(quote, recovery);
  return awaitSwapReceipt(await sendSwapTransaction(signer, quote, transaction), recovery);
}

// ── Sidiora token-to-token multihop ────────────────────────────────────────────

async function executeSidioraMultihop(
  signer: ethers.Signer,
  quote: SwapQuote,
  params: SwapParams,
  recovery?: SwapRecovery
): Promise<SwapResult> {
  const transaction = deriveSwapTransaction(quote, params);
  await sidioraApproveRouter(quote.tokenIn.address, signer);
  await beforeSwapSubmission(quote, recovery);
  const tx = await sendSwapTransaction(signer, quote, transaction);
  return awaitSwapReceipt(tx, recovery);
}

// ── Atomic Sidiora ↔ PECOR swap via the USDL bridge ────────────────────────

async function executeV4Multihop(
  signer: ethers.Signer,
  quote: SwapQuote,
  params: SwapParams,
  recovery?: SwapRecovery
): Promise<SwapResult> {
  const { args } = prepareV4Multihop(signer, quote, params);
  const transaction = deriveSwapTransaction(quote, params);
  const [hops, amountIn, , expiry] = args;
  const approval = v4Approval(hops[0].tokenIn, amountIn);
  const token = new ethers.Contract(approval.token, ERC20_ABI, signer);
  const owner = await signer.getAddress();
  const allowance: bigint = await token.allowance(owner, CONTRACTS.PECORRouter);
  if (allowance < amountIn) {
    await awaitSwapReceipt(
      await token.approve(
        ...token.interface.decodeFunctionData('approve', approval.transaction.data)
      )
    );
  }
  if (BigInt(Math.floor(Date.now() / 1000)) > expiry) {
    throw new Error('V4 multihop confirmation expired during approval');
  }
  await beforeSwapSubmission(quote, recovery);
  return awaitSwapReceipt(await sendSwapTransaction(signer, quote, transaction), recovery);
}

function swapAbi(quote: SwapQuote): ethers.InterfaceAbi {
  return quote.protocol === 'pecor'
    ? PECOR_ABI
    : quote.protocol === 'pecor-v4-multihop'
      ? PECOR_ROUTER_ABI
      : SIDIORA_ROUTER_ABI;
}

async function sendSwapTransaction(
  signer: ethers.Signer,
  quote: SwapQuote,
  transaction: ReturnType<typeof deriveSwapTransaction>
): Promise<ethers.ContractTransactionResponse> {
  const contract = new ethers.Contract(transaction.to, swapAbi(quote), signer);
  const call = contract.interface.parseTransaction(transaction)!;
  const method = contract.getFunction(call.fragment);
  return transaction.value === 0n
    ? method.send(...call.args.toArray(true))
    : method.send(...call.args.toArray(true), { value: transaction.value });
}

async function beforeSwapSubmission(quote: SwapQuote, recovery?: SwapRecovery): Promise<void> {
  if (quote.network) assertQuoteNetwork(quote.network);
  recovery?.submitting();
}

async function executeBuiltSwap(
  signer: ethers.Signer,
  build: SwapBuild,
  storage?: SwapStorage
): Promise<SwapResult> {
  assertSwapBuildNetwork(build);
  const recovery = new SwapRecovery(build.account, build.quote.network!, storage);
  recovery.begin(build.quote, build.params);
  let sent = 0;
  try {
    for (const entry of build.transactions) {
      if (entry.kind === 'swap') {
        assertSwapBuildNetwork(build, sent);
        if (sent > 0) {
          await assertSwapBuildNonce(build, entry.transaction.nonce, sent);
          assertSwapBuildNetwork(build, sent);
        }
        if (build.params.deadline <= Math.floor(Date.now() / 1000))
          throw new SwapBuildStaleError('expired', sent);
        await beforeSwapSubmission(build.quote, recovery);
      }
      const tx = await signer.sendTransaction({ ...entry.transaction });
      sent++;
      if (entry.kind === 'swap') {
        const result = await awaitSwapReceipt(tx, recovery);
        return {
          hash: result.hash,
          receipt: new ethers.ContractTransactionReceipt(
            new ethers.Interface(swapAbi(build.quote)),
            signer.provider!,
            result.receipt
          ),
        };
      }
      const receipt = await tx.wait();
      if (!receipt) throw new Error(`Approval transaction has no receipt: ${tx.hash}`);
      if (receipt.status === 0) throw new SwapRevertedError(receipt);
    }
  } catch (error) {
    if (ethers.isError(error, 'CALL_EXCEPTION') && error.receipt?.status === 0)
      throw new SwapRevertedError(error.receipt);
    throw error;
  }
  throw new Error('Swap build contains no swap transaction');
}
