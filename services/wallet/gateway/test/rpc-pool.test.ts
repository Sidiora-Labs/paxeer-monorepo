import { afterAll, beforeAll, beforeEach, describe, expect, it, test } from 'vitest';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { keccak256, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import {
  BroadcastOutcomeUnknownError,
  NonceConflictError,
  PendingReadRefusedError,
  RpcPool,
  RpcResponseError,
  RpcUnavailableError,
  TransactionRejectedError,
  rpcPoolFromConfig,
  type SequencerReceiptResult,
} from '../src/rpc/pool.js';
import { env } from '../src/env.js';
import { custodyRefusal } from '../src/routes/agentExec.js';
import { BROADCAST_GRACE_MS } from '../src/chain.js';

interface Node {
  server: Server;
  url: string;
  failing: boolean;
  head: number;
  calls: string[];
  requests: { method: string; params: unknown[] }[];
  fault?: { method: string; code: number; message: string; once?: boolean };
  revertCalls: boolean;
  sendError: { code: number; message: string } | null;
  sendErrors: ({ code: number; message: string } | null)[];
  disconnectSend: boolean;
  sendDelayMs: number;
  receipt: SequencerReceiptResult | null;
  latestCount: number;
  lookupFails: boolean;
  knownHashes: Set<string>;
}

const nodes: Node[] = [];

function startNode(): Promise<Node> {
  const node: Node = {
    server: null as unknown as Server,
    url: '',
    failing: false,
    head: 1000,
    calls: [],
    requests: [],
    revertCalls: false,
    sendError: null,
    sendErrors: [],
    disconnectSend: false,
    sendDelayMs: 0,
    receipt: null,
    latestCount: 9,
    lookupFails: false,
    knownHashes: new Set(),
  };
  node.server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', async () => {
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
        id: number;
        method: string;
        params: unknown[];
      };
      node.calls.push(body.method);
      node.requests.push({ method: body.method, params: body.params });
      if (node.failing) {
        res.writeHead(500, { 'content-type': 'text/plain' });
        res.end('upstream unavailable');
        return;
      }
      const reply = (payload: Record<string, unknown>): void => {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ jsonrpc: '2.0', id: body.id, ...payload }));
      };
      if (node.fault?.method === body.method) {
        const { code, message, once } = node.fault;
        if (once) delete node.fault;
        return reply({ error: { code, message } });
      }
      switch (body.method) {
        case 'eth_blockNumber':
          return reply({ result: `0x${node.head.toString(16)}` });
        case 'eth_chainId':
          return reply({ result: '0x7d' });
        case 'eth_getTransactionByHash':
          if (node.lookupFails)
            return reply({
              error: { code: -32000, message: 'transaction index unavailable' },
            });
          if (node.knownHashes.has(String(body.params[0]).toLowerCase()))
            return reply({ result: { hash: body.params[0] } });
          return reply({ result: null });
        case 'eth_getTransactionCount':
          if (body.params[1] === 'pending')
            return reply({
              error: { code: -32000, message: 'pending block is not available' },
            });
          return reply({ result: `0x${node.latestCount.toString(16)}` });
        case 'eth_call':
          if (node.revertCalls)
            return reply({
              error: { code: 3, message: 'execution reverted', data: '0x' },
            });
          return reply({ result: '0x' });
        case 'eth_estimateGas':
          return reply({ result: '0x5208' });
        case 'eth_maxPriorityFeePerGas':
          return reply({ result: '0x3b9aca00' });
        case 'eth_getBlockByNumber':
          return reply({
            result: {
              number: `0x${node.head.toString(16)}`,
              hash: `0x${'ab'.repeat(32)}`,
              parentHash: `0x${'cd'.repeat(32)}`,
              timestamp: '0x6500',
              gasLimit: '0x1c9c380',
              gasUsed: '0x0',
              baseFeePerGas: '0x77359400',
              transactions: [],
            },
          });
        case 'eth_sendRawTransaction':
          {
            if (node.sendDelayMs > 0)
              await new Promise<void>((resolve) => setTimeout(resolve, node.sendDelayMs));
            const sendIndex = node.requests.filter((request) => request.method === body.method).length - 1;
            if (node.disconnectSend && sendIndex > 0) {
              res.writeHead(500, { 'content-type': 'text/plain' });
              res.end('upstream unavailable');
              return;
            }
            const error =
              sendIndex < node.sendErrors.length ? node.sendErrors[sendIndex] : node.sendError;
            if (error) return reply({ error });
          }
          return reply({ result: keccak256(body.params[0] as Hex) });
        case 'pax_sequencerReceipt':
          return reply({ result: node.receipt });
        default:
          return reply({ error: { code: -32601, message: 'method not found' } });
      }
    });
  });
  return new Promise((r) =>
    node.server.listen(0, '127.0.0.1', () => {
      node.url = `http://127.0.0.1:${(node.server.address() as AddressInfo).port}`;
      nodes.push(node);
      r(node);
    })
  );
}

let a: Node;
let b: Node;
let sequencer: Node;

function pool(lag = 20): RpcPool {
  return new RpcPool({
    urls: [a.url, b.url],
    sequencerUrl: a.url,
    chainId: 125,
    lagThresholdBlocks: lag,
    timeoutMs: 3_000,
    healthIntervalMs: 60_000,
  });
}

beforeAll(async () => {
  a = await startNode();
  b = await startNode();
  sequencer = await startNode();
});

beforeEach(() => {
  for (const n of nodes) {
    n.failing = false;
    n.head = 1000;
    n.calls = [];
    n.requests = [];
    delete n.fault;
    n.revertCalls = false;
    n.sendError = null;
    n.sendErrors = [];
    n.disconnectSend = false;
    n.sendDelayMs = 0;
    n.receipt = null;
    n.latestCount = 9;
    n.lookupFails = false;
    n.knownHashes.clear();
  }
});

afterAll(async () => {
  await Promise.all(nodes.map((n) => new Promise<void>((r) => n.server.close(() => r()))));
});

async function writeGoesToSequencerEndpointOnly(): Promise<void> {
  const p = rpcPoolFromConfig({
    ...env,
    RPC_URLS: [a.url, b.url],
    SEQUENCER_RPC_URL: sequencer.url,
  });
  const account = privateKeyToAccount(`0x${'01'.repeat(32)}`);
  const signed = await account.signTransaction({
    type: 'eip1559',
    chainId: 125,
    nonce: 9,
    to: account.address,
    value: 1n,
    gas: 21_000n,
    maxFeePerGas: 7n,
    maxPriorityFeePerGas: 3n,
  });
  expect(await p.sendRawTransactionVia(signed)).toEqual({
    hash: keccak256(signed),
    member: sequencer.url,
    receipt: null,
  });
  expect(sequencer.requests).toEqual([
    { method: 'eth_sendRawTransaction', params: [signed] },
    { method: 'pax_sequencerReceipt', params: [keccak256(signed)] },
  ]);
  expect(a.calls).toEqual([]);
  expect(b.calls).toEqual([]);

  sequencer.sendError = { code: -32000, message: 'already known' };
  expect(await p.sendRawTransactionVia(signed)).toEqual({
    hash: keccak256(signed),
    member: sequencer.url,
  });
  expect(sequencer.calls).toEqual([
    'eth_sendRawTransaction',
    'pax_sequencerReceipt',
    'eth_sendRawTransaction',
  ]);

  sequencer.failing = true;
  await expect(p.sendRawTransactionVia(signed)).rejects.toThrow('HTTP 500');
  expect(sequencer.requests).toEqual([
    { method: 'eth_sendRawTransaction', params: [signed] },
    { method: 'pax_sequencerReceipt', params: [keccak256(signed)] },
    { method: 'eth_sendRawTransaction', params: [signed] },
    { method: 'eth_sendRawTransaction', params: [signed] },
  ]);
  expect(a.calls).toEqual([]);
  expect(b.calls).toEqual([]);

  const unconfigured = rpcPoolFromConfig({
    ...env,
    RPC_URLS: [a.url, b.url],
    SEQUENCER_RPC_URL: undefined,
  });
  await expect(unconfigured.sendRawTransactionVia(signed)).rejects.toThrow(
    'SEQUENCER_RPC_URL is not configured'
  );
  expect(a.calls).toEqual([]);
  expect(b.calls).toEqual([]);

  a.failing = true;
  expect(await p.getTransactionCount('0x00000000000000000000000000000000000000b1')).toBe(9);
  expect(a.calls).toEqual(['eth_getTransactionCount']);
  expect(b.calls).toEqual(['eth_getTransactionCount']);
  expect(sequencer.calls).toHaveLength(4);
}

async function sequencerReceiptReadsPaxSequencerReceipt(): Promise<void> {
  const p = rpcPoolFromConfig({
    ...env,
    RPC_URLS: [a.url, b.url],
    SEQUENCER_RPC_URL: sequencer.url,
  });
  const hash: Hex = `0x${'11'.repeat(32)}`;
  expect(await p.sequencerReceipt(hash)).toBeNull();
  expect(sequencer.requests).toEqual([{ method: 'pax_sequencerReceipt', params: [hash] }]);

  sequencer.receipt = {
    rung: 'receipted',
    txHash: hash,
    nonce: '0x9',
    seq: '0x2a',
    height: '0x3e8',
    index: '0x0',
    timestamp: '0x6500',
    status: '0x1',
    returnData: '0xabcd',
    logs: [
      {
        address: '0x00000000000000000000000000000000000000b1',
        topics: [hash],
        data: '0xab',
        logIndex: '0x0',
      },
    ],
    gasUsed: '0x5208',
    cumulativeGasUsed: '0x5208',
    effectiveGasPrice: '0x7',
    feeDenom: 'apax',
    feeAmount: '0x23e38',
    sponsor: '0x0000000000000000000000000000000000000000',
    from: '0x00000000000000000000000000000000000000b1',
    to: '0x00000000000000000000000000000000000000b2',
    contractAddress: '0x0000000000000000000000000000000000000000',
    vmError: '',
    keyId: `0x${'22'.repeat(32)}`,
    receipt: '0x01020304',
  };
  expect(await p.sequencerReceipt(hash)).toEqual(sequencer.receipt);

  sequencer.receipt = {
    ...sequencer.receipt,
    rung: 'committed',
    blockNumber: '0x3e9',
    blockHash: hash,
  };
  expect(await p.sequencerReceipt(hash)).toEqual(sequencer.receipt);

  sequencer.receipt = { rung: 'submitted', txHash: hash, nonce: '0x9' };
  expect(await p.sequencerReceipt(hash)).toEqual(sequencer.receipt);

  sequencer.failing = true;
  await expect(p.sequencerReceipt(hash)).rejects.toThrow('HTTP 500');
  expect(sequencer.requests).toEqual(
    Array.from({ length: 5 }, () => ({ method: 'pax_sequencerReceipt', params: [hash] }))
  );
  expect(a.calls).toEqual([]);
  expect(b.calls).toEqual([]);

  const unconfigured = rpcPoolFromConfig({
    ...env,
    RPC_URLS: [a.url, b.url],
    SEQUENCER_RPC_URL: undefined,
  });
  await expect(unconfigured.sequencerReceipt(hash)).rejects.toThrow(
    'SEQUENCER_RPC_URL is not configured'
  );
  expect(sequencer.calls).toHaveLength(5);
  expect(a.calls).toEqual([]);
  expect(b.calls).toEqual([]);
}

async function rpcFailureDetailNamesMembersByIndex(): Promise<void> {
  const urls = [a, b].map((node, index) => {
    const url = new URL(node.url);
    url.username = 'rpc-test';
    url.pathname = `/rpc/key-member-${index}`;
    return url.toString();
  });
  const p = new RpcPool({
    urls,
    sequencerUrl: sequencer.url,
    chainId: 125,
    lagThresholdBlocks: 20,
    timeoutMs: 3_000,
    healthIntervalMs: 60_000,
  });
  const err = await p.requestVia('eth_chainId').catch((error: unknown) => error);
  expect(err).toBeInstanceOf(RpcUnavailableError);
  const message = (err as RpcUnavailableError).message;
  expect(message).toContain('every RPC endpoint failed eth_chainId:');
  for (const [index, url] of urls.entries()) {
    expect(p.status()[index]?.lastError).toContain(url);
    expect(message).toContain(`member ${index} of 2:`);
    expect(message).toContain(`credentials: member ${index}`);
    expect(message).not.toContain(url);
    expect(message).not.toContain(new URL(url).pathname);
  }
  expect(message).not.toContain(sequencer.url);
}

test(rpcFailureDetailNamesMembersByIndex, rpcFailureDetailNamesMembersByIndex);
test(writeGoesToSequencerEndpointOnly, writeGoesToSequencerEndpointOnly);
test(sequencerReceiptReadsPaxSequencerReceipt, sequencerReceiptReadsPaxSequencerReceipt);

async function signedPoolTransaction(nonce = 9): Promise<Hex> {
  const account = privateKeyToAccount(`0x${'01'.repeat(32)}`);
  return account.signTransaction({
    type: 'eip1559',
    chainId: 125,
    nonce,
    to: account.address,
    value: 1n,
    gas: 21_000n,
    maxFeePerGas: 7n,
    maxPriorityFeePerGas: 3n,
  });
}

function retryPool(wait: (ms: number) => Promise<void>): RpcPool {
  return new RpcPool({
    urls: [a.url, b.url],
    sequencerUrl: a.url,
    chainId: 125,
    lagThresholdBlocks: 20,
    timeoutMs: 3_000,
    healthIntervalMs: 60_000,
    noBlockPauseMs: 500,
    noBlockWait: wait,
  });
}

test('retries a closed pending block with identical bytes and accepts the second send', async () => {
  const signed = await signedPoolTransaction();
  a.sendErrors = [
    { code: -32000, message: 'NO BLOCK IS OPEN; retry' },
    null,
  ];
  const pauses: number[] = [];
  const result = await retryPool(async (ms) => pauses.push(ms)).sendRawTransactionVia(signed);
  expect(result).toEqual({ hash: keccak256(signed), member: a.url, receipt: null });
  const sends = a.requests.filter((request) => request.method === 'eth_sendRawTransaction');
  expect(sends).toHaveLength(2);
  expect(sends[0]!.params).toEqual(sends[1]!.params);
  expect(pauses).toEqual([500]);
});

test('rejects after three closed pending blocks with two pauses', async () => {
  const signed = await signedPoolTransaction();
  a.sendErrors = Array.from({ length: 3 }, () => ({
    code: -32000,
    message: 'no block is open; retry',
  }));
  const pauses: number[] = [];
  const error: unknown = await retryPool(async (ms) => pauses.push(ms))
    .sendRawTransactionVia(signed)
    .catch((caught: unknown) => caught);
  expect(error).toBeInstanceOf(TransactionRejectedError);
  expect(error).toMatchObject({ message: 'no block is open; retry' });
  expect(a.requests.filter((request) => request.method === 'eth_sendRawTransaction')).toHaveLength(3);
  expect(pauses).toEqual([500, 500]);
});

test('does not retry another refusal', async () => {
  const signed = await signedPoolTransaction();
  a.sendError = { code: -32000, message: 'insufficient funds' };
  const pauses: number[] = [];
  const error: unknown = await retryPool(async (ms) => pauses.push(ms))
    .sendRawTransactionVia(signed)
    .catch((caught: unknown) => caught);
  expect(error).toBeInstanceOf(TransactionRejectedError);
  expect(a.requests.filter((request) => request.method === 'eth_sendRawTransaction')).toHaveLength(1);
  expect(pauses).toEqual([]);
});

test('does not start a retry after the no-block deadline', async () => {
  const signed = await signedPoolTransaction();
  a.sendErrors = [{ code: -32000, message: 'no block is open; retry' }];
  a.sendDelayMs = 5_800;
  const pauses: number[] = [];
  const error: unknown = await new RpcPool({
    urls: [a.url, b.url],
    sequencerUrl: a.url,
    chainId: 125,
    lagThresholdBlocks: 20,
    timeoutMs: 10_000,
    healthIntervalMs: 60_000,
    noBlockPauseMs: 500,
    noBlockWait: async (ms) => pauses.push(ms),
    noBlockLimitMs: 6_000,
  })
    .sendRawTransactionVia(signed)
    .catch((caught: unknown) => caught);
  expect(error).toBeInstanceOf(TransactionRejectedError);
  expect(a.requests.filter((request) => request.method === 'eth_sendRawTransaction')).toHaveLength(1);
  expect(pauses).toEqual([]);
});

test('uses the independent no-block pause when receipt pause is configured', async () => {
  const signed = await signedPoolTransaction();
  a.sendErrors = [{ code: -32000, message: 'no block is open; retry' }, null];
  const p = rpcPoolFromConfig({
    ...env,
    RPC_URLS: [a.url, b.url],
    SEQUENCER_RPC_URL: a.url,
    SEQUENCER_RECEIPT_PAUSE_MS: 250,
  });
  const started = performance.now();
  await p.sendRawTransactionVia(signed);
  const elapsed = performance.now() - started;
  expect(elapsed).toBeGreaterThanOrEqual(300);
  expect(elapsed).toBeLessThan(1_000);
});

test('classifies a connection loss after a closed pending block as unknown', async () => {
  const signed = await signedPoolTransaction();
  a.sendErrors = [{ code: -32000, message: 'no block is open; retry' }];
  a.disconnectSend = true;
  const error: unknown = await retryPool(async () => undefined)
    .sendRawTransactionVia(signed)
    .catch((caught: unknown) => caught);
  expect(error).toBeInstanceOf(BroadcastOutcomeUnknownError);
  expect(error).toMatchObject({ hash: keccak256(signed) });
  expect(error).not.toBeInstanceOf(TransactionRejectedError);
  expect(a.requests.filter((request) => request.method === 'eth_sendRawTransaction')).toHaveLength(2);
});

test('treats nonce too low as success when a member knows the hash', async () => {
  const signed = await signedPoolTransaction();
  const hash = keccak256(signed);
  a.sendErrors = [
    { code: -32000, message: 'no block is open; retry' },
    { code: -32000, message: 'nonce too low' },
  ];
  a.knownHashes.add(hash.toLowerCase());
  const result = await retryPool(async () => undefined).sendRawTransactionVia(signed);
  expect(result).toEqual({ hash, member: a.url });
  expect(a.requests.filter((request) => request.method === 'eth_sendRawTransaction')).toHaveLength(2);
});

const nonceTooLowTests = {
  async 'nonce too low with a lagging member reporting latest <= nonce is outcome unknown, not a conflict'(): Promise<void> {
    const account = privateKeyToAccount(`0x${'01'.repeat(32)}`);
    const signed = await account.signTransaction({
      type: 'eip1559',
      chainId: 125,
      nonce: 9,
      to: account.address,
      value: 1n,
      gas: 21_000n,
      maxFeePerGas: 7n,
      maxPriorityFeePerGas: 3n,
    });
    const p = pool();
    a.sendError = { code: -32000, message: 'nonce too low' };
    a.latestCount = 9;
    b.latestCount = 10;
    a.head = 900;
    await p.checkHealth();
    expect(p.status()[0]?.state).toBe('lagging');

    const error: unknown = await p.sendRawTransactionVia(signed).catch((err: unknown) => err);
    expect(error).toBeInstanceOf(BroadcastOutcomeUnknownError);
    expect(error).not.toBeInstanceOf(NonceConflictError);
    expect(custodyRefusal(error)).toEqual({
      status: 202,
      body: {
        error: 'outcome_unknown',
        tx_hash: keccak256(signed),
        nonce: 9,
        retry: 'poll_receipt',
        poll: 'eth_getTransactionReceipt',
        outcome_url: `/v1/wallet/send/${keccak256(signed)}`,
        must_not_resubmit: true,
        member: null,
        members: 2,
      },
    });
    for (const node of [a, b]) {
      expect(node.requests.filter((r) => r.method === 'eth_getTransactionCount')).toEqual([
        { method: 'eth_getTransactionCount', params: [account.address, 'latest'] },
      ]);
      expect(node.requests.filter((r) => r.method === 'eth_getTransactionByHash')).toEqual([
        { method: 'eth_getTransactionByHash', params: [keccak256(signed)] },
      ]);
    }
  },
  async 'nonce too low with every member past the nonce and the hash unknown everywhere is nonce consumed'(): Promise<void> {
    const account = privateKeyToAccount(`0x${'02'.repeat(32)}`);
    const signed = await account.signTransaction({
      type: 'eip1559',
      chainId: 125,
      nonce: 9,
      to: account.address,
      value: 1n,
      gas: 21_000n,
      maxFeePerGas: 7n,
      maxPriorityFeePerGas: 3n,
    });
    const p = rpcPoolFromConfig({
      ...env,
      RPC_URLS: [a.url, b.url],
      SEQUENCER_RPC_URL: sequencer.url,
    });
    sequencer.sendError = { code: -32000, message: 'nonce too low' };
    for (const node of [a, b, sequencer]) node.latestCount = 14;

    const error: unknown = await p.sendRawTransactionVia(signed).catch((err: unknown) => err);
    expect(error).toBeInstanceOf(NonceConflictError);
    expect(error).not.toBeInstanceOf(BroadcastOutcomeUnknownError);
    expect(error).toMatchObject({ consumed: true, nonce: 9, members: 3 });
    expect(custodyRefusal(error)).toEqual({
      status: 409,
      body: {
        error: 'nonce_consumed',
        retry: 'prepare',
        nonce: 9,
        member: null,
        members: 3,
      },
    });
    for (const node of [a, b, sequencer]) {
      expect(node.requests.filter((r) => r.method === 'eth_getTransactionCount')).toEqual([
        { method: 'eth_getTransactionCount', params: [account.address, 'latest'] },
      ]);
      expect(node.requests.filter((r) => r.method === 'eth_getTransactionByHash')).toEqual([
        { method: 'eth_getTransactionByHash', params: [keccak256(signed)] },
      ]);
    }
  },
};

for (const run of Object.values(nonceTooLowTests)) test(run, run);

const lookupTests = {
  async 'drops a member whose transaction lookups fail past the grace period while its health checks pass'(): Promise<void> {
    const p = pool();
    const hash: Hex = `0x${'42'.repeat(32)}`;
    a.lookupFails = true;
    expect(await p.lookupTransaction(hash, null)).toEqual({
      known: false,
      unreachable: [0],
      members: 2,
    });
    expect((await p.checkHealth()).map((ep) => ep.state)).toEqual(['healthy', 'healthy']);
    expect(await p.lookupTransaction(hash, null)).toEqual({
      known: false,
      unreachable: [0],
      members: 2,
    });

    await new Promise<void>((resolve) => setTimeout(resolve, BROADCAST_GRACE_MS + 1));
    expect((await p.checkHealth()).map((ep) => ep.state)).toEqual(['healthy', 'healthy']);
    expect(await p.lookupTransaction(hash, null)).toEqual({
      known: false,
      unreachable: [],
      members: 2,
    });
    expect(a.calls).toContain('eth_blockNumber');
    expect(a.calls.filter((method) => method === 'eth_getTransactionByHash')).toHaveLength(3);

    a.lookupFails = false;
    expect(await p.lookupTransaction(hash, null)).toEqual({
      known: false,
      unreachable: [],
      members: 2,
    });
    a.lookupFails = true;
    expect(await p.lookupTransaction(hash, null)).toEqual({
      known: false,
      unreachable: [0],
      members: 2,
    });
    b.lookupFails = true;
    expect(await p.lookupTransaction(hash, null)).toEqual({
      known: false,
      unreachable: [0, 1],
      members: 2,
    });
  },
};

test(
  lookupTests[
    'drops a member whose transaction lookups fail past the grace period while its health checks pass'
  ],
  lookupTests[
    'drops a member whose transaction lookups fail past the grace period while its health checks pass'
  ],
  BROADCAST_GRACE_MS + 10_000
);

describe('RpcPool', () => {
  it('fails over from a failing endpoint and takes it back once it recovers', async () => {
    const p = pool();
    a.failing = true;
    expect(await p.getTransactionCount('0x00000000000000000000000000000000000000b1')).toBe(9);
    expect(a.calls).toContain('eth_getTransactionCount');
    expect(b.calls).toContain('eth_getTransactionCount');
    expect(p.status().find((s) => s.url === a.url)?.state).toBe('down');

    a.calls = [];
    b.calls = [];
    expect(await p.request('eth_chainId')).toBe('0x7d');
    expect(a.calls).toEqual([]);
    expect(b.calls).toEqual(['eth_chainId']);

    a.failing = false;
    const status = await p.checkHealth();
    expect(status.map((s) => s.state)).toEqual(['healthy', 'healthy']);
    expect(p.healthyCount()).toBe(2);

    b.failing = true;
    a.calls = [];
    const account = privateKeyToAccount(`0x${'03'.repeat(32)}`);
    const signed = await account.signTransaction({
      type: 'eip1559',
      chainId: 125,
      nonce: 9,
      to: account.address,
      value: 1n,
      gas: 21_000n,
      maxFeePerGas: 7n,
      maxPriorityFeePerGas: 3n,
    });
    const hash = await p.sendRawTransaction(signed);
    expect(hash).toBe(keccak256(signed));
    expect(a.calls).toContain('eth_sendRawTransaction');
  });

  it('removes an endpoint that lags the best head and refuses rather than reading stale state', async () => {
    const p = pool(20);
    b.head = 900;
    const status = await p.checkHealth();
    expect(status.find((s) => s.url === b.url)?.state).toBe('lagging');
    expect(status.find((s) => s.url === a.url)?.state).toBe('healthy');
    b.calls = [];
    await p.request('eth_chainId');
    expect(b.calls).toEqual([]);

    a.failing = true;
    await expect(p.request('eth_chainId')).rejects.toBeInstanceOf(RpcUnavailableError);
    expect(b.calls).toEqual([]);

    a.failing = false;
    b.head = 995;
    await p.checkHealth();
    expect(p.healthyCount()).toBe(2);
  });

  const busy = { method: 'eth_call', code: -32000, message: 'eth_call rejected due to RATE LIMIT' };
  const limited = { method: 'eth_call', code: -32005, message: 'SERVER BUSY' };

  it('busy first member yields to the second and stays healthy for the next read', async () => {
    const p = pool();
    await p.request('eth_chainId'); // Warm the first member without racing health probes.
    const initial = p.status()[0];
    a.fault = { ...busy, once: true };
    expect(await p.requestVia('eth_call')).toEqual({ member: b.url, result: '0x' });
    expect(p.status()[0]).toEqual(initial);
    expect(p.status()[0]?.state).toBe('healthy');
    expect(await p.requestVia('eth_call')).toEqual({ member: a.url, result: '0x' });
    expect(a.calls).toEqual(['eth_chainId', 'eth_call', 'eth_call']);
    expect(b.calls).toEqual(['eth_call']);
  });

  it('busy members recover on the second round', async () => {
    a.fault = { ...limited, once: true };
    b.fault = { ...busy, once: true };
    const start = performance.now();
    expect(await pool().requestVia('eth_call')).toEqual({ member: a.url, result: '0x' });
    expect(performance.now() - start).toBeGreaterThanOrEqual(250);
    expect(a.calls).toEqual(['eth_call', 'eth_call']);
    expect(b.calls).toEqual(['eth_call']);
  });

  it('busy twice stops after exactly two calls per member', async () => {
    a.fault = busy;
    b.fault = limited;
    const error = await pool().request('eth_call').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(RpcUnavailableError);
    expect(error).toMatchObject({ message: expect.stringMatching(/nodes.*busy/i) });
    expect(a.calls).toEqual(['eth_call', 'eth_call']);
    expect(b.calls).toEqual(['eth_call', 'eth_call']);
  });

  it('busy plus transport retries only eligible nodes', async () => {
    a.failing = true;
    b.fault = { ...busy, once: true };
    const p = pool();
    expect(await p.request('eth_call')).toBe('0x');
    expect(a.calls).toEqual(['eth_call']);
    expect(b.calls).toEqual(['eth_call', 'eth_call']);
    expect(p.status()[0]?.state).toBe('down');
  });

  it('transport failures alone get one round', async () => {
    a.failing = b.failing = true;
    await expect(pool().request('eth_call')).rejects.toBeInstanceOf(RpcUnavailableError);
    expect(a.calls).toEqual(['eth_call']);
    expect(b.calls).toEqual(['eth_call']);
  });

  it.each([
    [3, 'execution reverted'],
    [-32000, 'execution reverted'],
    [-32000, 'Execution Reverted: rate limit'],
    [-32000, 'no block is open: server busy'],
    [-32000, 'nonce too low: server busy'],
    [-32000, 'insufficient funds: rate limit'],
    [-32000, 'other error'],
    [-32603, 'server busy'],
  ] as const)('refusal %i %s stops at member zero', async (code, message) => {
    a.fault = { method: 'eth_call', code, message };
    const error = await pool().request('eth_call').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(RpcResponseError);
    expect(error).toMatchObject({ code, message, memberIndex: 0 });
    expect(a.calls).toEqual(['eth_call']);
    expect(b.calls).toEqual([]);
  });

  it('busy text does not override pending refusal', async () => {
    a.fault = busy;
    await expect(pool().request('eth_call', [{}, 'pending'])).rejects.toBeInstanceOf(PendingReadRefusedError);
    expect(a.calls).toEqual(['eth_call']);
    expect(b.calls).toEqual([]);
  });

  it.each(['eth_sendRawTransaction', 'pax_sequencerReceipt'])('busy %s is not replayed', async (method) => {
    a.fault = { ...busy, method };
    await expect(pool().request(method)).rejects.toBeInstanceOf(RpcResponseError);
    expect(a.calls).toEqual([method]);
    expect(b.calls).toEqual([]);
  });

  it('surfaces a JSON-RPC error without failing over', async () => {
    const p = pool();
    await p.checkHealth();
    a.revertCalls = true;
    b.revertCalls = true;
    a.calls = [];
    b.calls = [];
    const err = await p
      .simulate({
        from: '0x00000000000000000000000000000000000000b2',
        to: '0x00000000000000000000000000000000000000b3',
        data: '0x',
      })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(RpcResponseError);
    expect((err as RpcResponseError).code).toBe(3);
    expect(a.calls.length + b.calls.length).toBe(1);
    expect(p.healthyCount()).toBe(2);
  });

  it('reads the nonce at latest and surfaces a -32000 pending refusal as a typed error without failing over', async () => {
    const p = pool();
    await p.checkHealth();
    expect(a.calls).toContain('eth_chainId');
    expect(b.calls).toContain('eth_chainId');
    a.calls = [];
    b.calls = [];
    expect(await p.getTransactionCount('0x00000000000000000000000000000000000000b4')).toBe(9);
    a.calls = [];
    b.calls = [];
    const err = await p
      .request('eth_getTransactionCount', ['0x00000000000000000000000000000000000000b4', 'pending'])
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(PendingReadRefusedError);
    expect(err).toBeInstanceOf(RpcResponseError);
    expect((err as PendingReadRefusedError).code).toBe(-32000);
    expect(a.calls.length + b.calls.length).toBe(1);
    expect(p.healthyCount()).toBe(2);
  });

  it('estimates gas and fees through the pool', async () => {
    const p = pool();
    a.failing = true;
    const pinned = await p.prepareGas({
      from: '0x00000000000000000000000000000000000000b4',
      to: '0x00000000000000000000000000000000000000b5',
      value: 1n,
      maxFeePerGas: 7n,
      maxPriorityFeePerGas: 3n,
    });
    expect(pinned).toEqual({ gas: 25_200n, maxFeePerGas: 7n, maxPriorityFeePerGas: 3n });

    const live = await p.prepareGas({
      from: '0x00000000000000000000000000000000000000b4',
      gas: 50_000n,
    });
    expect(live.gas).toBe(50_000n);
    expect(live.maxPriorityFeePerGas).toBe(1_000_000_000n);
    expect(live.maxFeePerGas).toBeGreaterThan(2_000_000_000n);
    expect(b.calls).toContain('eth_getBlockByNumber');
  });

  it('defaults to the single router URL without contacting it', () => {
    const p = rpcPoolFromConfig(env);
    const urls = p.status().map((s) => s.url);
    expect(urls).toEqual(['https://api-mainnet-beta.paxeer.network']);
    expect(p.status().every((s) => s.state === 'unknown' && s.checkedAt === null)).toBe(true);
  });
});
