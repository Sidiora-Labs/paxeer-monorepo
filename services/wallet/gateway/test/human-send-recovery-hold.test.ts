import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, expect, test } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { openSendHarness, type SendHarness } from './support/send-harness.js';
import { PendingRefusingNode } from './support/pending-refusing-node.js';

const node = new PendingRefusingNode();
let harness: SendHarness;
const tx = {
  to: '0x000000000000000000000000000000000000c0de',
  value: '777',
  gas: '21000',
  maxFeePerGas: '2000000000',
  maxPriorityFeePerGas: '1000000000',
};
const NO_BLOCK = 'no block is open; retry';

beforeAll(async () => {
  await node.start(8000);
  harness = await openSendHarness(node.rpc);
});
afterEach(() => {
  node.broadcastRefusal = undefined;
  node.beforeCall = undefined;
});
afterAll(async () => {
  await harness?.stop();
  await node.stop();
});

const send = (app: FastifyInstance, headers: Record<string, string>) =>
  app.inject({
    method: 'POST',
    url: '/v1/wallet/send',
    headers: { ...headers, 'idempotency-key': randomUUID() },
    payload: { tx },
  });
const phase = async (subject: string) =>
  (
    await harness.pool.query<{ phase: string }>(
      `select r.phase from wallet_approval_recovery r join wallet_signatures s on s.id::text=r.approval_id
       where r.domain='human' and s.user_id=$1`,
      [subject]
    )
  ).rows.map((row) => row.phase);
const locks = async () =>
  (await harness.pool.query("select 1 from pg_locks where locktype='advisory'")).rowCount;

test('recovery of another process sends no copy while the request runs, and none after its refusal', async () => {
  const user = await harness.wallet();
  node.chain.balances.set(user.account.address.toLowerCase(), 10n ** 22n);
  const from = node.sentHashes.length;
  node.broadcastRefusal = NO_BLOCK;
  let first!: () => void;
  const sending = new Promise<void>((done) => (first = done));
  node.beforeCall = async (call) => {
    if (call.method === 'eth_sendRawTransaction') first();
  };
  const request = send(harness.app, user.headers);
  await sending;
  let recovered = false;
  const recovery = harness.reconcile().then(() => {
    recovered = true;
  });
  await new Promise((done) => setTimeout(done, 300));
  expect(recovered).toBe(false);
  const answer = await request;
  expect(answer.statusCode).toBe(422);
  expect(node.sentHashes.length - from).toBe(3);
  node.broadcastRefusal = undefined;
  await recovery;
  await harness.reconcile();
  expect(node.sentHashes.length - from).toBe(3);
  expect(await phase(user.subject)).toEqual(['rejected']);
  expect(await locks()).toBe(0);
});

test('an unknown outcome is still sent again by recovery once the request has ended', async () => {
  const user = await harness.wallet();
  node.chain.balances.set(user.account.address.toLowerCase(), 10n ** 22n);
  node.dropBroadcast = true;
  const from = node.sentHashes.length;
  const answer = await send(harness.app, user.headers);
  node.dropBroadcast = false;
  expect(answer.statusCode).toBe(202);
  expect(await locks()).toBe(0);
  await harness.reconcile();
  const sent = node.sentHashes.slice(from);
  expect(sent.length).toBeGreaterThanOrEqual(2);
  expect(new Set(sent).size).toBe(1);
  expect(sent[0]).toBe(answer.json().tx_hash);
});
