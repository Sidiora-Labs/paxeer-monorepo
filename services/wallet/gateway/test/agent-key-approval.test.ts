import { execFileSync, spawn } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import { TestChain } from './support/chain.js';
import { startCustodyAuthority } from './support/custody.js';
import { newAgentKey, startIdentityProvider, type IdentityProvider } from './support/identity.js';
import { startPostgres, type EphemeralPostgres } from './support/postgres.js';

const adminToken = randomBytes(32).toString('hex');
const chain = new TestChain(125);
let identity: IdentityProvider;
let custody: Awaited<ReturnType<typeof startCustodyAuthority>>;
let postgres: EphemeralPostgres;
let app: FastifyInstance;
let database: typeof import('../src/db/pool.js');
let authority: typeof import('../src/agent/authority.js');
let wallets: typeof import('../src/db/wallets.js');
let routes: typeof import('../src/routes/wallet.js');
let gateway: string;
let dir: string;

beforeAll(async () => {
  identity = await startIdentityProvider();
  await chain.start();
  custody = await startCustodyAuthority(identity, chain.url);
  dir = dirname(custody.env.WALLET_CUSTODY_INVENTORY_FILE);
  execFileSync('go', ['build', '-o', join(dir, 'inventory'), './cmd/inventory'], {
    cwd: fileURLToPath(new URL('../../attestor/', import.meta.url)),
  });
  writeFileSync(join(dir, 'admin'), adminToken, { mode: 0o600 });
  Object.assign(process.env, custody.env, {
    SUPABASE_URL: identity.url,
    HYPERPAXEER_RPC_URL: chain.url,
    RPC_URLS: chain.url,
    SEQUENCER_RPC_URL: chain.url,
    HYPERPAXEER_CHAIN_ID: String(chain.chainId),
    GATEWAY_ADMIN_TOKEN: adminToken,
    AGENT_JWT_SECRET: randomBytes(32).toString('hex'),
    LOG_LEVEL: 'error',
  });
  postgres = await startPostgres();
  database = await import('../src/db/pool.js');
  authority = await import('../src/agent/authority.js');
  wallets = await import('../src/db/wallets.js');
  routes = await import('../src/routes/wallet.js');
  const { buildApp } = await import('../src/index.js');
  app = await buildApp();
  gateway = await app.listen({ port: 0 });
});

afterAll(async () => {
  await app?.close();
  routes?.provisionDepsFromEnv()?.attestors?.close();
  wallets?.defaultWalletAttestors()?.stop();
  await authority?.stopWalletInventoryRefresh();
  await database?.closePool();
  await postgres?.stop();
  await custody?.stop();
  await chain.stop();
  await identity?.stop();
});

function startInventory(state: string, interval: string) {
  return spawn(join(dir, 'inventory'), ['serve'], {
    env: {
      WALLET_INVENTORY_GATEWAY_URL: gateway,
      WALLET_INVENTORY_ADMIN_TOKEN_FILE: join(dir, 'admin'),
      WALLET_INVENTORY_PRIVATE_KEY_FILE: custody.env.WALLET_IDENTITY_BINDING_PRIVATE_KEY_FILE,
      WALLET_INVENTORY_ISSUER: `${identity.url}/auth/v1`,
      WALLET_INVENTORY_TENANT: custody.env.WALLET_IDENTITY_BINDING_TENANT,
      WALLET_INVENTORY_STATE_DIR: state,
      WALLET_INVENTORY_INTERVAL: interval,
      WALLET_INVENTORY_RENEWAL_MARGIN: '1m',
      WALLET_INVENTORY_LISTEN_ADDR: `${new URL(gateway).hostname}:0`,
    },
  });
}

// Keep the real service's state across rounds, pausing between them so a slow
// key generation cannot accidentally receive another approval during the test.
async function round() {
  const state = join(dir, 'approver');
  const journal = join(state, 'journal.ndjson');
  const count = () => existsSync(journal)
    ? readFileSync(journal, 'utf8').split('\n').filter(line => line.includes('"kind":"round"')).length
    : 0;
  const before = count();
  const service = startInventory(state, '1s');
  const stopped = once(service, 'exit');
  let diagnostic = '';
  service.stderr.on('data', chunk => { diagnostic += chunk; });
  try {
    const deadline = Date.now() + 20_000;
    while (count() === before) {
      if (service.exitCode !== null || diagnostic || Date.now() > deadline)
        throw new Error(`inventory round failed: ${diagnostic}`);
      await delay(10);
    }
  } finally {
    service.kill('SIGTERM');
    await stopped;
  }
  expect(count()).toBe(before + 1);
}

async function agent(label: string) {
  const key = newAgentKey(label);
  const agents = await import('../src/db/agents.js');
  const { agentRequestDigest } = await import('../src/agent/verify.js');
  await agents.upsertPrincipalOnVerify({
    did: key.did, label, keyFingerprint: key.publicKeyHex.slice(0, 16), publicKey: key.publicKeyHex,
  });
  await agents.setPrincipalFrozen(key.did, false);
  const user = wallets.agentWalletUserId(key.did);
  const url = '/v1/agent/provision';
  const payload = JSON.stringify({ stage: 'wallet' });
  return {
    user, kind: 'agent', owner: `agent:${key.publicKeyHex}`,
    id: (generation = 0) => `wallet:${user}:agent:secp256k1:${generation}`,
    request() {
      const nonce = randomBytes(16);
      const expiry = BigInt(Math.floor(Date.now() / 1000) + 300);
      const digest = agentRequestDigest({
        method: `POST ${url}`, keyId: key.did, nonce, expiry, body: Buffer.from(payload),
      });
      return app.inject({
        method: 'POST', url, payload,
        headers: {
          'content-type': 'application/json',
          'x-agent-key': key.did,
          'x-agent-nonce': nonce.toString('hex'),
          'x-agent-expires': expiry.toString(),
          'x-agent-signature': key.sign(digest),
        },
      });
    },
  };
}

function standard() {
  const user = randomUUID();
  return {
    user, kind: 'standard', owner: user,
    id: () => `wallet:${user}:standard:secp256k1:0`,
    async request() {
      return app.inject({
        method: 'POST', url: '/v1/wallet/provision', payload: { stage: 'wallet' },
        headers: { authorization: `Bearer ${await identity.mintUserToken(user)}` },
      });
    },
  };
}

type Subject = Awaited<ReturnType<typeof agent>> | ReturnType<typeof standard>;

async function seed(subject: Subject) {
  await database.query(
    'insert into account_provisioning (user_id, kind, evm_key_id) values ($1, $2, $3)',
    [subject.user, subject.kind, subject.id()]
  );
}

async function row(subject: Subject) {
  const { rows } = await database.query(
    'select * from account_provisioning where user_id = $1 and kind = $2',
    [subject.user, subject.kind]
  );
  return rows[0]!;
}

function admission(id: string) {
  return authority.loadWalletInventory().keys.find(entry => entry.key_id === id);
}

function pending(response: Awaited<ReturnType<Subject['request']>>) {
  expect(response.statusCode, response.json().error).toBe(503);
  expect(response.json().error).toBe('custody_inventory_pending');
}

test('approves a new agent within five seconds at a 30 second interval', async () => {
  const a = await agent('wake');
  const db = await import('../src/db/custodyInventory.js');
  const read = vi.spyOn(db, 'loadInventoryProvisioning');
  const service = startInventory(join(dir, 'approver'), '30s');
  const stopped = once(service, 'exit');
  try {
    await vi.waitFor(() => expect(read).toHaveBeenCalled(), { timeout: 10_000 });
    await read.mock.results[0]!.value;
    const start = performance.now();
    pending(await a.request());
    await vi.waitFor(() => expect(admission(a.id())?.operations).toEqual(['generate']),
      { interval: 10, timeout: 8000 });
    const elapsed = performance.now() - start;
    console.log(`Request to inventory approval at 30s interval: ${elapsed.toFixed(1)} ms`);
    expect(elapsed).toBeLessThan(5000);
    expect(admission(a.id())?.owner).toBe(a.owner);
    // Stopped before it saved the approval, the service would spend the next
    // test's only round on posting this document again.
    await vi.waitFor(() => expect(readFileSync(join(dir, 'approver', 'journal.ndjson'), 'utf8')).toContain(a.id()),
      { interval: 10, timeout: 5000 });
  } finally {
    service.kill('SIGTERM');
    await stopped;
    read.mockRestore();
  }
});

test('a pending generation older than one hour is still approved', async () => {
  const person = standard();
  await database.query(
    `insert into account_provisioning (user_id, kind, evm_key_id, created_at)
     values ($1, $2, $3, now() - interval '2 hours')`, [person.user, person.kind, person.id()]
  );
  await round();
  expect(admission(person.id())).toMatchObject({ owner: person.user, operations: ['generate'] });
});

test('a new agent gets its wallet after one approval and signing after the next', async () => {
  const a = await agent('fresh');
  pending(await a.request());
  const reserved = await row(a);
  await round();
  const approved = admission(a.id());
  const response = await a.request();
  expect(response.statusCode, response.json().error).toBe(202);
  expect(reserved).toMatchObject({ evm_key_generation: 0, evm_key_id: a.id(), evm_key_owner: a.owner });
  expect(approved).toMatchObject({ owner: a.owner, operations: ['generate'] });
  const generated = await row(a);
  expect(generated).toMatchObject({
    state: 'evm_key', wallet_id: response.json().wallet.id, evm_key_id: a.id(), evm_key_owner: a.owner,
  });
  await round();
  expect(admission(a.id())).toMatchObject({
    owner: a.owner, public_key: generated.evm_public_key, operations: ['sign', 'refresh'],
  });
});

test('a stuck agent moves once without changing other pending wallets', async () => {
  const stuck = await agent('stuck');
  const other = await agent('other');
  const person = standard();
  for (const subject of [stuck, other, person]) await seed(subject);
  await round();
  const original = await row(stuck);
  expect(original).toMatchObject({
    state: 'new', evm_key_generation: 0, evm_key_owner: null, evm_public_key: null,
  });
  const old = admission(stuck.id());
  expect(old).toMatchObject({ owner: stuck.user, public_key: '', operations: ['generate'] });
  const others = async () => Promise.all([row(other), row(person)]);
  const before = await others();
  const generate = vi.spyOn(routes.provisionDepsFromEnv()!.attestors!, 'generate');
  try {
    pending(await stuck.request());
    const reserved = await row(stuck);
    await round();
    const response = await stuck.request();
    expect(response.statusCode, response.json().error).toBe(202);
    expect(reserved).toMatchObject({
      evm_key_generation: 1, evm_key_id: stuck.id(1), evm_key_owner: stuck.owner, evm_public_key: null,
    });
    expect(await row(stuck)).toMatchObject({
      wallet_id: response.json().wallet.id, evm_key_generation: 1, evm_key_id: stuck.id(1),
    });
    expect(generate.mock.calls.map(([id]) => id)).toEqual([stuck.id(1), stuck.id(1)]);
    expect(admission(stuck.id())).toEqual(old);
    expect(await others()).toEqual(before);
  } finally {
    generate.mockRestore();
  }
});

test('an ordinary wallet completes at generation zero after one round', async () => {
  const person = standard();
  pending(await person.request());
  await round();
  expect(admission(person.id())).toMatchObject({ owner: person.user, operations: ['generate'] });
  const response = await person.request();
  expect(response.statusCode, response.json().error).toBe(200);
  expect(await row(person)).toMatchObject({
    state: 'evm_key', evm_key_id: person.id(), evm_key_generation: 0,
    evm_key_owner: person.user, wallet_id: response.json().wallet.id,
  });
});

test('a late ordinary owner completes on the next request with no stored owner', async () => {
  const late = standard();
  await seed(late);
  await round();
  expect(await row(late)).toMatchObject({ state: 'new', evm_key_owner: null, evm_public_key: null });
  expect(admission(late.id())?.owner).toBe(late.user);
  const response = await late.request();
  expect(response.statusCode, response.json().error).toBe(200);
  expect(await row(late)).toMatchObject({
    state: 'evm_key', evm_key_id: late.id(), evm_key_generation: 0,
    evm_key_owner: late.user, wallet_id: response.json().wallet.id,
  });
});

test('two concurrent retries advance one generation and return a single wallet', async () => {
  const a = await agent('concurrent');
  await seed(a);
  await round();
  const pair = () => Promise.all([a.request(), a.request()]);
  (await pair()).forEach(pending);
  await round();
  // The second request waits for the first one's lock and may be told to retry after 10 s.
  const raced = await pair();
  const codes = raced.map(r => r.statusCode).sort();
  expect(codes[0]).toBe(202);
  expect([202, 503]).toContain(codes[1]);
  for (const response of raced) {
    if (response.statusCode === 503) expectBusy(response);
  }
  const again = await a.request();
  expect(again.statusCode).toBe(202);
  const responses = [...raced.filter(r => r.statusCode === 202), again];
  const result = await row(a);
  expect(result).toMatchObject({
    state: 'evm_key', evm_key_generation: 1, evm_key_id: a.id(1), evm_key_owner: a.owner,
  });
  for (const response of responses) expect(response.json().wallet.id).toBe(result.wallet_id);
  const { rows } = await database.query(
    'select id, attestor_key_id from wallets where user_id = $1', [a.user]
  );
  expect(rows).toEqual([{ id: result.wallet_id, attestor_key_id: a.id(1) }]);
});

test('unreadable and expired inventories keep the existing generation pending', async () => {
  const a = await agent('unavailable');
  await seed(a);
  await round();
  expect(admission(a.id())?.owner).toBe(a.user);
  const check = async () => {
    expect(() => authority.loadWalletInventory()).toThrow(authority.CustodyAuthorityError);
    pending(await a.request());
    expect(await row(a)).toMatchObject({
      state: 'new', evm_key_generation: 0, evm_key_id: a.id(), evm_public_key: null,
    });
  };
  const file = custody.env.WALLET_CUSTODY_INVENTORY_PUBLIC_KEY_FILE;
  const saved = readFileSync(file);
  try {
    writeFileSync(file, '');
    await check();
  } finally {
    writeFileSync(file, saved);
  }
  const expired = authority.loadWalletInventory().exp * 1000 + 1;
  const clock = vi.spyOn(Date, 'now').mockReturnValue(expired);
  try {
    await check();
  } finally {
    clock.mockRestore();
  }
});

function expectBusy(response: Awaited<ReturnType<Subject['request']>>) {
  expect(response.statusCode).toBe(503);
  expect(response.json()).toEqual({
    error: 'provision_in_progress',
    message: 'A wallet is already being set up for this account. Ask again in a few seconds.',
  });
}

async function withSubjectLock(subject: Subject, work: () => Promise<void>) {
  const holder = await database.getPool().connect();
  try {
    await holder.query('begin');
    await holder.query('select pg_advisory_xact_lock(hashtextextended($1, 0))', [
      `provision:${subject.user}:${subject.kind}`,
    ]);
    await work();
  } finally {
    await holder.query('rollback');
    holder.release();
  }
}

test('a timed out agent can retry and short waits return the same wallet', async () => {
  const a = await agent('waiter');
  pending(await a.request());
  await round();
  await withSubjectLock(a, async () => {
    const start = performance.now();
    const response = await a.request();
    expect(performance.now() - start).toBeGreaterThanOrEqual(10_000);
    expectBusy(response);
  });
  const retry = await a.request();
  expect(retry.statusCode).toBe(202);
  const requests: ReturnType<typeof a.request>[] = [];
  await withSubjectLock(a, async () => {
    requests.push(a.request(), a.request());
    await vi.waitFor(async () => {
      const locks = await database.query("select pid from pg_locks where locktype = 'advisory' and not granted");
      expect(locks.rows).toHaveLength(2);
    }, { timeout: 5000 });
  });
  for (const response of await Promise.all(requests)) {
    expect(response.statusCode).toBe(202);
    expect(response.json().wallet.id).toBe(retry.json().wallet.id);
  }
});

test.each(Array.from({ length: 10 }, (_, i) => i + 1))(
  'consecutive lock refusal %i leaves the pool usable and no advisory locks',
  async () => {
    const person = standard();
    await withSubjectLock(person, async () => expectBusy(await person.request()));
    const pool = database.getPool();
    const locks = await pool.query("select pid from pg_locks where locktype = 'advisory'");
    expect(locks.rows).toEqual([]);
    expect(pool.idleCount).toBe(pool.totalCount);
  }
);
