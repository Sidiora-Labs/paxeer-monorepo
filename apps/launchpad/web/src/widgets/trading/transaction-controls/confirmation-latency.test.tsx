// @vitest-environment jsdom
import { expect, test, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  createPublicClient, encodeAbiParameters, encodeEventTopics, encodeFunctionData,
  http, keccak256, parseAbi, parseAbiParameters, toHex, type Address,
} from 'viem';
import { chainTiming } from '@/core/chain-timing';
import { ChainTradeProvider, tradeRouterAbi, transactionFingerprint } from './providers';
import { TradeJourney } from './runtime';
import { TransactionStatus } from './transaction-status';

test.each(['direct', 'batch', 'wrapped'])('a %s wallet hash reaches confirmed in the trade panel within one second', checkConfirmation);
test('rechecks a transient canonical conflict without a second send', () => checkConfirmation('conflict'));
test('a replacement reaches confirmed within six seconds', () => checkConfirmation('replacement'));

async function checkConfirmation(mode: string) {
  vi.useFakeTimers();
  const start = Date.now();
  const address = (n: number): Address => toHex(n, { size: 20 });
  const [account, pool, router, registry, emitter, token, quoter] = [1, 2, 3, 4, 5, 6, 7].map(address);
  const hash = toHex(1, { size: 32 });
  const replacement = toHex(3, { size: 32 });
  const lost = mode === 'replacement';
  const blockHash = toHex(2, { size: 32 });
  const input = encodeFunctionData({
    abi: tradeRouterAbi, functionName: 'buy', args: [pool, 10n, 19n, 9999999999n],
  });
  const log = {
    address: emitter, transactionHash: hash, blockHash, blockNumber: '0x1',
    transactionIndex: '0x0', logIndex: '0x0', removed: false,
    topics: encodeEventTopics({
      abi: parseAbi(['event Swap(bytes32 indexed poolId,address indexed sender,bool isBuy,uint256 amountIn,uint256 amountOut,uint256 fee,uint256 price,uint256 timestamp,uint256 blockNumber)']),
      eventName: 'Swap', args: { poolId: toHex(2, { size: 32 }), sender: account },
    }),
    data: encodeAbiParameters(parseAbiParameters('bool,uint256,uint256,uint256,uint256,uint256,uint256'),
      [true, 10n, 20n, 1n, 2n, 1n, 1n]),
  };
  const batches: string[][] = [];
  type Request = { id: number; method: string; params: [{ to: string } | string, string?] };
  let blocks = 0;
  function read({ method, params }: Request) {
    const height = Math.floor((Date.now() - start) / 440);
    switch (method) {
      case 'eth_chainId': return '0x7d';
      case 'eth_blockNumber': return '0x2';
      case 'eth_getTransactionCount': return params[1] === '0x0' ? '0x1' : '0x2';
      case 'eth_getTransactionByHash':
        if (lost && params[0] === hash && height >= 1) return null;
        return { hash: params[0], from: account, to: router, input, nonce: '0x1', value: '0x0' };
      case 'eth_getTransactionReceipt':
        return height < 1 || (lost && params[0] === hash) ? null : {
          transactionHash: params[0], blockHash, blockNumber: '0x1', status: '0x1', logs: [{ ...log, transactionHash: params[0] }],
        };
      case 'eth_getBlockByNumber': return { hash: mode === 'conflict' && !blocks++ ? hash : blockHash, number: '0x1', transactions: lost ? [{ hash: replacement, from: account, nonce: '0x1', input, value: '0x0', to: router }] : [] };
      case 'eth_getCode': return '0x6001';
      case 'eth_call':
        if (typeof params[0] === 'string') throw new Error('missing call');
        return toHex(params[0].to === registry ? 1 : params[0].to === pool ? 6 : 18, { size: 32 });
      default: throw new Error(method);
    }
  }
  const client = createPublicClient({
    ...chainTiming,
    transport: http('https://fake.invalid', {
      batch: true, retryCount: 0,
      fetchFn: async (_, init) => {
        const body = JSON.parse(String(init?.body));
        const calls: Request[] = Array.isArray(body) ? body : [body];
        batches.push(calls.map(call => call.method));
        const replies = calls.map(call => ({ id: call.id, jsonrpc: '2.0', result: read(call) }));
        await new Promise(resolve => setTimeout(resolve, 100));
        return Response.json(Array.isArray(body) ? replies : replies[0]);
      },
    }),
  });
  const provider = new ChainTradeProvider(client, undefined, {
    revision: 'fake', router, registry, emitter, quoter, spender: router, usdl: token,
    pins: [router, registry, emitter, quoter].map(address => ({ address, runtimeHash: keccak256('0x6001') })),
  });
  const status = vi.fn().mockResolvedValue({ id: 'pending', status: 200, atomic: true, chainId: '0x7d',
    receipts: [{ status: '0x1', transactionHash: hash }] });
  if (mode !== 'direct' && mode !== 'conflict' && !lost) {
    Object.assign(provider, { walletClient: { request: status, account: { address: account }, chain: { id: 125 } } });
    const key = 'sidiora:pending:1:125:' + account;
    if (mode === 'batch') {
      localStorage.setItem(key + ':batch', JSON.stringify({ id: 'pending', action: 'buy', call: { to: router, data: input } }));
    } else {
      localStorage.setItem(key, JSON.stringify([{ version: 1, intentId: 'wrapped', from: account, chainId: 125,
        txHash: hash, submittedAt: start, action: 'buy', actionFingerprint: transactionFingerprint(router, input), innerCall: input }]));
    }
  }
  const journey = new TradeJourney(provider, account, localStorage);
  const panel = () => renderToStaticMarkup(<TransactionStatus journey={journey} state={journey.state} />);
  try {
    // Enter exactly where submit receives the wallet's hash, without signing.
    const registered = mode === 'direct' || mode === 'conflict' || lost ? journey['register'](hash, 'buy', transactionFingerprint(router, input)) : undefined;
    expect(panel()).toContain(mode === 'batch' ? 'Checking wallet batch' : 'sent');
    let confirmedAt = Infinity;
    journey.subscribe(() => {
      if (panel().includes('confirmed')) confirmedAt = Math.min(confirmedAt, Date.now() - start);
    });
    if (lost) {
      await vi.advanceTimersByTimeAsync(6000);
      expect(journey.state.replacement).toMatchObject({ original: hash, replacement, state: 'replacement_validated' });
      expect(panel()).toContain('confirmed');
      expect(confirmedAt).toBeLessThanOrEqual(6000);
      expect(journey.state.attempts.map(update => update.state)).toEqual(['replaced', 'confirmed_success']);
      return;
    }
    if (mode === 'conflict') {
      await vi.advanceTimersByTimeAsync(1800);
      expect(blocks).toBe(2);
      expect(panel()).toContain('confirmed');
      expect(journey.state.integrityError).toBeUndefined();
      return;
    }
    await vi.advanceTimersByTimeAsync(999);
    await registered;
    console.info({ confirmedAt, batches, requests: batches.flat().length });
    expect(confirmedAt).toBeGreaterThanOrEqual(440);
    expect(confirmedAt).toBeLessThan(1000);
    expect(batches.flat().filter(method => method === 'eth_getTransactionReceipt')).toHaveLength(2);
    expect(batches.length).toBeLessThanOrEqual(6);
    expect(status.mock.calls.map(([call]) => call.method)).toEqual(mode === 'batch' ? ['wallet_getCallsStatus'] : []);
    if (mode !== 'direct') expect(batches.flat()).not.toContain('eth_getTransactionByHash');
  } finally {
    journey.close();
    localStorage.clear();
    vi.useRealTimers();
  }
}

test('pending atomic batches poll at the next block without another send', async () => {
  const { sendAtomic } = await import('./order-wallet');
  const from = toHex(1, { size: 20 });
  const hash = toHex(2, { size: 32 });
  const request = vi.fn()
    .mockResolvedValueOnce({ id: 'batch' })
    .mockResolvedValueOnce({ status: 100 })
    .mockResolvedValueOnce({ id: 'batch', status: 200, atomic: true, chainId: '0x7d',
      receipts: [{ status: '0x1', transactionHash: hash }] });
  const wallet = { account: { address: from }, chain: { id: 125 }, request };
  vi.useFakeTimers();
  try {
    const pending = sendAtomic(wallet as unknown as Parameters<typeof sendAtomic>[0], from, [{ to: from, data: '0x' }]);
    await vi.advanceTimersByTimeAsync(439);
    expect(request).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(request.mock.calls.map(([call]) => call.method)).toEqual([
      'wallet_sendCalls', 'wallet_getCallsStatus', 'wallet_getCallsStatus',
    ]);
    await expect(pending).resolves.toBe(hash);
  } finally {
    vi.useRealTimers();
  }
});
