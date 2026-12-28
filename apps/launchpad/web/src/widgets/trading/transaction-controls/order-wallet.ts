import { BatchFailed, RefusedAfterApproval, SpendRefusal, spendReason } from '@/core/wallet-sdk/spend-refusal';
import { dispatchingPayment, pendingApprovalPrompt, STATUS_TIMEOUT_MS, stopApprovalBatch } from '@/core/wallet-sdk/embedded_sdk/embedded/approval-batch';
import { reviewedRequest, type SpendReview } from '@/core/wallet-sdk/embedded_sdk/embedded/spend';
import { actionFailed, grantFailed, orderNotSent, tradeSendError, UnclearTrade } from '../trade-copy';
import { PAXEER_BLOCK_MS } from '@/core/chain-timing';
import { encodeFunctionData, erc20Abi, maxUint256, numberToHex, type Address, type Hex, type WalletClient } from 'viem';

export type OrderCall = { to: Address; data: Hex };

export function approvalCall(token: Address, spender: Address, amount = maxUint256): OrderCall {
  return { to: token, data: encodeFunctionData({ abi: erc20Abi, functionName: 'approve', args: [spender, amount] }) };
}

// The override warms the pool and its storage before the router call.
// Budget cold accesses and a changing pool, plus intrinsic and calldata gas.
export function orderGas(data: Hex, execution?: bigint) {
  const bytes = BigInt((data.length - 2) / 2);
  return 21000n + 16n * bytes + 25000n + ((execution || 300000n) * 3n + 1n) / 2n;
}

export function withOrderGas(call: OrderCall, execution?: bigint) {
  return { ...call, gas: numberToHex(orderGas(call.data, execution)) };
}

export async function batchMode(wallet: WalletClient, account: Address) {
  return (await batchOptions(wallet, account))?.mode ?? false;
}

export async function batchOptions(wallet: WalletClient, account: Address) {
  try {
    const capabilities = await wallet.request({ method: 'wallet_getCapabilities', params: [account, ['0x7d']] });
    const chain = capabilities['0x7d'];
    // Standard EIP-5792 and older Paxeer wallets accept only to/data here.
    const atomic = chain?.atomic;
    if (atomic?.status === 'supported' || atomic?.status === 'ready')
      return { mode: 'atomic', gas: 'perCallGas' in atomic && atomic.perCallGas === true } as const;
    const sequential = chain?.paxeerApprovalThenAction;
    if (sequential?.supported === true)
      return { mode: 'sequential', gas: sequential.perCallGas === true } as const;
  } catch {
    return undefined;
  }
}

// Connector clients already track accountsChanged and chainChanged. Bind both
// fields in the request and never retry a send, even on an ambiguous failure.
export async function sendOrder(wallet: WalletClient, from: Address, call: OrderCall, chainId = 125, purpose?: 'trade', review?: SpendReview) {
  if (wallet.chain?.id !== chainId || wallet.account?.address.toLowerCase() !== from.toLowerCase())
    throw new Error('Wallet or chain changed. Refresh the order.');
  try {
    const tx = { from, ...call, chainId: numberToHex(chainId) };
    if (review) return await reviewedRequest<Hex>(wallet, review, 'eth_sendTransaction', [tx]);
    return await wallet.request({ method: 'eth_sendTransaction', params: [tx] }, { retryCount: 0 });
  } catch (error) {
    throw purpose === 'trade' ? tradeSendError(error) : error;
  }
}

export async function sendAtomic(wallet: WalletClient, from: Address, calls: OrderCall[], submitted?: (id: string) => void, sequential = false, purpose?: 'trade', review?: SpendReview, signal?: AbortSignal) {
  if (sequential && (calls.length !== 2 || !/^0x095ea7b3[0-9a-f]{128}$/i.test(calls[0].data) ||
      calls[1].data.startsWith('0x095ea7b3'))) throw new Error('Expected one spending grant and one action.');
  if (wallet.chain?.id !== 125 || wallet.account?.address.toLowerCase() !== from.toLowerCase())
    throw new Error('Wallet or chain changed. Refresh the order.');
  let id: string;
  // The wallet hasn't returned the id yet. Every hide must be accounted for
  // by this batch's own approval prompt, even if the tab is already back.
  const hiddenDuring = new Set<string | undefined>();
  const visibility = () => {
    if (document.visibilityState === 'hidden') hiddenDuring.add(pendingApprovalPrompt());
  };
  const watching = sequential && typeof document !== 'undefined';
  if (watching) document.addEventListener('visibilitychange', visibility);
  try {
    const batch = { version: '2.0.0', from, chainId: '0x7d', atomicRequired: !sequential, calls } as const;
    if (watching && document.visibilityState === 'hidden') throw new SpendRefusal('Payment cancelled.');
    ({ id } = review
      ? await reviewedRequest<{ id: string }>(wallet, review, 'wallet_sendCalls', [batch])
      : await wallet.request({ method: 'wallet_sendCalls', params: [batch] }, { retryCount: 0 }));
  } catch (error) {
    throw purpose === 'trade' ? tradeSendError(error) : error;
  } finally {
    if (watching) document.removeEventListener('visibilitychange', visibility);
  }
  try {
    if (sequential && (signal?.aborted || [...hiddenDuring].some(prompt => prompt !== id))) stopApprovalBatch(id);
    submitted?.(id);
    return await checkAtomic(wallet, from, id, sequential ? signal : undefined, sequential);
  } catch (error) {
    if (sequential) stopApprovalBatch(id);
    // After an id, a refused status lookup cannot establish that the trade failed.
    if (purpose !== 'trade' || error instanceof BatchFailed) throw error;
    throw new UnclearTrade(error);
  }
}

export { actionFailed, BatchFailed, grantFailed, orderNotSent };
const pendingMessage = 'Batch still pending. Check wallet activity before trying again.';

export async function checkAtomic(wallet: WalletClient, from: Address, id: string, signal?: AbortSignal, sequential = false) {
  if (!sequential) return pollAtomic(wallet, from, id, signal, false);
  const stop = () => stopApprovalBatch(id);
  const visibility = () => { if (document.visibilityState === 'hidden') stop(); };
  signal?.addEventListener('abort', stop);
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', visibility);
  try {
    return await pollAtomic(wallet, from, id, signal, true);
  } catch (error) {
    stop();
    throw error;
  } finally {
    signal?.removeEventListener('abort', stop);
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', visibility);
  }
}

async function pollAtomic(wallet: WalletClient, from: Address, id: string, signal: AbortSignal | undefined, sequential: boolean) {
  const attempts = sequential ? 24 : 6;
  for (let attempt = 0; attempt < attempts; attempt++) {
    signal?.throwIfAborted();
    if (wallet.chain?.id !== 125 || wallet.account?.address.toLowerCase() !== from.toLowerCase())
      throw new Error('Reconnect the original wallet on Paxeer to check this batch.');
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') throw new Error(pendingMessage);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const result = await Promise.race([
      wallet.request({ method: 'wallet_getCallsStatus', params: [id] }, { retryCount: 0 }),
      new Promise<never>((_, reject) => {
        const timeout = () => {
          if (sequential && dispatchingPayment(id)) timer = setTimeout(timeout, STATUS_TIMEOUT_MS);
          else reject(new Error(pendingMessage));
        };
        timer = setTimeout(timeout, STATUS_TIMEOUT_MS);
      }),
    ]).finally(() => clearTimeout(timer)).catch(error => {
      // The embedded wallet can dispatch the second call during this status read.
      const reason = sequential && spendReason(error);
      if (reason instanceof RefusedAfterApproval) throw reason;
      if (reason) throw new RefusedAfterApproval(reason, orderNotSent, error);
      throw error;
    });
    signal?.throwIfAborted();
    if (result.status !== 100) {
      if (Number(result.chainId) !== 125 || result.id !== id) throw new Error('Wallet batch identity mismatch.');
      if (sequential) {
        const receipts = result.receipts ?? [];
        if (result.atomic !== false) throw new Error('Unexpected wallet batch type.');
        if (result.status === 600 && receipts[0]?.status === '0x1')
          throw new BatchFailed(receipts.length === 1 ? orderNotSent : actionFailed);
        if (result.status >= 400) throw new BatchFailed(grantFailed);
        if (result.status === 200 && receipts.length === 2 && receipts.every(r =>
            r.status === '0x1' && /^0x[0-9a-f]{64}$/i.test(r.transactionHash)) &&
            receipts[0].transactionHash !== receipts[1].transactionHash) return receipts[1].transactionHash;
        throw new Error(pendingMessage);
      }
      if (result.status >= 400) throw new BatchFailed('Batch failed. Check wallet activity.', { cause: result });
      const receipt = result.receipts?.at(-1);
      if (result.status === 200 && result.atomic && receipt?.status === '0x1' && /^0x[0-9a-f]{64}$/i.test(receipt.transactionHash))
        return receipt.transactionHash;
      throw new Error(pendingMessage);
    }
    if (attempt + 1 < attempts) await new Promise(resolve => setTimeout(resolve, PAXEER_BLOCK_MS * (sequential ? 1 : Math.min(8, 2 ** attempt))));
  }
  throw new Error(pendingMessage);
}

export interface BatchRecord {
  id: string;
  action: 'buy' | 'sell' | 'swap';
  call: OrderCall;
  sequential?: boolean;
}
export function loadBatch(storage: Pick<Storage, 'getItem'>, key: string, router: Address): BatchRecord | undefined {
  return parseBatch(storage.getItem(key), router);
}

export function parseBatch(raw: string | null, router: Address): BatchRecord | undefined {
  if (!raw) return;
  const batch = JSON.parse(raw);
  if ((batch?.sequential !== undefined && typeof batch.sequential !== 'boolean') || typeof batch?.id !== 'string' || !batch.id || batch.id.length > 4096 ||
      !['buy','sell','swap'].includes(batch.action) || batch.call?.to?.toLowerCase() !== router.toLowerCase() ||
      !/^0x(?:[0-9a-f]{2}){4,4096}$/i.test(batch.call.data)) throw new Error('Corrupt batch storage');
  return batch;
}

// A different tab may have replaced the recovery record while the wallet was open.
export function finishRecovery(storage: Pick<Storage, 'getItem' | 'removeItem'>, key: string, expected?: string | null) {
  const current = storage.getItem(key);
  if (current === null) return;
  if (current !== expected) return 'pending';
  storage.removeItem(key);
}
