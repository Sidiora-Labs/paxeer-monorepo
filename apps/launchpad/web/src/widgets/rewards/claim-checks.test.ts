import { expect, test, vi } from 'vitest';
import { encodeErrorResult, parseAbi } from 'viem';
import { claimRead } from './claim-checks';

test('a slow successful read is not replayed or cancelled', async () => {
  vi.useFakeTimers();
  try {
    const read = vi.fn(() => new Promise<number>(resolve => setTimeout(() => resolve(27), 2200)));
    const result = claimRead(new AbortController().signal, read);
    await vi.advanceTimersByTimeAsync(2200);
    expect(await result).toBe(27);
    expect(read).toHaveBeenCalledOnce();
  } finally {
    vi.useRealTimers();
  }
});

test('a node failure gets exactly one retry and a useful error', async () => {
  const read = vi.fn().mockRejectedValue(new Error('offline'));
  await expect(claimRead(new AbortController().signal, read)).rejects.toThrow('node did not answer');
  expect(read).toHaveBeenCalledTimes(2);
  read.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(27);
  expect(await claimRead(new AbortController().signal, read)).toBe(27);
});

test('a contract refusal is definitive and includes its reason', async () => {
  const data = encodeErrorResult({abi: parseAbi(['error WrongStrategy()']), errorName: 'WrongStrategy'});
  const read = vi.fn().mockRejectedValue({cause: {data}});
  await expect(claimRead(new AbortController().signal, read)).rejects.toThrow('no longer set to be claimed');
  expect(read).toHaveBeenCalledOnce();
});

test('never retry with a replaced session', async () => {
  const controller = new AbortController();
  const read = vi.fn(async () => {
    controller.abort();
    throw new Error('offline');
  });
  await expect(claimRead(controller.signal, read)).rejects.toMatchObject({name:'AbortError'});
  expect(read).toHaveBeenCalledOnce();
});

test('show the reason returned by Solidity', async () => {
  const data = encodeErrorResult({abi: parseAbi(['error Error(string)']), errorName: 'Error', args: ['No fees accrued']});
  const read = vi.fn().mockRejectedValue({message: 'execution reverted', cause: {data}});
  await expect(claimRead(new AbortController().signal, read)).rejects.toThrow('Claim simulation reverted. No fees accrued');
  expect(read).toHaveBeenCalledOnce();
});

test('a stale checkpoint uses only the canonical payment once', async () => {
  const { confirmedRewards } = await import('./confirmed-rewards');
  const { encodeEventTopics, toHex } = await import('viem');
  const pool = '0x1111111111111111111111111111111111111111';
  const recipient = '0x2222222222222222222222222222222222222222';
  const accumulator = '0x3333333333333333333333333333333333333333';
  const topics = encodeEventTopics({
    abi: parseAbi(['event FeesClaimed(address indexed pool, address indexed recipient, uint256 amount)']),
    eventName: 'FeesClaimed', args: {pool, recipient},
  });
  const receipt = {
    from: recipient, status: 'success', blockNumber: 22n,
    logs: [{address: accumulator, data: toHex(27_100_000n, {size:32}), topics}],
  } as unknown as import('viem').TransactionReceipt;
  const row = {wallet:recipient, assetAddress:pool, programId:'creator_fees', sourcePosition:null,
    rewardId:'creator:1', claimableRaw:'27000000', earnedRaw:'27378000', claimedRaw:'378000'};
  const rows = [row, {...row, rewardId:'creator:2'}];
  const updated = confirmedRewards(rows, row.rewardId, receipt, '21', pool, accumulator);
  expect(updated[0]).toMatchObject({claimableRaw:'0', claimedRaw:'27478000'});
  expect(updated[1]).toBe(rows[1]);
  expect(confirmedRewards(rows, row.rewardId, receipt, '22', pool, accumulator)).toBe(rows);
  expect(confirmedRewards(rows, row.rewardId, receipt, '21', pool, pool)).toBe(rows);
});
