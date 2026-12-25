import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { keccak256, parseTransaction, type Hex } from 'viem';
import { RpcPool } from '../src/rpc/pool.js';
import { env } from '../src/env.js';
import { openSendHarness, type SendHarness } from './support/send-harness.js';

type BroadcastMode = 'taken' | 'not-taken';

class RestartProofNode {
  readonly calls: { method: string; params: unknown[] }[] = [];
  readonly broadcasts: Hex[] = [];
  private readonly accepted = new Set<string>();
  private server: Server | undefined;
  private latest = 0;
  private mode: BroadcastMode;
  receiptsVisible = false;
  url = '';
  rpc!: RpcPool;

  constructor(mode: BroadcastMode) {
    this.mode = mode;
  }

  reset(mode: BroadcastMode): void {
    this.mode = mode;
    this.calls.length = 0;
    this.broadcasts.length = 0;
    this.accepted.clear();
    this.latest = 0;
    this.receiptsVisible = false;
  }

  async start(): Promise<void> {
    this.server = createServer(async (request, response) => {
      try {
        const chunks: Buffer[] = [];
        for await (const chunk of request) chunks.push(Buffer.from(chunk));
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
          id: number;
          method: string;
          params?: unknown[];
        };
        const params = body.params ?? [];
        this.calls.push({ method: body.method, params });
        const result = await this.handle(body.method, params, request);
        if (response.destroyed) return;
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ jsonrpc: '2.0', id: body.id, result }));
      } catch {
        if (!response.destroyed) response.destroy();
      }
    });
    await new Promise<void>((resolve, reject) => {
      this.server!.once('error', reject);
      this.server!.listen(0, '127.0.0.1', resolve);
    });
    this.url = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
    this.rpc = new RpcPool({
      urls: [this.url],
      sequencerUrl: this.url,
      chainId: 125,
      lagThresholdBlocks: 20,
      timeoutMs: 2_000,
      healthIntervalMs: 60_000,
      afterBroadcastReads: 1,
      afterBroadcastTotalMs: 100,
    });
  }

  private async handle(method: string, params: unknown[], request: import('node:http').IncomingMessage) {
    switch (method) {
      case 'eth_chainId':
        return '0x7d';
      case 'eth_blockNumber':
        return '0x1';
      case 'eth_call':
        return '0x';
      case 'eth_estimateGas':
        return '0x5208';
      case 'eth_getTransactionCount':
        return `0x${this.latest.toString(16)}`;
      case 'eth_getTransactionReceipt': {
        const hash = String(params[0]).toLowerCase();
        return this.receiptsVisible && this.accepted.has(hash)
          ? { transactionHash: hash, status: '0x1' }
          : null;
      }
      case 'pax_sequencerReceipt':
        return null;
      case 'eth_sendRawTransaction': {
        const raw = params[0] as Hex;
        this.broadcasts.push(raw);
        const hash = keccak256(raw).toLowerCase();
        if (this.broadcasts.length === 1) {
          if (this.mode === 'taken') {
            this.accepted.add(hash);
            this.latest = (parseTransaction(raw).nonce ?? 0) + 1;
          }
          request.socket.destroy();
          return null;
        }
        this.accepted.add(hash);
        this.latest = (parseTransaction(raw).nonce ?? 0) + 1;
        return hash;
      }
      default:
        throw new Error(`unexpected RPC method ${method}`);
    }
  }

  async stop(): Promise<void> {
    this.rpc?.stop();
    this.server?.closeAllConnections();
    if (!this.server) return;
    await new Promise<void>((resolve, reject) =>
      this.server!.close((error) => (error ? reject(error) : resolve())),
    );
  }
}

async function listen(harness: SendHarness): Promise<string> {
  return harness.app.listen({ port: 0, host: '127.0.0.1' });
}

async function waitFor(check: () => Promise<boolean>, timeoutMs = 12_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(
    `condition not met within ${timeoutMs}ms; broadcasts=${JSON.stringify(node?.broadcasts)} calls=${JSON.stringify(node?.calls)}`,
  );
}

let node: RestartProofNode;
let harness: SendHarness;

beforeAll(async () => {
  node = new RestartProofNode('taken');
  await node.start();
  harness = await openSendHarness(node.rpc);
  env.POLICY_MAX_TX_VALUE_WEI = 100n;
  env.POLICY_MAX_DAILY_VALUE_WEI = 100n;
  env.SEND_RECONCILE_MAX_ROWS = 20;
}, 120_000);

afterAll(async () => {
  await harness?.stop();
  await node?.stop();
}, 120_000);

test('settles a taken send after the gateway restarts and keeps the daily charge once', async () => {
  const wallet = await harness.wallet();
  const base = await listen(harness);
  const first = await fetch(`${base}/v1/wallet/send`, {
    method: 'POST',
    headers: { ...wallet.headers, 'content-type': 'application/json' },
    body: JSON.stringify({
      tx: {
        to: '0x00000000000000000000000000000000000000e1',
        value: '100',
        gas: '21000',
        maxFeePerGas: '2000000000',
        maxPriorityFeePerGas: '1000000000',
      },
    }),
  });
  expect(first.status).toBe(202);
  const answer = (await first.json()) as Record<string, unknown>;
  const raw = node.broadcasts[0]!;
  const hash = keccak256(raw);
  expect(answer).toMatchObject({
    error: 'outcome_unknown',
    tx_hash: hash,
    must_not_resubmit: true,
  });
  expect(parseTransaction(raw).value).toBe(100n);
  expect(node.broadcasts).toEqual([raw]);

  const initial = await harness.pool.query(
    `select r.phase, r.evidence->>'tx_hash' as tx_hash, n.nonce::text
       from wallet_approval_recovery r
       join nonce_outstanding n on n.tx_hash = r.evidence->>'tx_hash'
      where r.domain='human' and r.binding=$1`,
    [hash],
  );
  expect(initial.rows).toEqual([{ phase: 'signed', tx_hash: hash, nonce: '0' }]);

  node.receiptsVisible = true;
  await harness.pause();
  await harness.resume();
  const restartedBase = await listen(harness);
  await waitFor(async () => {
    const progress = await harness.pool.query(
      `select phase, evidence->>'tx_hash' as tx_hash
         from wallet_approval_recovery where domain='human' and binding=$1`,
      [hash],
    );
    return progress.rows[0]?.phase === 'settled' && progress.rows[0]?.tx_hash === hash;
  });

  const recovery = await harness.pool.query(
    `select phase, evidence->>'tx_hash' as tx_hash
       from wallet_approval_recovery where domain='human' and binding=$1`,
    [hash],
  );
  expect(recovery.rows).toEqual([{ phase: 'settled', tx_hash: hash }]);
  expect(
    (await harness.pool.query('select nonce from nonce_outstanding where tx_hash=$1', [hash])).rows,
  ).toEqual([]);
  expect(
    (
      await harness.pool.query(
        `select count(*)::int as count from wallet_signatures where wallet_id=$1 and tx_hash=$2`,
        [wallet.id, hash],
      )
    ).rows,
  ).toEqual([{ count: 1 }]);
  expect(
    (
      await harness.pool.query(
        `select count(*)::int as count
           from wallet_signature_reservations r join wallet_signatures s on s.id=r.signature_id
          where s.wallet_id=$1 and s.tx_hash=$2`,
        [wallet.id, hash],
      )
    ).rows,
  ).toEqual([{ count: 1 }]);
  expect(
    (
      await harness.pool.query(
        `select coalesce(sum(value_wei),0)::text as total from wallet_signatures
          where user_id=$1 and created_at >= now()-interval '24 hours'`,
        [wallet.subject],
      )
    ).rows,
  ).toEqual([{ total: '100' }]);

  const outcome = await fetch(`${restartedBase}/v1/wallet/send/${hash}`, {
    headers: wallet.headers,
  });
  expect(outcome.status).toBe(200);
  expect(await outcome.json()).toMatchObject({ status: 'mined', tx_hash: hash, nonce: 0 });

  const next = await fetch(`${restartedBase}/v1/wallet/send`, {
    method: 'POST',
    headers: { ...wallet.headers, 'content-type': 'application/json' },
    body: JSON.stringify({
      tx: {
        to: '0x00000000000000000000000000000000000000e1',
        value: '0',
        gas: '21000',
        maxFeePerGas: '2000000000',
        maxPriorityFeePerGas: '1000000000',
      },
    }),
  });
  expect(next.status).toBe(200);
  expect(parseTransaction(node.broadcasts[1]!).nonce).toBe(1);
  expect(node.broadcasts).toHaveLength(2);
  await waitFor(async () => {
    const pending = await harness.pool.query(
      `select count(*)::int as count from wallet_approval_recovery
        where domain='human' and phase='signed'`,
    );
    return pending.rows[0]?.count === 0;
  });
}, 30_000);

test('resends the same bytes after restart when the node did not take the send', async () => {
  node.reset('not-taken');
  env.POLICY_MAX_TX_VALUE_WEI = 100n;
  env.POLICY_MAX_DAILY_VALUE_WEI = 100n;
  const wallet = await harness.wallet();
  const base = `http://127.0.0.1:${(harness.app.server.address() as AddressInfo).port}`;
    const first = await fetch(`${base}/v1/wallet/send`, {
      method: 'POST',
      headers: { ...wallet.headers, 'content-type': 'application/json' },
      body: JSON.stringify({
        tx: {
          to: '0x00000000000000000000000000000000000000e1',
          value: '100',
          gas: '21000',
          maxFeePerGas: '2000000000',
          maxPriorityFeePerGas: '1000000000',
        },
      }),
    });
    expect(first.status).toBe(202);
    const answer = (await first.json()) as Record<string, unknown>;
    const raw = node.broadcasts[0]!;
    const hash = keccak256(raw);
    expect(answer).toMatchObject({
      error: 'outcome_unknown',
      tx_hash: hash,
      must_not_resubmit: true,
    });
    expect(node.broadcasts).toEqual([raw]);

    node.receiptsVisible = true;
    await harness.pause();
    await harness.resume();
    const restartedBase = await listen(harness);
    await waitFor(async () => {
      const progress = await harness.pool.query(
        `select phase, evidence->>'tx_hash' as tx_hash
           from wallet_approval_recovery where domain='human' and binding=$1`,
        [hash],
      );
      return progress.rows[0]?.phase === 'settled' && progress.rows[0]?.tx_hash === hash;
    });

    expect(node.broadcasts).toEqual([raw, raw]);
    expect(parseTransaction(node.broadcasts[1]!).nonce).toBe(0);
    expect(
      (
        await harness.pool.query(
          `select phase, evidence->>'tx_hash' as tx_hash
             from wallet_approval_recovery where domain='human' and binding=$1`,
          [hash],
        )
      ).rows,
    ).toEqual([{ phase: 'settled', tx_hash: hash }]);
    expect(
      (await harness.pool.query('select nonce from nonce_outstanding where tx_hash=$1', [hash]))
        .rows,
    ).toEqual([]);
    expect(
      (
        await harness.pool.query(
          `select count(*)::int as count from wallet_signatures where wallet_id=$1 and tx_hash=$2`,
          [wallet.id, hash],
        )
      ).rows,
    ).toEqual([{ count: 1 }]);
    expect(
      (
        await harness.pool.query(
          `select count(*)::int as count
             from wallet_signature_reservations r join wallet_signatures s on s.id=r.signature_id
            where s.wallet_id=$1 and s.tx_hash=$2`,
          [wallet.id, hash],
        )
      ).rows,
    ).toEqual([{ count: 1 }]);
    expect(
      (
        await harness.pool.query(
          `select coalesce(sum(value_wei),0)::text as total from wallet_signatures
            where user_id=$1 and created_at >= now()-interval '24 hours'`,
          [wallet.subject],
        )
      ).rows,
    ).toEqual([{ total: '100' }]);
    const outcome = await fetch(`${restartedBase}/v1/wallet/send/${hash}`, {
      headers: wallet.headers,
    });
    expect(outcome.status).toBe(200);
    expect(await outcome.json()).toMatchObject({ status: 'mined', tx_hash: hash, nonce: 0 });
}, 30_000);
