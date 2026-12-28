import { expect, test, vi } from 'vitest';
import { encodeAbiParameters, encodeErrorResult, encodeEventTopics, padHex, parseAbi, type TransactionReceipt } from 'viem';
import { creationWireDraft, creationWireFixture, h, native, owner, pool, token } from './creation-wire.fixture';
import { CreationController } from './creation-controller';
import type { CreationStorage, LaunchAttempt } from './creation-storage';
import { receiptFacts } from './receipt-facts';
import { revertReason } from './launch-revert';

test('warm review shares preflight, sends once and recovers a submitted launch after reload', async () => {
  const f = await creationWireFixture();
  try {
    f.peer.ledger.approve(owner, native, 1000000n);
    const draft = { ...creationWireDraft(), firstBuyRaw: '0' };
    const { draft: copy, scope, read } = await f.controller.reviewDraft(draft, true);
    const prepare = () => f.adapter.warmOrder(copy, scope, read);
    await Promise.all([prepare(), prepare()]);
    expect(f.peer.preflightResponses).toHaveLength(1);
    expect(f.peer.transactions.size).toBe(0);
    const sent = await f.controller.create();
    expect(f.peer.preflightResponses).toHaveLength(1);
    expect(f.peer.transactions.size).toBe(1);
    f.controller.dispose();
    const restored = new CreationController(f.adapter, f.storage as CreationStorage, vi.fn());
    try {
      await restored.resume(sent.intentId);
      expect(restored.state.resolutionVerified).toBe(true);
      expect(restored.state.receipt).toMatchObject({ name: draft.name, pool, token });
      expect(f.peer.transactions.size).toBe(1);
    } finally {
      restored.dispose();
    }
  } finally {
    await f.close();
  }
});

test('warm approval cannot survive a change of wallet epoch', async () => {
  const f = await creationWireFixture();
  try {
    const { draft, scope, read } = await f.controller.reviewDraft({ ...creationWireDraft(), firstBuyRaw: '0' }, true);
    await f.adapter.warmOrder(draft, scope, read);
    f.scope.epoch++;
    await expect(f.controller.create()).rejects.toThrow(/wallet changed/i);
    expect(f.peer.transactions.size).toBe(0);
  } finally {
    await f.close();
  }
});

test('a stale preparation rechecks approval and blocks a changed allowance', async () => {
  const f = await creationWireFixture();
  try {
    const { draft, scope, read } = await f.controller.reviewDraft({ ...creationWireDraft(), firstBuyRaw: '0' }, true);
    await f.adapter.warmOrder(draft, scope, read);
    f.peer.ledger.approve(owner, native, 1000000n);
    const now = Date.now();
    vi.spyOn(Date, 'now').mockReturnValue(now + 621);
    await expect(f.controller.create()).rejects.toThrow();
    expect(f.peer.transactions.size).toBe(0);
  } finally {
    vi.restoreAllMocks();
    await f.close();
  }
});

test('receipt launch price requires the right writer, block, transaction and pool', () => {
  const abi = parseAbi(['event PoolStateUpdated(bytes32 indexed poolId,uint256 virtualReserve,uint256 realReserve,uint256 tokenReserve,uint256 price,uint256 timestamp,uint256 blockNumber)']);
  const event = {
    address: native, blockHash: h(1), transactionHash: h(2), removed: false,
    topics: encodeEventTopics({ abi, eventName: 'PoolStateUpdated', args: { poolId: padHex(pool) } }),
    data: encodeAbiParameters([{ type: 'uint256' }, { type: 'uint256' }, { type: 'uint256' },
      { type: 'uint256' }, { type: 'uint256' }, { type: 'uint256' }], [1n, 2n, 3n, 456n, 5n, 6n]),
  };
  const attempt = { draft: creationWireDraft(), poolAddress: pool, tokenAddress: token } as LaunchAttempt;
  const price = (patch: object) => receiptFacts({
    blockHash: h(1), transactionHash: h(2), blockNumber: 6n, logs: [{ ...event, ...patch }],
  } as unknown as TransactionReceipt, attempt, native).price;
  expect(price({})).toBe(456n);
  for (const patch of [{ removed: true }, { address: pool }, { blockHash: h(3) }, { transactionHash: h(4) },
    { topics: [event.topics[0], padHex(token)] }]) expect(price(patch)).toBeUndefined();
});

test('reports an allowlisted reason inside a failed router multicall', () => {
  const abi = parseAbi(['error DeadlineExpired()', 'error MulticallFailed(uint256 index,bytes reason)']);
  const reason = encodeErrorResult({ abi, errorName: 'DeadlineExpired' });
  const data = encodeErrorResult({ abi, errorName: 'MulticallFailed', args: [1n, reason] });
  expect(revertReason({ cause: { data } })).toMatch(/expired/);
  expect(revertReason({ data: '0xdeadbeef' })).toBeUndefined();
});

test('creation decodes failed wallet receipts without changing order errors', async () => {
  const { checkAtomic, actionFailed, grantFailed, orderNotSent } = await import('../trading/transaction-controls/order-wallet');
  const { ChainCreationAdapter } = await import('./creation-adapters');
  const tx = padHex('0x12', { size: 32 });
  const status = vi.fn();
  const wallet = { chain: { id: 125 }, account: { address: owner }, request: status } as unknown as import('viem').WalletClient;
  const adapter = Object.assign(Object.create(ChainCreationAdapter.prototype), { wallet, scope: vi.fn() }) as InstanceType<typeof ChainCreationAdapter>;
  const scope = { creator: owner } as Parameters<typeof adapter.checkBatch>[1];
  const result = { chainId: '0x7d', id: 'batch', status: 500, atomic: true };
  for (const [name, message] of [
    ['InsufficientBalance', 'not enough USDL'],
    ['NonERC721Receiver', 'creator NFT'],
    ['InvalidName', 'name was refused'],
    ['InvalidSymbol', 'ticker was refused'],
  ] as const) {
    const revertData = encodeErrorResult({ abi: parseAbi(['error InvalidName()', 'error InvalidSymbol()', 'error InsufficientBalance()', 'error NonERC721Receiver()']), errorName: name });
    status.mockResolvedValue({ ...result, receipts: [{ status: '0x0', transactionHash: tx, revertData }] });
    await expect(adapter.checkBatch('batch', scope)).rejects.toThrow(message);
    await expect(checkAtomic(wallet, owner, 'batch')).rejects.toThrow('Batch failed. Check wallet activity.');
  }
  status.mockResolvedValue({ ...result, atomic: false });
  await expect(checkAtomic(wallet, owner, 'batch', undefined, true)).rejects.toThrow(grantFailed);
  status.mockResolvedValue({ ...result, atomic: false, status: 600, receipts: [{status: '0x1'}] });
  await expect(checkAtomic(wallet, owner, 'batch', undefined, true)).rejects.toThrow(orderNotSent);
  await expect(adapter.checkBatch('batch', scope, true)).rejects.toThrow('the launch was not submitted');
  status.mockResolvedValue({ ...result, atomic: false, status: 600, receipts: [{status: '0x1'}, {status: '0x0'}] });
  await expect(checkAtomic(wallet, owner, 'batch', undefined, true)).rejects.toThrow(actionFailed);
});
