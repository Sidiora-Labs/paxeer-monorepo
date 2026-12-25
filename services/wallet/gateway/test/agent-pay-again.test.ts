import { createHash, randomBytes } from 'node:crypto';
import Fastify from 'fastify';
import { serializeTransaction, type TransactionSerializable } from 'viem';
import { afterAll, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { TestChain } from './support/chain.js';
import { newAgentKey, type AgentKey } from './support/identity.js';
import { startPostgres, type EphemeralPostgres } from './support/postgres.js';

const chain = new TestChain(125);
const app = Fastify();
const send = '/v1/agent/send';
const to = '0x00000000000000000000000000000000000000e1';
const token = '0x00000000000000000000000000000000000000e2';
const tx = { to, value: '7' };
const payment = { tx, idempotency_key: 'payment-1' };
let pg: EphemeralPostgres;
let database: typeof import('../src/db/pool.js');
let agents: typeof import('../src/db/agents.js');
let verifier: typeof import('../src/agent/verify.js');
let rpc: typeof import('../src/rpc/pool.js');
let agent: AgentKey;
let address: string;
let signatures: number;
let before: number;
let signerMode: 'normal' | 'challenge' | 'fail';
let loseAnswer = false;
let refuseSend: 'lost' | 'underpriced' | 'blind' | null = null;
let delayedSend: { outage?: 'receipt' | 'member'; mined: boolean; hashReads: number } | undefined;

beforeAll(async () => {
  await chain.start();
  Object.assign(process.env, {
    RPC_URLS: chain.url,
    HYPERPAXEER_RPC_URL: chain.url,
    SEQUENCER_RPC_URL: chain.url,
    AGENT_JWT_SECRET: randomBytes(32).toString('hex'),
  });
  pg = await startPostgres();
  database = await import('../src/db/pool.js');
  agents = await import('../src/db/agents.js');
  verifier = await import('../src/agent/verify.js');
  rpc = await import('../src/rpc/pool.js');
  const accounting = await import('../src/db/signatureAccounting.js');
  const { AttestorReauthorizationRequired } = await import('../src/attestor/client.js');
  const wrap = accounting.withSignatureAccounting;
  // Interpose only at the custody boundary, inside the durable accounting wrapper.
  vi.spyOn(accounting, 'withSignatureAccounting').mockImplementation((wallet, account, context) =>
    wrap(wallet, {
      ...account,
      signTransaction: (async (transaction: TransactionSerializable) => {
        if (signerMode === 'fail') throw new Error('before signing');
        if (signerMode === 'challenge') {
          const request = JSON.stringify({
            key_id: agent.did, kind: 'evm_tx', transaction: serializeTransaction(transaction).slice(2),
          });
          throw new AttestorReauthorizationRequired(request, agent.did);
        }
        signatures++;
        return account.signTransaction(transaction);
      }) as typeof account.signTransaction,
    }, context)
  );
  const request = globalThis.fetch;
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
    const call = typeof init?.body === 'string' ? JSON.parse(init.body) : {};
    // TestChain handles the write. Supply the scheduler availability probe.
    if (call.method === 'eth_call' && call.params[0].data === '0xffffffff')
      return Response.json({ jsonrpc: '2.0', id: call.id, result: '0x01' });
    if (call.method === 'eth_sendRawTransaction' && refuseSend === 'lost')
      throw new Error('connection lost before the node was reached');
    if (delayedSend && call.method === 'eth_sendRawTransaction') {
      // The original bytes arrive just ahead of their identical retry.
      const accepted = await request(url, init);
      await accepted.text();
      delayedSend.mined = true;
      return Response.json({ jsonrpc: '2.0', id: call.id, error: { code: -32000, message: 'nonce too low' } });
    }
    if (delayedSend?.mined) {
      // The pool's nonce classification still sees a lagging transaction index.
      if (call.method === 'eth_getTransactionByHash') {
        delayedSend.hashReads++;
        if (delayedSend.hashReads === 1 || delayedSend.outage === 'receipt')
          return Response.json({ jsonrpc: '2.0', id: call.id, result: null });
        if (delayedSend.outage === 'member') throw new Error('member unavailable after refusal');
      }
      if (call.method === 'pax_sequencerReceipt' && delayedSend.outage) {
        if (delayedSend.outage === 'receipt') throw new Error('receipt unavailable after refusal');
        return Response.json({ jsonrpc: '2.0', id: call.id, result: null });
      }
    }
    if (call.method === 'eth_sendRawTransaction' && refuseSend === 'underpriced')
      return Response.json({ jsonrpc: '2.0', id: call.id, error: { code: -32000, message: 'replacement transaction underpriced' } });
    if (refuseSend === 'blind' && ['pax_sequencerReceipt', 'eth_getTransactionByHash', 'eth_getTransactionReceipt'].includes(call.method))
      throw new Error('no answer');
    if (refuseSend === 'blind' && call.method === 'eth_sendRawTransaction')
      return Response.json({ jsonrpc: '2.0', id: call.id, error: { code: -32000, message: 'insufficient funds for gas * price + value' } });
    const response = await request(url, init);
    if (loseAnswer && call.method === 'eth_sendRawTransaction') {
      await response.text();
      throw new Error('connection lost after acceptance');
    }
    return response;
  });
  verifier.installRawBodyParser(app);
  await app.register((await import('../src/routes/agent.js')).agentRoutes);
  await app.register((await import('../src/routes/agentPrecompiles.js')).agentPrecompileRoutes);
  await app.ready();
});

afterAll(async () => {
  vi.restoreAllMocks();
  await app.close();
  rpc?.sharedRpcPool().stop();
  await database?.closePool();
  await pg?.stop();
  await chain.stop();
});

beforeEach(async () => {
  signatures = 0;
  before = chain.sent.length;
  signerMode = 'normal';
  loseAnswer = false;
  refuseSend = null;
  delayedSend = undefined;
  agent = newAgentKey('repeat');
  await agents.upsertPrincipalOnVerify({
    did: agent.did, label: 'repeat', publicKey: agent.publicKeyHex,
    keyFingerprint: agent.publicKeyHex.slice(0, 16),
  });
  await agents.setPrincipalFrozen(agent.did, false);
  await database.query(
    `update agent_policies set mode='full', allow_native_transfer=true, withdrawal_allowlist_only=false,
       max_tx_value_wei=100, max_daily_value_wei=100, max_approve_wei=100 where did=$1`, [agent.did]
  );
  const wallets = await import('../src/db/wallets.js');
  const { wallet } = await wallets.provisionWalletForUser(wallets.agentWalletUserId(agent.did), 'agent');
  await agents.setPrincipalWallet(agent.did, wallet.id);
  address = wallet.address.toLowerCase();
  chain.balances.set(address, 10n ** 18n);
});

function proof(method: string, body: string) {
  const nonce = randomBytes(16);
  const expiry = Math.floor(Date.now() / 1000) + 300;
  const signature = agent.sign(verifier.agentRequestDigest({
    method, keyId: agent.did, nonce, expiry: BigInt(expiry), body: Buffer.from(body),
  }));
  return { body, nonce: nonce.toString('hex'), expiry, signature };
}

async function signed(path: string, payload: unknown, approval?: string) {
  const body = JSON.stringify(payload);
  const auth = proof(`POST ${path}`, body);
  const response = await app.inject({
    method: 'POST', url: path, payload: body,
    headers: {
      'content-type': 'application/json',
      'x-agent-key': agent.did,
      'x-agent-nonce': auth.nonce,
      'x-agent-expires': String(auth.expiry),
      'x-agent-signature': auth.signature,
      ...(approval && { 'x-agent-attestor-authorization': JSON.stringify(proof('/v1/sign', approval)) }),
    },
  });
  return { status: response.statusCode, body: response.json() };
}

async function authorizedPost(path: string, payload: unknown) {
  const first = await signed(path, payload);
  if (first.body.error !== 'agent_reauthorization_required') return first;
  expect(first.status).toBe(409);
  expect(signatures).toBe(0);
  await counts(1, 7n);
  await spent(0);
  signerMode = 'normal';
  return signed(path, payload, first.body.signing_request);
}

async function counts(rate: number, value: bigint) {
  expect(await agents.countAgentSignaturesLastMinute(agent.did)).toBe(rate);
  expect(await agents.sumAgentDailyValue(agent.did, new Date(0).toISOString())).toBe(value);
}

async function grant() {
  await database.query('update agent_policies set max_tx_value_wei=1, rate_limit_per_min=1 where did=$1', [agent.did]);
  await agents.addBudget({ did: agent.did, capWei: 7n, expiresAt: new Date(Date.now() + 600_000) });
}

async function spent(value: number) {
  expect((await agents.listActiveBudgets(agent.did))[0]?.spent_wei).toBe(BigInt(value));
  const { rows } = await database.query(
    'select value_wei::text from custody_budget_reservations where did=$1', [agent.did]
  );
  expect(rows).toEqual(value ? [{ value_wei: String(value) }] : []);
}

for (const [path, payload] of [
  [send, { tx }],
  ['/v1/agent/transfer', { to, amount: '7' }],
  ['/v1/agent/precompiles/scheduler/schedule', {
    target: to, execute_at_block: '1000000', gas_limit: '100000', deposit_wei: '7',
  }],
] as const) {
  test(`1 distinct keys pay twice on ${path}`, async () => {
    const a = await signed(path, { ...payload, idempotency_key: 'payment-1' });
    const b = await signed(path, { ...payload, idempotency_key: 'payment-2' });
    expect([a.status, b.status]).toEqual([200, 200]);
    expect(a.body.tx_hash).not.toBe(b.body.tx_hash);
    expect(chain.sent.slice(before).map(t => t.hash)).toEqual([a.body.tx_hash, b.body.tx_hash]);
    expect(signatures).toBe(2);
    await counts(2, 14n);
  });
}

test('2 replay returns the receipt despite a full budget and rate limit', async () => {
  await grant();
  const first = await signed(send, payment);
  expect(first.status).toBe(200);
  expect(first.body.receipt.txHash).toBe(first.body.tx_hash);
  expect(await signed(send, payment)).toEqual({ status: 200, body: { ...first.body, replayed: true } });
  expect(chain.sent.length - before).toBe(1);
  expect(signatures).toBe(1);
  await counts(1, 7n);
  await spent(7);
  const hash = createHash('sha256').update(JSON.stringify({
    route: send, did: agent.did, idempotency_key: payment.idempotency_key,
  })).digest('hex');
  expect(await requestHash()).toBe(hash);
});

test('3 changed amount, recipient, data or chain conflicts', async () => {
  expect((await signed(send, payment)).status).toBe(200);
  for (const change of [{ value: '8' }, { to: token }, { data: '0x12345678' }, { chainId: 1 }]) {
    expect(await signed(send, { ...payment, tx: { ...tx, ...change } })).toMatchObject({
      status: 409, body: { error: 'idempotency_key_reused' },
    });
  }
  expect(signatures).toBe(1);
  expect(chain.sent.length - before).toBe(1);
  await counts(1, 7n);
});

test('4 unkeyed duplicate names the first payment', async () => {
  const first = await signed(send, { tx });
  expect(first.status).toBe(200);
  expect(await signed(send, { tx })).toMatchObject({
    status: 409, body: {
      error: 'equal_request_already_made', tx_hash: first.body.tx_hash,
      message: 'An equal request was already made. Send a new idempotency_key to make it again.',
    },
  });
  expect(signatures).toBe(1);
  expect(chain.sent.length - before).toBe(1);
  await counts(1, 7n);
});

test('5 concurrent requests share one payment', async () => {
  const answers = await Promise.all([signed(send, payment), signed(send, payment)]);
  expect(answers.map(a => a.status)).toEqual([200, 200]);
  expect(answers.filter(a => a.body.replayed)).toHaveLength(1);
  expect(answers.map(a => a.body.tx_hash)).toEqual([chain.sent[before]!.hash, chain.sent[before]!.hash]);
  expect(signatures).toBe(1);
  expect(chain.sent.length - before).toBe(1);
  await counts(1, 7n);
});

test('6 definitive insufficient funds refusal releases the grant for retry', async () => {
  await grant();
  chain.balances.set(address, 7n);
  expect(await signed(send, payment)).toMatchObject({ status: 502, body: { error: 'send_failed' } });
  expect(signatures).toBe(1);
  await spent(0);
  await counts(0, 0n);
  chain.balances.set(address, 10n ** 18n);
  expect((await signed(send, payment)).status).toBe(200);
  expect(chain.sent.length - before).toBe(1);
  await counts(1, 7n);
  await spent(7);
});

test('7 lost broadcast response retains evidence and charge', async () => {
  await grant();
  loseAnswer = true;
  const first = await signed(send, payment);
  expect(first).toMatchObject({ status: 202, body: { error: 'outcome_unknown' } });
  await spent(7);
  loseAnswer = false;
  expect(await signed(send, payment)).toMatchObject({
    status: 200, body: { tx_hash: first.body.tx_hash, replayed: true },
  });
  expect(chain.sent.length - before).toBe(1);
  expect(signatures).toBe(1);
  await spent(7);
  await counts(1, 7n);
});

for (const keyed of [true, false]) {
  test(`8 custody second leg with keyed=${keyed} pays once`, async () => {
    await grant();
    signerMode = 'challenge';
    expect((await authorizedPost(send, keyed ? payment : { tx })).status).toBe(200);
    expect(signatures).toBe(1);
    expect(chain.sent.length - before).toBe(1);
    await spent(7);
    await counts(1, 7n);
  });
}

async function requestHash() {
  const { rows } = await database.query(
    'select request_hash from wallet_signatures where principal_did=$1', [agent.did]
  );
  return rows[0].request_hash;
}

test('9 legacy request hash is stable', async () => {
  expect((await signed(send, { tx })).status).toBe(200);
  expect(await requestHash()).toBe('840469da19f8b92d09e1943d0dc3e89494850c2cafe08c5eac08ff0ff07f46cb');
});

test('unsigned failure releases accounting and budget', async () => {
  await grant();
  signerMode = 'fail';
  expect((await signed(send, payment)).status).toBe(502);
  await spent(0);
  await counts(0, 0n);
  signerMode = 'normal';
  expect((await signed(send, payment)).status).toBe(200);
  expect(chain.sent.length - before).toBe(1);
  await spent(7);
});

test('sign replays identical bytes without broadcasting', async () => {
  const path = '/v1/agent/sign';
  const first = await signed(path, payment);
  expect(first.status).toBe(200);
  expect(first.body.signed_tx).toBeTypeOf('string');
  expect(await signed(path, payment)).toMatchObject({
    status: 200, body: { signed_tx: first.body.signed_tx, replayed: true },
  });
  expect(chain.sent.length - before).toBe(0);
  expect(signatures).toBe(1);
  await counts(1, 7n);
});

test('approve compares encoded calldata and scopes keys by route', async () => {
  const path = '/v1/agent/approve';
  const approval = { token, spender: to, amount: '7', idempotency_key: payment.idempotency_key };
  expect((await signed(send, payment)).status).toBe(200);
  const first = await signed(path, approval);
  expect(first.status).toBe(200);
  expect(await signed(path, approval)).toMatchObject({ status: 200, body: { replayed: true } });
  expect(await signed(path, { ...approval, amount: '8' })).toMatchObject({
    status: 409, body: { error: 'idempotency_key_reused' },
  });
  expect(chain.sent.length - before).toBe(2);
  await counts(2, 7n);
});

test('an outstanding challenge cannot sign for another key at the same nonce', async () => {
  signerMode = 'challenge';
  const pending = await signed(send, payment);
  expect(pending.body.error).toBe('agent_reauthorization_required');
  const other = { ...payment, idempotency_key: 'payment-2' };
  signerMode = 'normal';
  expect((await signed(send, other)).status).toBe(409);
  expect(signatures).toBe(0);
  expect((await signed(send, payment, pending.body.signing_request)).status).toBe(200);
  const second = await signed(send, other);
  expect(second.status).toBe(200);
  expect(await signed(send, other)).toMatchObject({
    status: 200, body: { tx_hash: second.body.tx_hash, replayed: true },
  });
  expect(signatures).toBe(2);
  expect(chain.sent.length - before).toBe(2);
  await counts(2, 14n);
});

test('unkeyed lost answer names the transaction before the daily cap check', async () => {
  await database.query('update agent_policies set max_daily_value_wei=7 where did=$1', [agent.did]);
  loseAnswer = true;
  const first = await signed(send, { tx });
  expect(first.status).toBe(202);
  loseAnswer = false;
  expect(await signed(send, { tx })).toMatchObject({
    status: 409, body: { error: 'equal_request_already_made', tx_hash: first.body.tx_hash },
  });
  expect(await signed(send, { ...payment, idempotency_key: 'another-1' })).toMatchObject({
    status: 403, body: { error: 'DAILY_VALUE_CAP' },
  });
  expect(signatures).toBe(1);
  expect(chain.sent.length - before).toBe(1);
  await counts(1, 7n);
});

test('stream open replays by key and checks the encoded payee', async () => {
  const path = '/v1/agent/precompiles/streams/open';
  const body = { payee: to, token, rate_per_second: '1', cap: '7', idempotency_key: 'stream-1' };
  const first = await signed(path, body);
  expect(first.status).toBe(200);
  expect(await signed(path, body)).toEqual({ status: 200, body: { ...first.body, replayed: true } });
  expect(await signed(path, { ...body, payee: token })).toMatchObject({
    status: 409, body: { error: 'idempotency_key_reused' },
  });
  expect(signatures).toBe(1);
  expect(chain.sent.length - before).toBe(1);
});

test('signed evidence still blocks an unkeyed repeat without a stored hash', async () => {
  const first = await signed(send, { tx });
  expect(first.status).toBe(200);
  await database.query(
    `update wallet_signature_reservations set tx_hash=null
     where wallet_id=(select wallet_id from agent_principals where did=$1)`, [agent.did]
  );
  expect(await signed(send, { tx })).toMatchObject({
    status: 409, body: { error: 'equal_request_already_made', tx_hash: first.body.tx_hash },
  });
  expect(signatures).toBe(1);
  expect(chain.sent.length - before).toBe(1);
});

test('changed data on an unsigned challenge conflicts before the rate check', async () => {
  await grant();
  signerMode = 'challenge';
  const pending = await signed(send, payment);
  expect(pending.body.error).toBe('agent_reauthorization_required');
  const changed = { ...payment, tx: { ...tx, data: '0x12345678' } };
  for (const approval of [undefined, pending.body.signing_request]) {
    expect(await signed(send, changed, approval)).toMatchObject({
      status: 409, body: { error: 'idempotency_key_reused' },
    });
  }
  expect(signatures).toBe(0);
  await spent(0);
  signerMode = 'normal';
  expect((await signed(send, payment, pending.body.signing_request)).status).toBe(200);
  expect(signatures).toBe(1);
  await counts(1, 7n);
  await spent(7);
});

for (const how of ['lost', 'underpriced'] as const) {
  test(`a send that never reached the chain (${how}) is not reported as made`, async () => {
    refuseSend = how;
    const first = await signed(send, payment);
    expect(first.status).not.toBe(200);
    expect(chain.sent.length - before).toBe(0);
    const still = await signed(send, payment);
    expect.soft(still.status).not.toBe(200);
    refuseSend = null;
    const again = await signed(send, payment);
    expect.soft(again.status).toBe(200);
    expect(chain.sent.slice(before).map(t => t.hash)).toEqual([again.body.tx_hash]);
    expect(await signed(send, payment)).toMatchObject({ status: 200, body: { tx_hash: again.body.tx_hash, replayed: true } });
    expect(chain.sent.length - before).toBe(1);
    expect(signatures).toBe(1);
    await counts(1, 7n);
  });
}

test('the nonce of a lost send went to another payment', async () => {
  refuseSend = 'lost';
  const first = await signed(send, payment);
  expect(first.status).toBe(202);
  refuseSend = null;
  // past the grace period the store gives the nonce of an unknown transaction away
  await database.query("update nonce_outstanding set created_at = now() - interval '1 day' where address = $1", [address]);
  const other = await signed(send, { tx: { ...tx, value: '6' }, idempotency_key: 'payment-2' });
  expect(other.status).toBe(200);
  expect(chain.sent.length - before).toBe(1);
  const again = await signed(send, payment);
  expect.soft(again.status === 200 && again.body.tx_hash === first.body.tx_hash).toBe(false);
  const last = await signed(send, payment);
  expect(last.status).toBe(200);
  expect(chain.sent.slice(before).map(t => t.hash)).toEqual([other.body.tx_hash, last.body.tx_hash]);
  await counts(2, 13n);
});

test('a paid send that cannot be looked up is never paid again', async () => {
  const first = await signed(send, payment);
  expect(first.status).toBe(200);
  refuseSend = 'blind';
  const blind = await signed(send, payment);
  refuseSend = null;
  expect(await signed(send, payment)).toMatchObject({ status: 200, body: { tx_hash: first.body.tx_hash, replayed: true } });
  expect(chain.sent.length - before).toBe(1);
  expect(signatures).toBe(1);
  await counts(1, 7n);
});

test('a payment mined during retry survives a nonce too low refusal', async () => {
  refuseSend = 'lost';
  const first = await signed(send, payment);
  expect(first.status).toBe(202);
  expect(chain.sent).toHaveLength(before);
  refuseSend = null;
  delayedSend = { mined: false, hashReads: 0 };
  const retry = await signed(send, payment);
  delayedSend = undefined;
  const replay = { status: 200, body: { tx_hash: first.body.tx_hash, replayed: true } };
  expect.soft(retry).toMatchObject(replay);
  expect.soft(await signed(send, payment)).toMatchObject(replay);
  expect(chain.sent.slice(before).map(t => t.hash)).toEqual([first.body.tx_hash]);
  expect(signatures).toBe(1);
  await counts(1, 7n);
});

test.each(['receipt', 'member'] as const)('an unanswered second look (%s) keeps the reservation for a later replay', async (outage) => {
  await grant();
  refuseSend = 'lost';
  const first = await signed(send, payment);
  expect(first.status).toBe(202);
  refuseSend = null;
  delayedSend = { outage, mined: false, hashReads: 0 };
  const retry = await signed(send, payment);
  expect(delayedSend.hashReads).toBe(2);
  delayedSend = undefined;
  expect(retry).toMatchObject({
    status: 502,
    body: { error: 'send_failed', tx_hash: first.body.tx_hash, must_not_resubmit: true },
  });
  await spent(7);
  await counts(1, 7n);
  expect(await signed(send, payment)).toMatchObject({
    status: 200, body: { tx_hash: first.body.tx_hash, replayed: true },
  });
  expect(chain.sent.slice(before).map(t => t.hash)).toEqual([first.body.tx_hash]);
  expect(signatures).toBe(1);
});

for (const [name, missing] of [
  ['a refused repeat refunds only its custody budget reservation', false],
  ['a missing custody budget row still lets a refused repeat free its payment', true],
] as const) {
  test(name, async () => {
    await database.query('update agent_policies set max_tx_value_wei=1 where did=$1', [agent.did]);
    await agents.addBudget({ did: agent.did, capWei: 20n, expiresAt: new Date(Date.now() + 600_000) });
    refuseSend = 'lost';
    const first = await signed(send, payment);
    expect(first.status).toBe(202);
    expect(chain.sent).toHaveLength(before);
    await spent(7);
    refuseSend = null;
    await database.query("update nonce_outstanding set created_at = now() - interval '1 day' where address = $1", [address]);
    const other = await signed(send, { tx: { ...tx, value: '6' }, idempotency_key: 'payment-2' });
    expect(other.status).toBe(200);
    expect((await agents.listActiveBudgets(agent.did))[0]?.spent_wei).toBe(13n);

    if (missing) {
      // Simulate a stop after the refund committed but before signature removal.
      const { rows } = await database.query(
        'select id from custody_budget_reservations where did=$1 and value_wei=7', [agent.did]
      );
      await agents.releaseCustodyBudgetReservation(rows[0].id, agent.did);
      await spent(6);
    }
    expect(await signed(send, payment)).toMatchObject({ status: 409, body: { error: 'nonce_consumed' } });
    await spent(6);
    await counts(1, 6n);
    expect(chain.sent.slice(before).map(t => t.hash)).toEqual([other.body.tx_hash]);

    const fresh = await signed(send, payment);
    expect(fresh.status).toBe(200);
    expect(fresh.body.tx_hash).not.toBe(first.body.tx_hash);
    expect(chain.sent.slice(before).map(t => t.hash)).toEqual([other.body.tx_hash, fresh.body.tx_hash]);
    await counts(2, 13n);
  });
}

test('a failed custody refund cannot lock a repeat refused for insufficient funds', async () => {
  await grant();
  refuseSend = 'lost';
  expect((await signed(send, payment)).status).toBe(202);
  await spent(7);
  refuseSend = null;
  chain.balances.set(address, 7n);
  const release = vi.spyOn(agents, 'releaseCustodyBudgetReservation').mockRejectedValueOnce(new Error('refund failed'));
  try {
    const retry = await signed(send, payment);
    expect(retry).toMatchObject({ status: 502, body: { error: 'send_failed' } });
    expect(retry.body).not.toHaveProperty('tx_hash');
    expect(release).toHaveBeenCalledOnce();
    await counts(0, 0n);
    await spent(7);
    expect(chain.sent).toHaveLength(before);
  } finally {
    release.mockRestore();
  }
});

test('rolls back the refund if freeing a refused replay fails and charges an accepted retry once', async () => {
  await grant();
  refuseSend = 'lost';
  const first = await signed(send, payment);
  expect(first.status).toBe(202);
  await spent(7);
  await counts(1, 7n);
  refuseSend = null;
  chain.balances.set(address, 7n);
  await database.query(`
    create function fail_replay_free() returns trigger language plpgsql as $$
    begin
      if exists (select 1 from agent_budgets where spent_wei = 0 and did =
          (select principal_did from wallet_signatures where id = OLD.signature_id)) then
        raise exception 'fault after refund';
      end if;
      return OLD;
    end $$;
    create trigger fail_replay_free before delete on wallet_signature_reservations
      for each row execute function fail_replay_free()
  `);
  try {
    const refused = await signed(send, payment);
    expect(refused.status).toBe(502);
    expect(refused.body).toMatchObject({ detail: 'fault after refund', tx_hash: first.body.tx_hash });
    expect(chain.sent).toHaveLength(before);
    await counts(1, 7n);
    await spent(7);
  } finally {
    await database.query('drop trigger fail_replay_free on wallet_signature_reservations');
    await database.query('drop function fail_replay_free()');
  }
  chain.balances.set(address, 10n ** 18n);
  const repeat = await signed(send, payment);
  expect(repeat.status).toBe(200);
  expect(repeat.body).toMatchObject({ replayed: true, tx_hash: first.body.tx_hash });
  expect(chain.sent.slice(before).map(t => t.hash)).toEqual([first.body.tx_hash]);
  expect(signatures).toBe(1);
  await counts(1, 7n);
  await spent(7);
});
