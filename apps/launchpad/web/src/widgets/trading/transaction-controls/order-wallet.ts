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

export async function sendAtomic(wallet: WalletClient, from: Address, calls: OrderCall[]) {
  if (wallet.chain?.id !== 125 || wallet.account?.address.toLowerCase() !== from.toLowerCase())
    throw new Error('Wallet or chain changed. Refresh the order.');
  const { id } = await wallet.request({ method: 'wallet_sendCalls', params: [{
    version: '2.0.0', from, chainId: '0x7d', atomicRequired: true, calls,
  }] }, { retryCount: 0 });
  // Never fall back to another send once a batch has been requested.
  for (;;) {
    const result = await wallet.request({ method: 'wallet_getCallsStatus', params: [id] });
    if (result.status === 200 && result.atomic && Number(result.chainId) === 125 && result.id === id) {
      const receipt = result.receipts?.at(-1);
      if (receipt?.status === '0x1') return receipt.transactionHash;
    }
    if (result.status !== 100) throw new Error('Atomic order was not confirmed. Check wallet activity.');
    await new Promise(resolve => setTimeout(resolve, PAXEER_BLOCK_MS));
  }
}
