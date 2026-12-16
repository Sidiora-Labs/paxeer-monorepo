import { ethers } from 'ethers';
import {
  CONTRACTS,
  NATIVE_TOKEN,
  ERC20_ABI,
  approveVault,
  approveRouter as sidioraApproveRouter,
} from './sdk/index.js';
import { toCentralSwapAddress } from './constants.js';
import type { SwapQuote, SwapParams } from './types.js';
import { assertQuoteNetwork } from './network.js';
import { SwapRecovery } from './recovery.js';
import type { SwapStorage } from './storage.js';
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
} from './build.js';
export { prepareSidioraMultihop, prepareV4Multihop } from './build.js';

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

// ── Approval helper (approves PECORVault for the swap amount) ─────────────────
export async function ensureApproval(
  signer: ethers.Signer,
  tokenAddress: string,
  amountIn: bigint
): Promise<boolean> {
  return approveVault(tokenAddress, signer, amountIn);
}

// ── Execute swap — dispatches by protocol ───────────────────────────────────
//
// Accepts any ethers.Signer so the same SDK drives `EmbeddedSigner`
// (Paxeer-managed, delegates `sendTransaction` to
// connect.paxportwallet.com) and `FundedSigner`. Read calls
// inside this module hit `signer.provider` regardless of custody model.
export async function executeSwap(
  signerOrProvider: ethers.Signer | ethers.Eip1193Provider,
  quote: SwapQuote,
  params: SwapParams,
  options: { storage?: SwapStorage; build?: SwapBuild } = {}
): Promise<SwapResult> {
  const signer =
    'request' in signerOrProvider
      ? await new ethers.BrowserProvider(signerOrProvider).getSigner()
      : signerOrProvider;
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
  return awaitSwapReceipt(await signer.sendTransaction(transaction), recovery);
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
  await sidioraApproveRouter(approval.token, signer, approval.amount);
  await beforeSwapSubmission(quote, recovery);
  return awaitSwapReceipt(await signer.sendTransaction(transaction), recovery);
}

// ── Sidiora token-to-token multihop ────────────────────────────────────────────

async function executeSidioraMultihop(
  signer: ethers.Signer,
  quote: SwapQuote,
  params: SwapParams,
  recovery?: SwapRecovery
): Promise<SwapResult> {
  const transaction = deriveSwapTransaction(quote, params);
  await sidioraApproveRouter(quote.tokenIn.address, signer, BigInt(quote.amountIn));
  await beforeSwapSubmission(quote, recovery);
  const tx = await signer.sendTransaction(transaction);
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
  const allowance: bigint = await token.getFunction('allowance')(owner, CONTRACTS.PECORRouter);
  if (allowance < amountIn) {
    await awaitSwapReceipt(
      await token.getFunction('approve')(
        ...token.interface.decodeFunctionData('approve', approval.transaction.data)
      )
    );
  }
  if (BigInt(Math.floor(Date.now() / 1000)) > expiry) {
    throw new Error('V4 multihop confirmation expired during approval');
  }
  await beforeSwapSubmission(quote, recovery);
  return awaitSwapReceipt(await signer.sendTransaction(transaction), recovery);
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
        return await awaitSwapReceipt(tx, recovery);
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
