import { expect, it, vi } from 'vitest';
import { maxUint256, toHex, type PublicClient } from 'viem';
import { approvalCall } from '../trading/transaction-controls/order-wallet';
import { matchApproval } from './pending-swap';

it('recovers a stored approval read-only and checks its wallet, calldata, block and allowance', async () => {
  const [owner, spender, token] = [1,2,3].map(n => toHex(n, { size: 20 }));
  const hash = toHex(4, { size: 32 });
  const saved = JSON.parse(JSON.stringify({ owner, spender, token, hash, chainId: 125 }));
  const receipt = { transactionHash: hash, blockNumber: 14n, blockHash: hash, status: 'success' };
  const transaction = { hash, from: owner, to: token, input: approvalCall(token, spender).data, value: 0n };
  const readContract = vi.fn().mockResolvedValue(maxUint256);
  const client = {
    waitForTransactionReceipt: async () => receipt, getTransaction: async () => transaction, readContract,
    getBlock: async () => ({ hash }), getChainId: async () => 125,
  } as unknown as PublicClient;
  const check = () => matchApproval(client, saved, owner, spender, 125);
  expect(await check()).toBe(receipt);
  expect(readContract).toHaveBeenCalledWith(expect.objectContaining({ blockNumber: 14n, args: [owner, spender] }));
  transaction.input = '0x';
  await expect(check()).rejects.toThrow(/match/);
  await expect(matchApproval(client, saved, spender, spender, 125)).rejects.toThrow(/wallet/);
});
