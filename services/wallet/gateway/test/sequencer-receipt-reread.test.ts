import { createServer, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, expect, test } from 'vitest';
import {
  RpcPool,
  RpcResponseError,
  RpcUnavailableError,
  rpcPoolFromConfig,
  type RpcPoolOptions,
} from '../src/rpc/pool.js';
import { EnvSchema } from '../src/env.js';
import { nodeReceiptCorpus } from './support/node-receipts.js';

const receipt = nodeReceiptCorpus.cases.find(
  (entry) => entry.id === 'V1-pax-transfer'
)!.receiptJson;
const hash = receipt.txHash;
const refusal = { code: -32000, message: 'pax_sequencerReceipt served by sequencer' };
const servers: Server[] = [];

async function startNode(answer: (response: ServerResponse, count: number) => void) {
  const requests: { method: string; params: unknown[] }[] = [];
  const errors: unknown[] = [];
  const server = createServer(async (request, response) => {
    try {
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(Buffer.from(chunk));
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      requests.push({ method: body.method, params: body.params });
      expect(body.method).toBe('pax_sequencerReceipt');
      expect(body.params).toEqual([hash]);
      response.setHeader('content-type', 'application/json');
      answer(response, requests.length);
    } catch (error) {
      errors.push(error);
      response.destroy();
    }
  });
  servers.push(server);
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  function pool(options: Partial<RpcPoolOptions> = {}) {
    return new RpcPool({
      urls: [url],
      sequencerUrl: url,
      chainId: 125,
      lagThresholdBlocks: 2,
      timeoutMs: 3000,
      healthIntervalMs: 60_000,
      afterBroadcastPauseMs: 5,
      ...options,
    });
  }
  return { server, url, requests, errors, pool };
}

function reply(response: ServerResponse, payload: object) {
  response.end(JSON.stringify({ jsonrpc: '2.0', id: 1, ...payload }));
}

afterEach(async () => {
  for (const server of servers.splice(0)) {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
      server.closeAllConnections();
    });
  }
});

async function sequencerReceiptAfterBroadcastReadsAgainAfterTheRefusalOfANodeThatDoesNotServeIt() {
  const node = await startNode((response, count) =>
    reply(response, count === 1 ? { error: refusal } : { result: receipt })
  );
  const pauses: number[] = [];
  const pool = node.pool({
    afterBroadcastWait: async (ms) => {
      pauses.push(ms);
      await new Promise<void>((resolve) => setTimeout(resolve, ms));
    },
  });
  expect(await pool.sequencerReceiptAfterBroadcast(hash)).toEqual(receipt);
  expect(node.requests).toHaveLength(2);
  expect(pauses).toEqual([5]);
  expect(node.errors).toEqual([]);
}

async function sequencerReceiptAfterBroadcastReadsAgainAfterATransportFailure() {
  const node = await startNode((response, count) => {
    if (count === 1) response.destroy();
    else if (count === 2) {
      response.writeHead(500);
      response.end();
    } else reply(response, { result: receipt });
  });
  expect(await node.pool().sequencerReceiptAfterBroadcast(hash)).toEqual(receipt);
  expect(node.requests).toHaveLength(3);
  expect(node.errors).toEqual([]);
}

async function sequencerReceiptAfterBroadcastDoesNotReadAgainAfterAnotherError() {
  for (const error of [
    { code: -32000, message: 'receipt lookup failed' },
    { code: -32601, message: 'pax_sequencerReceipt served by sequencer' },
  ]) {
    const node = await startNode((response) => reply(response, { error }));
    const pauses: number[] = [];
    const pool = node.pool({
      afterBroadcastWait: async (ms) => {
        pauses.push(ms);
      },
    });
    await expect(pool.sequencerReceiptAfterBroadcast(hash)).rejects.toEqual(
      new RpcResponseError(error.code, error.message, undefined)
    );
    expect(node.requests).toHaveLength(1);
    expect(pauses).toEqual([]);
    expect(node.errors).toEqual([]);
  }
  const node = await startNode((response) => reply(response, { result: null }));
  const pauses: number[] = [];
  const options = {
    afterBroadcastWait: async (ms: number) => {
      pauses.push(ms);
    },
  };
  await expect(
    node
      .pool({ ...options, sequencerUrl: undefined })
      .sequencerReceiptAfterBroadcast(hash)
  ).rejects.toEqual(new RpcUnavailableError('SEQUENCER_RPC_URL is not configured'));
  expect(node.requests).toHaveLength(0);
  expect(pauses).toEqual([]);
  expect(await node.pool(options).sequencerReceiptAfterBroadcast(hash)).toBeNull();
  expect(node.requests).toHaveLength(1);
  expect(pauses).toEqual([]);
  expect(node.errors).toEqual([]);
}

async function sequencerReceiptAfterBroadcastStopsAtTheCountOfReads() {
  const node = await startNode((response) => reply(response, { error: refusal }));
  const pauses: number[] = [];
  await expect(
    node
      .pool({
        afterBroadcastReads: 3,
        afterBroadcastWait: async (ms) => {
          pauses.push(ms);
        },
      })
      .sequencerReceiptAfterBroadcast(hash)
  ).rejects.toEqual(new RpcResponseError(refusal.code, refusal.message, undefined));
  expect(node.requests).toHaveLength(3);
  expect(pauses).toEqual([5, 5]);
  node.requests.length = 0;
  const pool = rpcPoolFromConfig({
    RPC_URLS: [node.url],
    SEQUENCER_RPC_URL: node.url,
    HYPERPAXEER_CHAIN_ID: 125,
    RPC_LAG_THRESHOLD_BLOCKS: 2,
    RPC_TIMEOUT_MS: 3000,
    RPC_HEALTH_INTERVAL_MS: 60_000,
    SEQUENCER_RECEIPT_READS: 1,
    SEQUENCER_RECEIPT_PAUSE_MS: 5,
  });
  await expect(pool.sequencerReceiptAfterBroadcast(hash)).rejects.toEqual(
    new RpcResponseError(refusal.code, refusal.message, undefined)
  );
  expect(node.requests).toHaveLength(1);
  expect(pauses).toEqual([5, 5]);
  expect(node.errors).toEqual([]);
}

async function sequencerReceiptAfterBroadcastStopsAtTheTotalTime() {
  let time = 0;
  const pauses: number[] = [];
  const node = await startNode((response) => reply(response, { error: refusal }));
  const clock = {
    afterBroadcastNow: () => time,
    afterBroadcastWait: async (ms: number) => {
      pauses.push(ms);
      time += ms;
    },
  };
  await expect(
    node
      .pool({
        ...clock,
        afterBroadcastReads: 5,
        afterBroadcastPauseMs: 700,
        afterBroadcastTotalMs: 2000,
      })
      .sequencerReceiptAfterBroadcast(hash)
  ).rejects.toEqual(new RpcResponseError(refusal.code, refusal.message, undefined));
  expect(node.requests).toHaveLength(3);
  expect(pauses).toEqual([700, 700]);
  expect(node.errors).toEqual([]);
  time = 0;
  pauses.length = 0;
  const slow = await startNode((response) => {
    time += 2000;
    reply(response, { error: refusal });
  });
  await expect(
    slow
      .pool({
        ...clock,
        afterBroadcastReads: 3,
        afterBroadcastPauseMs: 250,
        afterBroadcastTotalMs: 1500,
      })
      .sequencerReceiptAfterBroadcast(hash)
  ).rejects.toEqual(new RpcResponseError(refusal.code, refusal.message, undefined));
  expect(slow.requests).toHaveLength(1);
  expect(pauses).toEqual([]);
  expect(slow.errors).toEqual([]);
}

async function sequencerReceiptAfterBroadcastGivesUpAReadInFlightAtTheTotalTime() {
  const node = await startNode((response, count) => {
    if (count === 1) reply(response, { error: refusal });
  });
  const pool = node.pool({
    timeoutMs: 5000,
    afterBroadcastReads: 3,
    afterBroadcastPauseMs: 20,
    afterBroadcastTotalMs: 300,
  });
  const started = performance.now();
  try {
    await expect(pool.sequencerReceiptAfterBroadcast(hash)).rejects.toMatchObject({
      name: 'RpcTransportError',
    });
    expect(performance.now() - started).toBeLessThan(2000);
    expect(node.requests).toHaveLength(2);
    expect(node.errors).toEqual([]);
  } finally {
    node.server.closeAllConnections();
  }
}

function sequencerReceiptSettingsHaveDefaultsAndBounds() {
  const input = {
    ...process.env,
    SEQUENCER_RECEIPT_READS: undefined,
    SEQUENCER_RECEIPT_PAUSE_MS: undefined,
    SEQUENCER_RECEIPT_TOTAL_MS: undefined,
  };
  const defaults = EnvSchema.parse(input);
  expect(defaults.SEQUENCER_RECEIPT_READS).toBe(3);
  expect(defaults.SEQUENCER_RECEIPT_PAUSE_MS).toBe(250);
  expect(defaults.SEQUENCER_RECEIPT_TOTAL_MS).toBe(1500);
  const minimums = EnvSchema.parse({
    ...input,
    SEQUENCER_RECEIPT_READS: '1',
    SEQUENCER_RECEIPT_PAUSE_MS: '0',
    SEQUENCER_RECEIPT_TOTAL_MS: '1',
  });
  expect(minimums.SEQUENCER_RECEIPT_READS).toBe(1);
  expect(minimums.SEQUENCER_RECEIPT_PAUSE_MS).toBe(0);
  expect(minimums.SEQUENCER_RECEIPT_TOTAL_MS).toBe(1);
  for (const [name, invalid] of [
    ['SEQUENCER_RECEIPT_READS', ['0', '11', '2.5']],
    ['SEQUENCER_RECEIPT_PAUSE_MS', ['-1', '5001', '2.5']],
    ['SEQUENCER_RECEIPT_TOTAL_MS', ['0', '30001', '2.5']],
  ] as const) {
    for (const value of invalid) {
      const result = EnvSchema.safeParse({ ...input, [name]: value });
      expect(result.success).toBe(false);
      if (!result.success)
        expect(result.error.issues).toEqual(
          expect.arrayContaining([expect.objectContaining({ path: [name] })])
        );
    }
  }
}

test(
  sequencerReceiptAfterBroadcastReadsAgainAfterTheRefusalOfANodeThatDoesNotServeIt,
  sequencerReceiptAfterBroadcastReadsAgainAfterTheRefusalOfANodeThatDoesNotServeIt
);
test(
  sequencerReceiptAfterBroadcastReadsAgainAfterATransportFailure,
  sequencerReceiptAfterBroadcastReadsAgainAfterATransportFailure
);
test(
  sequencerReceiptAfterBroadcastDoesNotReadAgainAfterAnotherError,
  sequencerReceiptAfterBroadcastDoesNotReadAgainAfterAnotherError
);
test(
  sequencerReceiptAfterBroadcastStopsAtTheCountOfReads,
  sequencerReceiptAfterBroadcastStopsAtTheCountOfReads
);
test(
  sequencerReceiptAfterBroadcastStopsAtTheTotalTime,
  sequencerReceiptAfterBroadcastStopsAtTheTotalTime
);
test(
  sequencerReceiptAfterBroadcastGivesUpAReadInFlightAtTheTotalTime,
  sequencerReceiptAfterBroadcastGivesUpAReadInFlightAtTheTotalTime
);
test(
  sequencerReceiptSettingsHaveDefaultsAndBounds,
  sequencerReceiptSettingsHaveDefaultsAndBounds
);
