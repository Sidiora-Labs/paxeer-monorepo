import { afterAll, afterEach, beforeAll, expect, test, vi } from 'vitest';
import { keccak256, type Hex } from 'viem';
import { RpcPool, RpcResponseError, sharedRpcPool } from '../src/rpc/pool.js';
import { openSendHarness, type SendHarness, type SendWallet } from './support/send-harness.js';

const rpc = new RpcPool({
  urls: ['http://127.0.0.1:0'],
  sequencerUrl: 'http://127.0.0.1:0',
  chainId: 125,
  lagThresholdBlocks: 20,
  timeoutMs: 1000,
  healthIntervalMs: 60000,
});
let h: SendHarness;

beforeAll(async () => {
  h = await openSendHarness(rpc, async (app) => {
    const { walletRoutes } = await import('../src/routes/wallet.js');
    await walletRoutes(app, { provision: null });
  });
}, 60000);

afterEach(() => vi.restoreAllMocks());
afterAll(async () => {
  await h?.stop();
  sharedRpcPool().stop();
  rpc.stop();
});

function send(wallet: SendWallet, fields: { chainId?: number; value?: string } = {}) {
  return h.app.inject({
    method: 'POST',
    url: '/v1/wallet/send',
    headers: wallet.headers,
    payload: {
      tx: {
        to: wallet.account.address,
        gas: '21000',
        maxFeePerGas: '2000000000',
        maxPriorityFeePerGas: '1000000000',
        ...fields,
      },
    },
  });
}

test('a refused simulation drains the concurrent nonce lookup and releases its hold', async () => {
  const wallet = await h.wallet();
  let started!: () => void;
  const lookup = new Promise<void>((resolve) => {
    started = resolve;
  });
  vi.spyOn(rpc, 'simulate').mockImplementation(async () => {
    await lookup;
    throw new RpcResponseError(3, 'execution reverted', null);
  });
  vi.spyOn(rpc, 'getTransactionCount').mockImplementation(async () => {
    started();
    return 0;
  });
  const broadcast = vi.spyOn(rpc, 'sendRawTransactionVia');
  const answers = await Promise.all([send(wallet), send(wallet)]);
  for (const answer of answers) {
    expect(answer.statusCode).toBe(422);
    expect(answer.json().error).toBe('simulation_failed');
  }
  expect(broadcast).not.toHaveBeenCalled();
  const holds = await h.pool.query('select nonce from nonce_outstanding where address=$1', [
    wallet.account.address.toLowerCase(),
  ]);
  const signatures = await h.pool.query('select id from wallet_signatures where wallet_id=$1', [
    wallet.id,
  ]);
  expect(holds.rows).toEqual([]);
  expect(signatures.rows).toEqual([]);
});

test('wrong-chain requests never reach signing, even without a native value', async () => {
  const wallet = await h.wallet();
  vi.spyOn(rpc, 'simulate').mockResolvedValue('0x');
  vi.spyOn(rpc, 'getTransactionCount').mockResolvedValue(0);
  const broadcast = vi.spyOn(rpc, 'sendRawTransactionVia');
  const zero = await send(wallet, { chainId: 126 });
  expect(zero.statusCode).toBe(422);
  expect(zero.json()).toEqual({
    legacy_code: 'send_rejected',
    error: 'send_failed',
    message: 'The transaction could not be sent.',
  });
  const positive = await send(wallet, { chainId: 126, value: '1' });
  expect(positive.statusCode).toBe(500);
  expect(positive.json()).toMatchObject({ error: 'send_failed', request_id: expect.any(String) });
  expect(broadcast).not.toHaveBeenCalled();
  const holds = await h.pool.query('select nonce from nonce_outstanding where address=$1', [
    wallet.account.address.toLowerCase(),
  ]);
  const signatures = await h.pool.query('select id from wallet_signatures where wallet_id=$1', [
    wallet.id,
  ]);
  expect(holds.rows).toEqual([]);
  expect(signatures.rows).toEqual([]);
});

test.each(['committed', 'receipted', 'mismatch', 'null'])(
  'first receipt %s skips the follow-up only for a matching commitment',
  async (variant) => {
    const wallet = await h.wallet();
    vi.spyOn(rpc, 'simulate').mockResolvedValue('0x');
    vi.spyOn(rpc, 'getTransactionCount').mockResolvedValue(0);
    const reads: string[] = [];
    const original = globalThis.fetch;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      if (!String(url).startsWith('http://127.0.0.1:0')) return original(url, init);
      const { id, method, params } = JSON.parse(String(init!.body));
      if (method === 'eth_getTransactionReceipt')
        return Response.json({ jsonrpc: '2.0', id, result: { status: '0x1' } });
      reads.push(method);
      const txHash = params[0] as Hex;
      let result: unknown;
      if (method === 'eth_sendRawTransaction') result = keccak256(txHash);
      else if (reads.length === 2 && variant === 'null') result = null;
      else result = {
        rung: reads.length === 2 && variant === 'receipted' ? 'receipted' : 'committed',
        txHash: reads.length === 2 && variant === 'mismatch' ? keccak256(txHash) : txHash,
        status: '0x1',
        blockHash: keccak256('0x'),
        blockNumber: '0x1',
      };
      return Response.json({ jsonrpc: '2.0', id, result });
    });
    const answer = await send(wallet);
    expect(answer.statusCode).toBe(200);
    expect(answer.json().receipt.txHash).toBe(answer.json().tx_hash);
    expect(answer.json().rung).toBe('committed');
    expect(reads.filter((m) => m === 'pax_sequencerReceipt')).toHaveLength(
      variant === 'committed' ? 1 : 2
    );
  }
);

test('wallet probes share a short positive reading per wallet and retry failures', async () => {
  const a = await h.wallet();
  const b = await h.wallet();
  const probe = vi.spyOn(sharedRpcPool(), 'request').mockResolvedValue('0x' + '0'.repeat(64));
  const clock = vi.spyOn(performance, 'now').mockReturnValue(0);
  const me = async (w: SendWallet) => {
    const reply = await h.app.inject({ method: 'GET', url: '/v1/wallet/me', headers: w.headers });
    expect(reply.json().wallet.id).toBe(w.id);
    return reply.json().kernel.state;
  };
  expect(await me(a)).toBe('available');
  clock.mockReturnValue(1999);
  expect(await me(a)).toBe('available');
  expect(await me(b)).toBe('available');
  expect(probe).toHaveBeenCalledTimes(2);
  clock.mockReturnValue(2000);
  probe.mockRejectedValueOnce(new Error('unavailable'));
  expect(await me(a)).toBe('unavailable');
  expect(await me(a)).toBe('available');
  expect(probe).toHaveBeenCalledTimes(4);
});
