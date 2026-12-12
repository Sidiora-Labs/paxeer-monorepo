import { PAXEER_BLOCK_MS } from '@/core/chain-timing';
import { encodeFunctionData, erc20Abi, maxUint256, numberToHex, type Address, type Hex, type WalletClient } from 'viem';

export type OrderCall = { to: Address; data: Hex };

export function approvalCall(token: Address, spender: Address, amount = maxUint256): OrderCall {
  return { to: token, data: encodeFunctionData({ abi: erc20Abi, functionName: 'approve', args: [spender, amount] }) };
}

export async function supportsAtomic(wallet: WalletClient, account: Address) {
  try {
    const capabilities = await wallet.request({ method: 'wallet_getCapabilities', params: [account, ['0x7d']] });
    const status = capabilities['0x7d']?.atomic?.status;
    return status === 'supported' || status === 'ready';
  } catch {
    return false;
  }
}

// Connector clients already track accountsChanged and chainChanged. Bind both
// fields in the request and never retry a send, even on an ambiguous failure.
export async function sendOrder(wallet: WalletClient, from: Address, call: OrderCall, chainId = 125) {
  if (wallet.chain?.id !== chainId || wallet.account?.address.toLowerCase() !== from.toLowerCase())
    throw new Error('Wallet or chain changed. Refresh the order.');
  return wallet.request({ method: 'eth_sendTransaction', params: [{ from, ...call, chainId: numberToHex(chainId) }] }, { retryCount: 0 });
}

export async function sendAtomic(wallet: WalletClient, from: Address, calls: OrderCall[], submitted?: (id: string) => void) {
  if (wallet.chain?.id !== 125 || wallet.account?.address.toLowerCase() !== from.toLowerCase())
    throw new Error('Wallet or chain changed. Refresh the order.');
  const { id } = await wallet.request({ method: 'wallet_sendCalls', params: [{
    version: '2.0.0', from, chainId: '0x7d', atomicRequired: true, calls,
  }] }, { retryCount: 0 });
  submitted?.(id);
  return checkAtomic(wallet, from, id);
}

export class BatchFailed extends Error {}
const pendingMessage = 'Batch still pending. Check wallet activity before trying again.';

export async function checkAtomic(wallet: WalletClient, from: Address, id: string, signal?: AbortSignal) {
  for (let attempt = 0; attempt < 6; attempt++) {
    signal?.throwIfAborted();
    if (wallet.chain?.id !== 125 || wallet.account?.address.toLowerCase() !== from.toLowerCase())
      throw new Error('Reconnect the original wallet on Paxeer to check this batch.');
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') throw new Error(pendingMessage);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const result = await Promise.race([
      wallet.request({ method: 'wallet_getCallsStatus', params: [id] }, { retryCount: 0 }),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(pendingMessage)), 5000);
      }),
    ]).finally(() => clearTimeout(timer));
    signal?.throwIfAborted();
    if (result.status !== 100) {
      if (Number(result.chainId) !== 125 || result.id !== id) throw new Error('Wallet batch identity mismatch.');
      if (result.status >= 400) throw new BatchFailed('Batch failed. Check wallet activity.');
      const receipt = result.receipts?.at(-1);
      if (result.status === 200 && result.atomic && receipt?.status === '0x1' && /^0x[0-9a-f]{64}$/i.test(receipt.transactionHash))
        return receipt.transactionHash;
      throw new Error(pendingMessage);
    }
    if (attempt < 5) await new Promise(resolve => setTimeout(resolve, PAXEER_BLOCK_MS * Math.min(8, 2 ** attempt)));
  }
  throw new Error(pendingMessage);
}

export interface BatchRecord {
  id: string;
  action: 'buy' | 'sell' | 'swap';
  call: OrderCall;
}
export function loadBatch(storage: Pick<Storage, 'getItem'>, key: string, router: Address): BatchRecord | undefined {
  const raw = storage.getItem(key);
  if (!raw) return;
  const batch = JSON.parse(raw);
  if (typeof batch?.id !== 'string' || !batch.id || batch.id.length > 4096 ||
      !['buy','sell','swap'].includes(batch.action) || batch.call?.to?.toLowerCase() !== router.toLowerCase() ||
      !/^0x(?:[0-9a-f]{2}){4,4096}$/i.test(batch.call.data)) throw new Error('Corrupt batch storage');
  return batch;
}
