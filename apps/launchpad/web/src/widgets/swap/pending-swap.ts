import { erc20Abi, maxUint256, type Address, type Hash, type PublicClient } from 'viem';
import { receiptTiming } from '@/core/chain-timing';
import { approvalCall } from '../trading/transaction-controls/order-wallet';

export type PendingApproval = { hash: Hash; token: Address; spender: Address; owner: Address; chainId: number };

export async function matchApproval(client: PublicClient, saved: PendingApproval, owner: Address, spender: Address, chainId: number) {
  if (saved.owner.toLowerCase() !== owner.toLowerCase() || saved.chainId !== chainId ||
      saved.spender.toLowerCase() !== spender.toLowerCase() || !/^0x[0-9a-f]{64}$/i.test(saved.hash))
    throw new Error('Approval wallet or chain changed.');
  const approval = approvalCall(saved.token, spender);
  const receipt = await client.waitForTransactionReceipt({ ...receiptTiming, hash: saved.hash });
  const [transaction, allowance, actualChain, block] = await Promise.all([
    client.getTransaction({ hash: receipt.transactionHash }),
    client.readContract({ address: saved.token, abi: erc20Abi, functionName: 'allowance',
      args: [owner, spender], blockNumber: receipt.blockNumber }),
    client.getChainId(),
    client.getBlock({ blockNumber: receipt.blockNumber }),
  ]);
  if (actualChain !== chainId || receipt.transactionHash.toLowerCase() !== saved.hash.toLowerCase() ||
      transaction.hash.toLowerCase() !== saved.hash.toLowerCase() || block.hash !== receipt.blockHash ||
      transaction.from.toLowerCase() !== owner.toLowerCase() || transaction.value !== 0n ||
      transaction.to?.toLowerCase() !== saved.token.toLowerCase() || transaction.input !== approval.data ||
      (receipt.status === 'success' && allowance !== maxUint256))
    throw new Error('Approval did not match this order.');
  return receipt;
}
