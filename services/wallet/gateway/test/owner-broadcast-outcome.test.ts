import { randomBytes, randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { FastifyInstance } from 'fastify';
import { keccak256, parseTransaction, recoverTransactionAddress, type Hex } from 'viem';
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import type { WalletRow } from '../src/db/wallets.js';
import { newAgentKey, startIdentityProvider, type IdentityProvider } from './support/identity.js';
import { startPostgres, type EphemeralPostgres } from './support/postgres.js';

let idp: IdentityProvider;
let pg: EphemeralPostgres;
let app: FastifyInstance;
let rpcServer: Server;
let database: typeof import('../src/db/pool.js');
let rpc: typeof import('../src/rpc/pool.js');
const latestCounts = new Map<string, number>();
const broadcasts: Hex[] = [];
const lookups: Hex[] = [];
let broadcastError = 'nonce too low';
let estimateError: string | null = null;
let dropEstimate = false;
let balance: bigint | null = null;
let loseReply = false;
const accepted: Hex[] = [];
let hashLookupFails = false;
let heldViaReceipt = false;
let replayReceipt: 'receipted' | 'committed' | 'submitted' | null = null;

beforeAll(async () => {
  rpcServer = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(Buffer.from(chunk));
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
      id: number;
      method: string;
      params: Hex[];
    };
    let result: unknown;
    let error: { code: number; message: string } | undefined;
    switch (body.method) {
      case 'eth_chainId':
        result = '0x7d';
        break;
      case 'eth_blockNumber':
        result = '0x64';
        break;
      case 'eth_getTransactionCount':
        result = `0x${(latestCounts.get(body.params[0]!.toLowerCase()) ?? 0).toString(16)}`;
        break;
      case 'eth_estimateGas':
        if (dropEstimate) return res.destroy();
        if (estimateError) error = { code: -32000, message: estimateError };
        else result = '0x5208';
        break;
      case 'eth_getBlockByNumber':
        result = { number: '0x64', baseFeePerGas: '0x3b9aca00' };
        break;
      case 'eth_maxPriorityFeePerGas':
        result = '0x3b9aca00';
        break;
      case 'eth_sendRawTransaction': {
        const raw = body.params[0]!;
        broadcasts.push(raw);
        if (balance !== null) {
          const tx = parseTransaction(raw);
          if ((tx.value ?? 0n) + tx.gas! * tx.maxFeePerGas! > balance) {
            error = { code: -32000, message: 'insufficient funds for gas * price + value' };
            break;
          }
        }
        const taken = !broadcastError || broadcastError === 'ok';
        if (taken || broadcastError === 'nonce too low') {
          const sender = await recoverTransactionAddress({ serializedTransaction: raw });
          latestCounts.set(sender.toLowerCase(), (parseTransaction(raw).nonce ?? 0) + 1);
        }
        if (taken) {
          accepted.push(raw);
          if (loseReply) return res.destroy();
          result = keccak256(raw);
        } else error = { code: -32000, message: broadcastError };
        break;
      }
      case 'eth_getTransactionByHash':
        lookups.push(body.params[0]!);
        if (hashLookupFails) error = { code: -32000, message: 'transaction lookup unavailable' };
        else result = null;
        break;
      case 'pax_sequencerReceipt':
        result = replayReceipt
          ? { rung: replayReceipt }
          : heldViaReceipt
            ? { rung: 'submitted' }
            : null;
        break;
      default:
        error = { code: -32601, message: 'method not found' };
    }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ jsonrpc: '2.0', id: body.id, ...(error ? { error } : { result }) }));
  });
  await new Promise<void>((resolve) => rpcServer.listen(0, '127.0.0.1', resolve));
  const rpcUrl = `http://127.0.0.1:${(rpcServer.address() as AddressInfo).port}`;
  process.env.RPC_URLS = rpcUrl;
  process.env.HYPERPAXEER_RPC_URL = rpcUrl;
  process.env.SEQUENCER_RPC_URL = rpcUrl;
  process.env.AGENT_JWT_SECRET = randomBytes(32).toString('hex');
  process.env.LOG_LEVEL = 'error';
  idp = await startIdentityProvider();
  process.env.SUPABASE_URL = idp.url;
  pg = await startPostgres();
  database = await import('../src/db/pool.js');
  rpc = await import('../src/rpc/pool.js');
  const { buildApp } = await import('../src/index.js');
  app = await buildApp();
  await app.ready();
}, 120_000);

afterAll(async () => {
  await app?.close();
  rpc?.sharedRpcPool().stop();
  await database?.closePool();
  await pg?.stop();
  await idp?.stop();
  await new Promise<void>((resolve, reject) => {
    if (!rpcServer) return resolve();
    rpcServer.close((error) => (error ? reject(error) : resolve()));
  });
}, 120_000);

beforeEach(() => {
  broadcastError = 'nonce too low';
  estimateError = null;
  dropEstimate = false;
  balance = null;
  loseReply = false;
  accepted.length = 0;
  hashLookupFails = false;
  heldViaReceipt = false;
  replayReceipt = null;
  broadcasts.length = 0;
  lookups.length = 0;
  latestCounts.clear();
});

interface OwnerFixture {
  ownerId: string;
  agent: ReturnType<typeof newAgentKey>;
  ownerWallet: WalletRow;
  agentWallet: WalletRow;
  authorization: string;
}

async function ownerFixture(label: string): Promise<OwnerFixture> {
  const ownerId = randomUUID();
  const agent = newAgentKey(label);
  const agents = await import('../src/db/agents.js');
  const wallets = await import('../src/db/wallets.js');
  await agents.upsertPrincipalOnVerify({
    did: agent.did,
    label,
    keyFingerprint: agent.publicKeyHex.slice(0, 16),
    publicKey: agent.publicKeyHex,
  });
  expect(await agents.claimPrincipal(agent.did, ownerId)).toBe(true);
  const { wallet: ownerWallet } = await wallets.provisionWalletForUser(ownerId);
  const { wallet: agentWallet } = await wallets.provisionWalletForUser(
    wallets.agentWalletUserId(agent.did),
    'agent'
  );
  await agents.setPrincipalWallet(agent.did, agentWallet.id);
  return {
    ownerId,
    agent,
    ownerWallet,
    agentWallet,
    authorization: `Bearer ${await idp.mintUserToken(ownerId)}`,
  };
}

function ownerFund(fixture: OwnerFixture, payload: unknown, key?: string) {
  return app.inject({
    method: 'POST',
    url: `/v1/agents/${encodeURIComponent(fixture.agent.did)}/fund`,
    headers: { authorization: fixture.authorization, ...(key ? { 'idempotency-key': key } : {}) },
    payload,
  });
}

function ownerSweep(fixture: OwnerFixture, payload: unknown, key?: string) {
  return app.inject({
    method: 'POST',
    url: `/v1/agents/${encodeURIComponent(fixture.agent.did)}/sweep`,
    headers: { authorization: fixture.authorization, ...(key ? { 'idempotency-key': key } : {}) },
    payload,
  });
}

async function signatureCount(walletId: string): Promise<number> {
  const result = await database.query<{ count: string }>(
    `select count(*)::text as count from wallet_signatures where wallet_id = $1`,
    [walletId]
  );
  return Number(result.rows[0]!.count);
}

async function fundAndSweepAnswerAHeldBroadcastWith202(): Promise<void> {
  for (const mode of ['broadcast refusal', 'submitted receipt'] as const) {
    heldViaReceipt = mode === 'submitted receipt';
    broadcastError = heldViaReceipt
      ? 'same nonce already receipted or held'
      : 'transaction held at submitted awaiting nonce';
    const ownerId = randomUUID();
    const label = mode === 'broadcast refusal' ? 'owner-held-refusal' : 'owner-held-receipt';
    const agent = newAgentKey(label);
    const agents = await import('../src/db/agents.js');
    const wallets = await import('../src/db/wallets.js');
    await agents.upsertPrincipalOnVerify({
      did: agent.did,
      label,
      keyFingerprint: agent.publicKeyHex.slice(0, 16),
      publicKey: agent.publicKeyHex,
    });
    expect(await agents.claimPrincipal(agent.did, ownerId)).toBe(true);
    const { wallet: ownerWallet } = await wallets.provisionWalletForUser(ownerId);
    const { wallet: agentWallet } = await wallets.provisionWalletForUser(
      wallets.agentWalletUserId(agent.did),
      'agent'
    );
    await agents.setPrincipalWallet(agent.did, agentWallet.id);
    const authorization = `Bearer ${await idp.mintUserToken(ownerId)}`;

    for (const route of ['fund', 'sweep'] as const) {
      const sender = route === 'fund' ? ownerWallet : agentWallet;
      const recipient = route === 'fund' ? agentWallet : ownerWallet;
      const countBefore = broadcasts.length;
      const response = await app.inject({
        method: 'POST',
        url: `/v1/agents/${encodeURIComponent(agent.did)}/${route}`,
        headers: { authorization },
        payload: { amount: '1' },
      });
      expect(response.statusCode, response.body).toBe(202);
      const raw = broadcasts[countBefore]!;
      const hash = keccak256(raw);
      expect(broadcasts).toHaveLength(countBefore + 1);
      expect(response.json()).toEqual({
        status: 'held',
        tx_hash: hash,
        nonce: 0,
        retry: 'poll_receipt',
        poll: 'eth_getTransactionReceipt',
        must_not_resubmit: true,
      });
      const signature = await database.query(
        `select tx_hash from wallet_signatures where wallet_id = $1 and tx_hash = $2`,
        [sender.id, hash]
      );
      expect(signature.rows).toEqual([{ tx_hash: hash }]);
      const walletState = await database.query<{ last_used_at: string | null }>(
        'select last_used_at from wallets where id = $1',
        [sender.id]
      );
      expect(walletState.rows[0]?.last_used_at).toBeNull();
      expect(parseTransaction(raw)).toMatchObject({
        to: recipient.address.toLowerCase(),
        value: 1n,
        nonce: 0,
      });
      expect((await recoverTransactionAddress({ serializedTransaction: raw })).toLowerCase()).toBe(
        sender.address.toLowerCase()
      );
    }
  }
}

async function fundAndSweepAnswerAnUnknownBroadcastOutcomeWith202PollReceipt(): Promise<void> {
  hashLookupFails = true;
  const ownerId = randomUUID();
  const agent = newAgentKey('owner-broadcast');
  const agents = await import('../src/db/agents.js');
  const wallets = await import('../src/db/wallets.js');
  await agents.upsertPrincipalOnVerify({
    did: agent.did,
    label: 'owner-broadcast',
    keyFingerprint: agent.publicKeyHex.slice(0, 16),
    publicKey: agent.publicKeyHex,
  });
  expect(await agents.claimPrincipal(agent.did, ownerId)).toBe(true);
  const { wallet: ownerWallet } = await wallets.provisionWalletForUser(ownerId);
  const { wallet: agentWallet } = await wallets.provisionWalletForUser(
    wallets.agentWalletUserId(agent.did),
    'agent'
  );
  await agents.setPrincipalWallet(agent.did, agentWallet.id);
  const authorization = `Bearer ${await idp.mintUserToken(ownerId)}`;

  for (const route of ['fund', 'sweep'] as const) {
    const sender = route === 'fund' ? ownerWallet : agentWallet;
    const recipient = route === 'fund' ? agentWallet : ownerWallet;
    const countBefore = broadcasts.length;
    const response = await app.inject({
      method: 'POST',
      url: `/v1/agents/${encodeURIComponent(agent.did)}/${route}`,
      headers: { authorization },
      payload: { amount: '1' },
    });
    expect(response.statusCode, response.body).toBe(202);
    expect(broadcasts).toHaveLength(countBefore + 1);
    const raw = broadcasts[countBefore]!;
    const hash = keccak256(raw);
    expect(response.json()).toMatchObject({
      error: 'outcome_unknown',
      tx_hash: hash,
      nonce: 0,
      retry: 'poll_receipt',
      poll: 'eth_getTransactionReceipt',
      must_not_resubmit: true,
      members: 1,
    });
    const signature = await database.query(
      `select tx_hash from wallet_signatures where wallet_id = $1 and tx_hash = $2`,
      [sender.id, hash]
    );
    expect(signature.rows).toEqual([{ tx_hash: hash }]);
    const walletState = await database.query<{ last_used_at: string | null }>(
      'select last_used_at from wallets where id = $1',
      [sender.id]
    );
    expect(walletState.rows[0]?.last_used_at).toBeNull();
    expect(lookups).toContain(hash);
    expect(parseTransaction(raw)).toMatchObject({
      to: recipient.address.toLowerCase(),
      value: 1n,
      nonce: 0,
    });
    expect((await recoverTransactionAddress({ serializedTransaction: raw })).toLowerCase()).toBe(
      sender.address.toLowerCase()
    );
    const outstanding = await database.query(
      'select nonce::text, tx_hash from nonce_outstanding where address = $1',
      [sender.address.toLowerCase()]
    );
    expect(outstanding.rows).toEqual([{ nonce: '0', tx_hash: hash }]);
  }

  broadcastError = 'replacement transaction underpriced';
  for (const route of ['fund', 'sweep']) {
    const countBefore = broadcasts.length;
    const response = await app.inject({
      method: 'POST',
      url: `/v1/agents/${encodeURIComponent(agent.did)}/${route}`,
      headers: { authorization },
      payload: { amount: '2' },
    });
    expect(response.statusCode, response.body).toBe(409);
    expect(response.json()).toMatchObject({ error: 'nonce_conflict', retry: 'prepare' });
    expect(broadcasts).toHaveLength(countBefore + 1);
  }
}

async function fundAndSweepAnswerAConsumedNonceWith409NonceConsumed(): Promise<void> {
  const ownerId = randomUUID();
  const agent = newAgentKey('owner-consumed-nonce');
  const agents = await import('../src/db/agents.js');
  const wallets = await import('../src/db/wallets.js');
  await agents.upsertPrincipalOnVerify({
    did: agent.did,
    label: 'owner-consumed-nonce',
    keyFingerprint: agent.publicKeyHex.slice(0, 16),
    publicKey: agent.publicKeyHex,
  });
  expect(await agents.claimPrincipal(agent.did, ownerId)).toBe(true);
  const { wallet: ownerWallet } = await wallets.provisionWalletForUser(ownerId);
  const { wallet: agentWallet } = await wallets.provisionWalletForUser(
    wallets.agentWalletUserId(agent.did),
    'agent'
  );
  await agents.setPrincipalWallet(agent.did, agentWallet.id);
  const authorization = `Bearer ${await idp.mintUserToken(ownerId)}`;

  for (const route of ['fund', 'sweep'] as const) {
    const sender = route === 'fund' ? ownerWallet : agentWallet;
    const recipient = route === 'fund' ? agentWallet : ownerWallet;
    const countBefore = broadcasts.length;
    const response = await app.inject({
      method: 'POST',
      url: `/v1/agents/${encodeURIComponent(agent.did)}/${route}`,
      headers: { authorization },
      payload: { amount: '1' },
    });
    expect(response.statusCode, response.body).toBe(409);
    expect(response.json()).toEqual({
      error: 'nonce_consumed',
      retry: 'prepare',
      nonce: 0,
      member: null,
      members: 1,
    });
    expect(broadcasts).toHaveLength(countBefore + 1);
    const raw = broadcasts[countBefore]!;
    const hash = keccak256(raw);
    expect(lookups).toContain(hash);
    expect(parseTransaction(raw)).toMatchObject({
      to: recipient.address.toLowerCase(),
      value: 1n,
      nonce: 0,
    });
    expect((await recoverTransactionAddress({ serializedTransaction: raw })).toLowerCase()).toBe(
      sender.address.toLowerCase()
    );
    const outstanding = await database.query(
      'select nonce::text, tx_hash from nonce_outstanding where address = $1',
      [sender.address.toLowerCase()]
    );
    expect(outstanding.rows).toEqual([{ nonce: '0', tx_hash: hash }]);
  }
}

test(
  'fund and sweep answer an unknown broadcast outcome with 202 poll_receipt',
  fundAndSweepAnswerAnUnknownBroadcastOutcomeWith202PollReceipt
);
test(
  'fund and sweep answer a consumed nonce with 409 nonce_consumed',
  fundAndSweepAnswerAConsumedNonceWith409NonceConsumed
);
test('fund and sweep answer a held broadcast with 202 held', fundAndSweepAnswerAHeldBroadcastWith202);

test('(a) one key twice one after the other broadcasts once and keeps one row', async () => {
  const fixture = await ownerFixture('owner-key-sequential');
  broadcastError = 'ok';
  replayReceipt = 'receipted';
  const first = await ownerFund(fixture, { amount: '1' }, 'key-a');
  const countAfterFirst = broadcasts.length;
  const rowsAfterFirst = await signatureCount(fixture.ownerWallet.id);
  const second = await ownerFund(fixture, { amount: '1' }, 'key-a');
  expect(first.statusCode).toBe(200);
  expect(second.statusCode).toBe(200);
  expect(second.json().tx_hash).toBe(first.json().tx_hash);
  expect(broadcasts).toHaveLength(countAfterFirst);
  expect(await signatureCount(fixture.ownerWallet.id)).toBe(rowsAfterFirst);
});

test('(b) one key twice at once broadcasts once', async () => {
  const fixture = await ownerFixture('owner-key-concurrent');
  broadcastError = 'ok';
  replayReceipt = 'receipted';
  const responses = await Promise.all([
    ownerFund(fixture, { amount: '1' }, 'key-concurrent'),
    ownerFund(fixture, { amount: '1' }, 'key-concurrent'),
  ]);
  expect(responses.map((response) => response.statusCode)).toEqual([200, 200]);
  expect(responses[0]!.json().tx_hash).toBe(responses[1]!.json().tx_hash);
  expect(broadcasts).toHaveLength(1);
});

test('(c) two keys same amount and agent broadcast twice with two hashes', async () => {
  const fixture = await ownerFixture('owner-two-keys');
  broadcastError = 'ok';
  replayReceipt = 'receipted';
  const first = await ownerFund(fixture, { amount: '1' }, 'key-one');
  const second = await ownerFund(fixture, { amount: '1' }, 'key-two');
  expect(first.statusCode).toBe(200);
  expect(second.statusCode).toBe(200);
  expect(broadcasts).toHaveLength(2);
  expect(new Set([first.json().tx_hash, second.json().tx_hash]).size).toBe(2);
});

test('(d) two agents same amount and two keys broadcast twice', async () => {
  const firstFixture = await ownerFixture('owner-agent-one');
  const secondFixture = await ownerFixture('owner-agent-two');
  broadcastError = 'ok';
  replayReceipt = 'receipted';
  const first = await ownerFund(firstFixture, { amount: '1' }, 'agent-key-one');
  const second = await ownerFund(secondFixture, { amount: '1' }, 'agent-key-two');
  expect(first.statusCode).toBe(200);
  expect(second.statusCode).toBe(200);
  expect(broadcasts).toHaveLength(2);
});

test('(e) same key with another amount is refused without a second broadcast', async () => {
  const fixture = await ownerFixture('owner-retarget');
  broadcastError = 'ok';
  replayReceipt = 'receipted';
  const first = await ownerFund(fixture, { amount: '1' }, 'retarget-key');
  const second = await ownerFund(fixture, { amount: '2' }, 'retarget-key');
  expect(first.statusCode).toBe(200);
  expect(second.statusCode).toBe(502);
  expect(second.json().error).toBe('send_failed');
  expect(broadcasts).toHaveLength(1);
});

test('(f) a definite chain refusal can be retried once with the same key', async () => {
  const fixture = await ownerFixture('owner-rejected-retry');
  broadcastError = 'insufficient funds for gas * price + value';
  const refused = await ownerFund(fixture, { amount: '1' }, 'retry-key');
  const refusedRaw = broadcasts[0]!;
  broadcastError = 'ok';
  replayReceipt = 'receipted';
  const retried = await ownerFund(fixture, { amount: '1' }, 'retry-key');
  const retriedRaw = broadcasts[1]!;
  expect(refused.statusCode).toBe(422);
  expect(retried.statusCode).toBe(200);
  expect(broadcasts).toHaveLength(2);
  expect(retried.json().tx_hash).toBe(keccak256(retriedRaw));
  expect(keccak256(retriedRaw) !== keccak256(refusedRaw)).toBe(
    Buffer.compare(Buffer.from(retriedRaw.slice(2), 'hex'), Buffer.from(refusedRaw.slice(2), 'hex')) !== 0
  );
});

test('(g) an unknown outcome replay stays held and never broadcasts again', async () => {
  const fixture = await ownerFixture('owner-unknown-replay');
  broadcastError = 'nonce too low';
  hashLookupFails = true;
  const first = await ownerFund(fixture, { amount: '1' }, 'unknown-key');
  const rowsAfterFirst = await signatureCount(fixture.ownerWallet.id);
  hashLookupFails = false;
  replayReceipt = null;
  const second = await ownerFund(fixture, { amount: '1' }, 'unknown-key');
  expect(first.statusCode).toBe(202);
  expect(second.statusCode).toBe(202);
  expect(second.json()).toMatchObject({
    error: 'outcome_unknown',
    tx_hash: first.json().tx_hash,
    retry: 'poll_receipt',
    poll: 'eth_getTransactionReceipt',
    must_not_resubmit: true,
  });
  expect(second.json().outcome_url).toBeUndefined();
  expect(broadcasts).toHaveLength(1);
  expect(await signatureCount(fixture.ownerWallet.id)).toBe(rowsAfterFirst);
});

test('(h) the same no-key body twice sends once and returns 502 on the second request', async () => {
  const fixture = await ownerFixture('owner-no-key');
  broadcastError = 'ok';
  replayReceipt = 'receipted';
  const first = await ownerFund(fixture, { amount: '1' });
  const second = await ownerFund(fixture, { amount: '1' });
  expect(first.statusCode).toBe(200);
  expect(second.statusCode).toBe(502);
  expect(second.json().error).toBe('send_failed');
  expect(broadcasts).toHaveLength(1);
});

test('(i) sweep covers keyed replay, distinct keys, and no-key refusal', async () => {
  const fixture = await ownerFixture('owner-sweep-cases');
  broadcastError = 'ok';
  replayReceipt = 'receipted';
  const first = await ownerSweep(fixture, { amount: '1' }, 'sweep-replay');
  const second = await ownerSweep(fixture, { amount: '1' }, 'sweep-replay');
  expect(first.statusCode).toBe(200);
  expect(second.statusCode).toBe(200);
  expect(second.json().tx_hash).toBe(first.json().tx_hash);
  const third = await ownerSweep(fixture, { amount: '1' }, 'sweep-one');
  const fourth = await ownerSweep(fixture, { amount: '1' }, 'sweep-two');
  expect(third.statusCode).toBe(200);
  expect(fourth.statusCode).toBe(200);
  expect(new Set([third.json().tx_hash, fourth.json().tx_hash]).size).toBe(2);
  const fifth = await ownerSweep(fixture, { amount: '1' });
  const sixth = await ownerSweep(fixture, { amount: '1' });
  expect(fifth.statusCode).toBe(200);
  expect(sixth.statusCode).toBe(502);
  expect(broadcasts).toHaveLength(4);
});

test('keyed replay of a submitted transaction is held without a second signature row', async () => {
  const fixture = await ownerFixture('owner-held-replay');
  broadcastError = 'ok';
  replayReceipt = 'receipted';
  const first = await ownerFund(fixture, { amount: '1' }, 'held-key');
  const rowsAfterFirst = await signatureCount(fixture.ownerWallet.id);
  replayReceipt = 'submitted';
  const second = await ownerFund(fixture, { amount: '1' }, 'held-key');
  expect(first.statusCode).toBe(200);
  expect(second.statusCode).toBe(202);
  expect(second.json()).toMatchObject({
    status: 'held',
    tx_hash: first.json().tx_hash,
    retry: 'poll_receipt',
    poll: 'eth_getTransactionReceipt',
    must_not_resubmit: true,
  });
  expect(second.json().outcome_url).toBeUndefined();
  expect(broadcasts).toHaveLength(1);
  expect(await signatureCount(fixture.ownerWallet.id)).toBe(rowsAfterFirst);
});

test('a refused sweep can be sent again with the same key', async () => {
  const fixture = await ownerFixture('owner-sweep-rejected-retry');
  broadcastError = 'insufficient funds for gas * price + value';
  const refused = await ownerSweep(fixture, { amount: '1' }, 'sweep-retry-key');
  expect(refused.statusCode).toBe(422);
  expect(await signatureCount(fixture.agentWallet.id)).toBe(0);
  broadcastError = 'ok';
  replayReceipt = 'receipted';
  const retried = await ownerSweep(fixture, { amount: '1' }, 'sweep-retry-key');
  expect(retried.statusCode, retried.body).toBe(200);
  expect(broadcasts).toHaveLength(2);
  expect(retried.json().tx_hash).toBe(keccak256(broadcasts[1]!));
});

test.each(['fund', 'sweep'] as const)(
  'a %s whose nonce another transaction took is really sent again with the same key',
  async (route) => {
    const fixture = await ownerFixture(`owner-consumed-retry-${route}`);
    const send = route === 'fund' ? ownerFund : ownerSweep;
    const first = await send(fixture, { amount: '1' }, 'consumed-key');
    expect(first.statusCode).toBe(409);
    broadcastError = 'ok';
    replayReceipt = 'receipted';
    const retried = await send(fixture, { amount: '1' }, 'consumed-key');
    expect(retried.statusCode, retried.body).toBe(200);
    expect(broadcasts).toHaveLength(2);
  }
);

test('the server names the transfer key and lets the wallet page send it', async () => {
  const health = await app.inject({ method: 'GET', url: '/healthz' });
  expect(health.json().capabilities).toContain('transfer-idempotency-key');
  const allowed = await app.inject({
    method: 'OPTIONS',
    url: '/v1/agents/x/fund',
    headers: {
      origin: 'https://paxportwallet.com',
      'access-control-request-method': 'POST',
      'access-control-request-headers': 'authorization,content-type,idempotency-key',
    },
  });
  expect(String(allowed.headers['access-control-allow-headers']).toLowerCase()).toContain('idempotency-key');
});

async function reservationCount(walletId: string): Promise<number> {
  const { rows } = await database.query<{ count: number }>(
    'select count(*)::int as count from wallet_signature_reservations where wallet_id = $1',
    [walletId]
  );
  return rows[0]!.count;
}

for (const route of ['sweep', 'fund'] as const) {
  const send = route === 'fund' ? ownerFund : ownerSweep;
  const sender = (fixture: OwnerFixture) =>
    route === 'fund' ? fixture.ownerWallet : fixture.agentWallet;

  test(`${route} refuses the whole balance twice and accepts one smaller transfer`, async () => {
    const fixture = await ownerFixture(`owner-balance-${route}`);
    const wallet = sender(fixture);
    balance = 10n ** 18n;
    broadcastError = 'ok';
    const body = { amount: balance.toString() };
    for (const attempt of [1, 2]) {
      const response = await send(fixture, body, 'whole-balance');
      expect(response.statusCode).toBe(422);
      expect(response.json()).toEqual({
        error: 'insufficient_funds',
        message: expect.stringMatching(/nothing was sent.*PAX.*fee/i),
      });
      expect(response.body).not.toContain('gas * price');
      expect(broadcasts).toHaveLength(attempt);
      expect(accepted).toHaveLength(0);
      expect(await reservationCount(wallet.id)).toBe(0);
      expect(await signatureCount(wallet.id)).toBe(0);
    }
    const tx = parseTransaction(broadcasts[0]!);
    const smaller = balance - tx.gas! * tx.maxFeePerGas!;
    const sent = await send(fixture, { amount: smaller.toString() }, 'less-fee');
    expect(sent.statusCode).toBe(200);
    expect(broadcasts).toHaveLength(3);
    expect(accepted).toHaveLength(1);
    expect(sent.json().tx_hash).toBe(keccak256(accepted[0]!));
    const from = await recoverTransactionAddress({ serializedTransaction: accepted[0]! });
    expect(from.toLowerCase()).toBe(wallet.address.toLowerCase());
    expect(parseTransaction(accepted[0]!).value).toBe(smaller);
  });

  test(`${route} keeps the node's final rejection private`, async () => {
    const fixture = await ownerFixture(`owner-rejection-${route}`);
    broadcastError = 'intrinsic gas too low: private diagnostic';
    const response = await send(fixture, { amount: '1' }, 'chain-refusal');
    expect(response.statusCode).toBe(422);
    expect(response.json()).toEqual({
      error: 'send_rejected',
      message: expect.stringMatching(/nothing was sent/i),
    });
    expect(response.body).not.toContain(broadcastError);
    expect(await reservationCount(sender(fixture).id)).toBe(0);
  });

  test.each([
    ['insufficient funds for transfer', 422, 'insufficient_funds'],
    ['execution reverted: private diagnostic', 422, 'simulation_failed'],
    ['server busy', 503, 'rpc_unavailable'],
  ] as const)(`${route} handles %s before signing`, async (message, status, code) => {
    const fixture = await ownerFixture(`owner-estimate-${route}`);
    estimateError = message;
    const response = await send(fixture, { amount: '1' }, 'estimate-error');
    expect(response.statusCode).toBe(status);
    expect(response.json()).toEqual({
      error: code,
      message: status === 422
        ? expect.stringMatching(/nothing was sent/i)
        : 'RPC nodes unavailable. Please try again.',
    });
    expect(response.body).not.toContain(message);
    expect(broadcasts).toHaveLength(0);
    expect(await signatureCount(sender(fixture).id)).toBe(0);
    expect(await reservationCount(sender(fixture).id)).toBe(0);
  });

  test(`${route} returns 503 when the estimate connection drops`, async () => {
    const fixture = await ownerFixture(`owner-offline-${route}`);
    dropEstimate = true;
    try {
      const response = await send(fixture, { amount: '1' }, 'estimate-offline');
      expect(response.statusCode).toBe(503);
      expect(response.json()).toEqual({
        error: 'rpc_unavailable',
        message: 'RPC nodes unavailable. Please try again.',
      });
      expect(broadcasts).toHaveLength(0);
      expect(await reservationCount(sender(fixture).id)).toBe(0);
    } finally {
      dropEstimate = false;
      await rpc.sharedRpcPool().checkHealth();
    }
  });

  test(`${route} never resubmits after the node accepts but drops the reply`, async () => {
    const fixture = await ownerFixture(`owner-lost-${route}`);
    broadcastError = 'ok';
    loseReply = true;
    const first = await send(fixture, { amount: '1' }, 'lost-answer');
    loseReply = false;
    estimateError = 'insufficient funds';
    const again = await send(fixture, { amount: '1' }, 'lost-answer');
    expect(broadcasts).toHaveLength(1);
    expect(accepted).toHaveLength(1);
    expect(await reservationCount(sender(fixture).id)).toBe(1);
    for (const response of [first, again]) {
      expect(response.statusCode).toBe(202);
      expect(response.json()).toMatchObject({
        error: 'outcome_unknown',
        tx_hash: keccak256(accepted[0]!),
        retry: 'poll_receipt',
        must_not_resubmit: true,
      });
    }
  });
}

test('the owner can sweep after freeze, read_only reset and removal of all rules', async () => {
  const fixture = await ownerFixture('owner-frozen-sweep');
  const { agent: { did }, ownerId } = fixture;
  const agents = await import('../src/db/agents.js');
  expect(await agents.setPrincipalFrozen(did, false, ownerId)).toBe(true);
  await agents.upsertPolicy(did, { mode: 'full' }, ownerId, ownerId);
  const rule = await agents.addRule(
    { did, effect: 'allow', subject: 'selector', value: '0x12345678', createdBy: ownerId },
    ownerId
  );
  expect(await agents.setPrincipalFrozen(did, true, ownerId)).toBe(true);
  await agents.upsertPolicy(did, { mode: 'read_only' }, ownerId, ownerId);
  expect(await agents.deleteRule(did, rule!.id, ownerId)).toBe(true);
  expect((await agents.findPrincipal(did))?.is_frozen).toBe(true);
  expect((await agents.getPolicy(did))?.mode).toBe('read_only');
  expect(await agents.listRules(did)).toEqual([]);

  broadcastError = 'ok';
  const swept = await ownerSweep(fixture, { amount: '1' }, 'frozen-sweep');
  expect(swept.statusCode).toBe(200);
  expect(accepted).toHaveLength(1);
  expect(swept.json()).toMatchObject({
    from: fixture.agentWallet.address,
    to: fixture.ownerWallet.address,
    tx_hash: keccak256(accepted[0]!),
  });
});
