import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { TestChain } from './support/chain.js';
import {
  newAgentKey,
  startIdentityProvider,
  type AgentKey,
  type IdentityProvider,
} from './support/identity.js';
import { startPostgres, type EphemeralPostgres } from './support/postgres.js';
import { startCustodyAuthority } from './support/custody.js';

const chain = new TestChain(125, 'evm');
let idp: IdentityProvider;
let pg: EphemeralPostgres;
let custody: Awaited<ReturnType<typeof startCustodyAuthority>>;
let app: FastifyInstance;
let db: typeof import('../src/db/pool.js');
let agents: typeof import('../src/db/agents.js');
let wallets: typeof import('../src/db/wallets.js');
let lockSubject: typeof import('../src/provision/state.js').lockSubject;

beforeAll(async () => {
  await chain.start();
  idp = await startIdentityProvider();
  process.env.SUPABASE_URL = idp.url;
  process.env.AGENT_JWT_SECRET = randomBytes(32).toString('hex');
  process.env.LOG_LEVEL = 'error';
  process.env.RPC_URLS = chain.url;
  process.env.HYPERPAXEER_RPC_URL = chain.url;
  process.env.SEQUENCER_RPC_URL = chain.url;
  custody = await startCustodyAuthority(idp, chain.url);
  Object.assign(process.env, custody.env);
  pg = await startPostgres();
  db = await import('../src/db/pool.js');
  agents = await import('../src/db/agents.js');
  wallets = await import('../src/db/wallets.js');
  ({ lockSubject } = await import('../src/provision/state.js'));
  app = await (await import('../src/index.js')).buildApp();
  await app.ready();
}, 120_000);

afterAll(async () => {
  await app?.close();
  await db?.closePool();
  await pg?.stop();
  await custody?.stop();
  await idp?.stop();
  await chain.stop();
}, 120_000);

async function ownedAgent(label: string, ownerUserId: string = randomUUID()) {
  const agent = newAgentKey(label);
  await agents.upsertPrincipalOnVerify({
    did: agent.did,
    label,
    keyFingerprint: agent.publicKeyHex.slice(0, 16),
    publicKey: agent.publicKeyHex,
  });
  expect(await agents.claimPrincipal(agent.did, ownerUserId)).toBe(true);
  await agents.setPrincipalFrozen(agent.did, false);
  return { agent, did: agent.did, ownerUserId, userId: wallets.agentWalletUserId(agent.did) };
}

async function ownerPost(did: string, ownerUserId: string, action = 'release') {
  return app.inject({
    method: 'POST',
    url: `/v1/agents/${encodeURIComponent(did)}/${action}`,
    headers: { authorization: `Bearer ${await idp.mintUserToken(ownerUserId)}` },
  });
}

async function inventory(ownerUserId: string) {
  const response = await app.inject({
    method: 'GET',
    url: '/v1/agents',
    headers: { authorization: `Bearer ${await idp.mintUserToken(ownerUserId)}` },
  });
  expect(response.statusCode).toBe(200);
  return response.json<{ agents: { did: string }[] }>().agents.map((agent) => agent.did);
}

async function provisioning(userId: string) {
  const result = await db.query(
    "select * from account_provisioning where user_id = $1 and kind = 'agent'",
    [userId]
  );
  return result.rows;
}

it('releases only the wallet-less agent, retains its history and replicates both agents', async () => {
  const { did, ownerUserId, userId } = await ownedAgent('release-first');
  const peer = await ownedAgent('release-peer', ownerUserId);
  const before = await agents.findPrincipal(peer.did);
  const policy = await agents.getPolicy(did);
  expect(policy).not.toBeNull();
  await db.query(
    `insert into account_provisioning (user_id, kind, evm_key_id) values ($1, 'agent', $2)`,
    [userId, `wallet:${userId}:agent:secp256k1:0`]
  );
  const reserved = await provisioning(userId);
  expect(reserved).toHaveLength(1);
  expect(await inventory(ownerUserId)).toContain(did);

  const response = await ownerPost(did, ownerUserId);
  expect(response.statusCode).toBe(200);
  expect(response.json()).toEqual({ did, released: true });
  expect(await inventory(ownerUserId)).toEqual([peer.did]);
  expect(await agents.findPrincipal(did)).toMatchObject({
    owner_user_id: null, is_frozen: true, wallet_id: null,
  });
  expect(await agents.getPolicy(did)).toEqual(policy);
  expect(await provisioning(userId)).toEqual(reserved);
  expect(await agents.findPrincipal(peer.did)).toEqual(before);

  const { rows } = await db.query<{ snapshot: string; acknowledged_participants: number }>(
    'select snapshot, acknowledged_participants from wallet_custody_authority where singleton'
  );
  expect(rows[0]!.acknowledged_participants).toBe(5);
  const payload = JSON.parse(Buffer.from(rows[0]!.snapshot.split('.')[1]!, 'base64url').toString());
  expect(payload.principals).toContainEqual(
    expect.objectContaining({ did, owner_subject: '', frozen: true })
  );
  expect(payload.principals).toContainEqual(
    expect.objectContaining({ did: peer.did, owner_subject: ownerUserId, frozen: false })
  );
  expect((await ownerPost(peer.did, ownerUserId, 'freeze')).statusCode).toBe(200);
});

it('rejects missing auth and a non-owner without changing the principal', async () => {
  const { did } = await ownedAgent('release-auth');
  const before = await agents.findPrincipal(did);
  const missing = await app.inject({ method: 'POST', url: `/v1/agents/${did}/release` });
  expect(missing.statusCode).toBe(401);
  expect((await ownerPost(did, randomUUID())).statusCode).toBe(403);
  expect(await agents.findPrincipal(did)).toEqual(before);
});

it('uses the usual malformed and unknown DID responses', async () => {
  expect((await ownerPost('bad', randomUUID())).statusCode).toBe(400);
  expect((await ownerPost(newAgentKey('absent').did, randomUUID())).statusCode).toBe(404);
});

const conflict = {
  error: 'agent_has_wallet',
  message: 'This agent has a wallet. Revoke it instead.',
};

it.each(['linked', 'unlinked', 'archived', 'public-key'])(
  'keeps ownership and freeze state when wallet evidence is %s',
  async (state) => {
    const { did, ownerUserId, userId } = await ownedAgent(`release-${state}`);
    if (state === 'public-key') {
      // Simulate the persisted EVM public material before the wallet insert.
      await db.query(
        `insert into account_provisioning (user_id, kind, evm_public_key)
         values ($1, 'agent', $2)`,
        [userId, '04' + randomBytes(64).toString('hex')]
      );
    } else {
      const { wallet } = await wallets.provisionWalletForUser(userId, 'agent');
      if (state === 'linked') await agents.setPrincipalWallet(did, wallet.id);
      if (state === 'archived')
        await db.query('update wallets set archived_at = now() where id = $1', [wallet.id]);
    }
    const before = await agents.findPrincipal(did);
    const provision = await provisioning(userId);
    const walletRows = () => db.query('select id, address, archived_at from wallets where user_id = $1', [userId]);
    const existing = await walletRows();
    const response = await ownerPost(did, ownerUserId);
    expect(response.statusCode).toBe(409);
    expect(response.json()).toEqual(conflict);
    expect(await agents.findPrincipal(did)).toEqual(before);
    expect(await provisioning(userId)).toEqual(provision);
    expect((await walletRows()).rows).toEqual(existing.rows);
  }
);

// Observe actual PostgreSQL contention in this private database, independent of machine speed.
async function waitForBlockedRequests(count: number) {
  await expect.poll(async () => {
    const { rows } = await db.query(
      "select count(*)::int as n from pg_locks where locktype = 'advisory' and not granted"
    );
    return rows[0]!.n;
  }, { timeout: 5000 }).toBe(count);
}

it('waits for the provisioning lock and refuses the wallet created while waiting', async () => {
  const { did, ownerUserId, userId } = await ownedAgent('release-lock');
  const before = await agents.findPrincipal(did);
  const unlock = await lockSubject(db.getPool(), userId, 'agent');
  const pending = ownerPost(did, ownerUserId);
  try {
    await waitForBlockedRequests(1);
    expect(await agents.findPrincipal(did)).toEqual(before);
    await wallets.provisionWalletForUser(userId, 'agent');
  } finally {
    await unlock();
  }
  const response = await pending;
  expect(response.statusCode).toBe(409);
  expect(response.json()).toEqual(conflict);
  expect(await agents.findPrincipal(did)).toEqual(before);
});

it('returns 404 to a concurrent loser and 403 to a later second release', async () => {
  const { did, ownerUserId, userId } = await ownedAgent('release-twice');
  const unlock = await lockSubject(db.getPool(), userId, 'agent');
  const both = Promise.all([ownerPost(did, ownerUserId), ownerPost(did, ownerUserId)]);
  try {
    await waitForBlockedRequests(2);
  } finally {
    await unlock();
  }
  const replies = await both;
  expect(replies.map((r) => r.statusCode).sort()).toEqual([200, 404]);
  expect(replies.find((r) => r.statusCode === 404)!.json()).toEqual({
    error: 'not_found', message: 'no such agent',
  });
  expect((await ownerPost(did, ownerUserId)).statusCode).toBe(403);
});

async function signedProvision(agent: AgentKey) {
  return signedAgentPost(agent, '/v1/agent/provision', { stage: 'wallet' });
}

async function signedAgentPost(agent: AgentKey, url: string, body: unknown) {
  const { agentRequestDigest } = await import('../src/agent/verify.js');
  const payload = JSON.stringify(body);
  const nonce = randomBytes(16);
  const expiry = BigInt(Math.floor(Date.now() / 1000) + 60);
  const digest = agentRequestDigest({
    method: `POST ${url}`, keyId: agent.did, nonce, expiry, body: Buffer.from(payload),
  });
  return app.inject({
    method: 'POST',
    url,
    payload,
    headers: {
      'content-type': 'application/json',
      'x-agent-key': agent.did,
      'x-agent-signature': agent.sign(digest),
      'x-agent-nonce': nonce.toString('hex'),
      'x-agent-expires': expiry.toString(),
    },
  });
}

it('rechecks the freeze when a signed provision queues behind release', async () => {
  const { agent, did, ownerUserId, userId } = await ownedAgent('release-first-in-queue');
  const unlock = await lockSubject(db.getPool(), userId, 'agent');
  const release = ownerPost(did, ownerUserId);
  let provision: ReturnType<typeof signedProvision>;
  try {
    await waitForBlockedRequests(1);
    provision = signedProvision(agent);
    await waitForBlockedRequests(2);
  } finally {
    await unlock();
  }
  expect((await release).statusCode).toBe(200);
  const refused = await provision;
  expect(refused.statusCode).toBe(403);
  expect(refused.json().error).toBe('agent_frozen');
  expect(await provisioning(userId)).toEqual([]);
  expect(await wallets.findWalletByUserId(userId, 'agent')).toBeNull();
});

it('propagates the provisioning timeout and leaves the principal intact', async () => {
  const { did, ownerUserId, userId } = await ownedAgent('release-timeout');
  const before = await agents.findPrincipal(did);
  const unlock = await lockSubject(db.getPool(), userId, 'agent');
  try {
    const response = await ownerPost(did, ownerUserId);
    expect(response.statusCode).toBe(503);
    expect(response.json()).toEqual({
      error: 'provision_in_progress',
      message: 'A wallet is already being set up for this account. Ask again in a few seconds.',
    });
  } finally {
    await unlock();
  }
  expect(await agents.findPrincipal(did)).toEqual(before);
});

it('keeps prior tokens read-only and permits a countersigned new claim while frozen', async () => {
  const { agent, did, ownerUserId } = await ownedAgent('release-reclaim');
  const { mintAgentToken } = await import('../src/auth/agentToken.js');
  const { token } = await mintAgentToken({ did, ownerUserId });
  const headers = { authorization: `Bearer ${token}` };
  expect((await ownerPost(did, ownerUserId)).statusCode).toBe(200);
  const read = await app.inject({ method: 'GET', url: '/v1/agent/me', headers });
  expect(read.statusCode).toBe(200);
  expect(read.json()).toMatchObject({ owner_user_id: null, is_frozen: true, wallet: null });
  const provision = await app.inject({ method: 'POST', url: '/v1/agent/provision', headers });
  expect(provision.statusCode).toBe(403);
  expect(provision.json().error).toBe('agent_token_read_only');
  expect((await signedProvision(agent)).json().error).toBe('agent_frozen');

  const next = randomUUID();
  const expires = BigInt(Math.floor(Date.now() / 1000) + 60);
  const { agentClaimDigest } = await import('../src/routes/agents.js');
  const claim = await app.inject({
    method: 'POST',
    url: `/v1/agents/${encodeURIComponent(did)}/claim`,
    headers: { authorization: `Bearer ${await idp.mintUserToken(next)}` },
    payload: {
      expires: expires.toString(),
      signature: agent.sign(agentClaimDigest(did, next, expires)),
    },
  });
  expect(claim.statusCode).toBe(200);
  expect(await agents.findPrincipal(did)).toMatchObject({ owner_user_id: next, is_frozen: true });
});

it('resets grants on release so a second owner cannot spend the old budget', async () => {
  const { agent, did, ownerUserId, userId } = await ownedAgent('release-grants');
  const url = `/v1/agents/${encodeURIComponent(did)}`;
  const read = async (owner: string) => {
    const response = await app.inject({
      method: 'GET', url,
      headers: { authorization: `Bearer ${await idp.mintUserToken(owner)}` },
    });
    expect(response.statusCode).toBe(200);
    return response.json();
  };
  const defaults = (await read(ownerUserId)).policy;
  const to = '0x00000000000000000000000000000000000000e1';
  const limited = {
    mode: 'full', allow_native_transfer: true, withdrawal_allowlist_only: false,
    max_tx_value_wei: 1n, max_daily_value_wei: 100n,
  } as const;
  await agents.upsertPolicy(did, {
    ...limited, max_approve_wei: 12n, rate_limit_per_min: 9, daily_reset_utc_hour: 7,
  }, ownerUserId);
  await agents.addRule({ did, effect: 'allow', subject: 'address', value: to, createdBy: ownerUserId });
  const grant = await agents.addBudget({
    did, capWei: 20n, expiresAt: new Date(Date.now() + 600_000), createdBy: ownerUserId,
  });
  await db.query('update agent_budgets set spent_wei = 2 where id = $1', [grant.id]);
  const reservation = await agents.bindCustodyBudgetReservation({
    did, budgetId: grant.id, valueWei: 2n, requestNonce: randomBytes(16).toString('hex'),
    transaction: {
      type: 'eip1559', chainId: 125, nonce: 0, to, value: 2n, gas: 21000n,
      maxFeePerGas: 10n, maxPriorityFeePerGas: 1n,
    },
  });
  expect((await ownerPost(did, ownerUserId)).statusCode).toBe(200);
  const next = randomUUID();
  const expires = BigInt(Math.floor(Date.now() / 1000) + 60);
  const { agentClaimDigest } = await import('../src/routes/agents.js');
  const claim = await app.inject({
    method: 'POST', url: `${url}/claim`,
    headers: { authorization: `Bearer ${await idp.mintUserToken(next)}` },
    payload: { expires: String(expires), signature: agent.sign(agentClaimDigest(did, next, expires)) },
  });
  expect(claim.statusCode).toBe(200);
  expect(await read(next)).toMatchObject({
    owner_user_id: next, is_frozen: true, rules: [], budgets: [], policy: defaults,
  });
  expect((await db.query(
    `select b.active, b.spent_wei::text from agent_budgets b
     join custody_budget_reservations r on r.budget_id = b.id where r.id = $1`,
    [reservation]
  )).rows).toEqual([{ active: false, spent_wei: '2' }]);

  // Re-enable transfers under the same cap, without granting another budget.
  await agents.upsertPolicy(did, limited, next);
  expect((await ownerPost(did, next, 'unfreeze')).statusCode).toBe(200);
  const { wallet } = await wallets.provisionWalletForUser(userId, 'agent');
  await agents.setPrincipalWallet(did, wallet.id);
  const send = await signedAgentPost(agent, '/v1/agent/send', { tx: { to, value: '7' } });
  expect(send.statusCode).toBe(403);
  expect(send.json().error).toBe('TX_VALUE_CAP');
});

it('rejects a zero byte in a signed challenge nonce before consuming it', async () => {
  const agent = newAgentKey('nul-nonce');
  const { challengeMessage } = await import('../src/auth/did.js');
  const nonce = 'challenge\u0000nonce';
  const response = await app.inject({
    method: 'POST', url: '/v1/agent/auth/verify',
    payload: {
      did: agent.did, public_key: agent.publicKeyHex, nonce,
      signature: agent.sign(challengeMessage(agent.did, nonce)),
    },
  });
  expect(response.statusCode).toBe(400);
  expect(response.json()).toMatchObject({ error: 'invalid_body', issues: [{ path: ['nonce'] }] });
  expect(await agents.findPrincipal(agent.did)).toBeNull();
});

it('rejects a zero byte in a durable action argument before storing the request', async () => {
  const { agent, did, userId } = await ownedAgent('nul-action');
  const { wallet } = await wallets.provisionWalletForUser(userId, 'agent');
  await agents.setPrincipalWallet(did, wallet.id);
  const address = '0x00000000000000000000000000000000000000e1';
  const response = await signedAgentPost(agent, '/v1/agent/actions/allowance-and-call', {
    token: address, amount: '1', spender: address, contract: address,
    method: 'set(string)', args: ['left\u0000right'], idempotency_key: 'nul-action',
  });
  expect(response.statusCode).toBe(400);
  expect(response.json()).toMatchObject({ error: 'invalid_body', issues: [{ path: ['args', 0] }] });
  expect((await db.query('select id from agent_actions where did = $1', [did])).rows).toEqual([]);
});

it('rolls back the handoff and all grants when the policy reset fails', async () => {
  const { did, ownerUserId } = await ownedAgent('release-rollback');
  await agents.upsertPolicy(did, { mode: 'full' }, ownerUserId);
  await agents.addRule({ did, effect: 'deny', subject: 'selector', value: '0x12345678' });
  await agents.addBudget({ did, capWei: 20n, expiresAt: new Date(Date.now() + 600_000) });
  const state = () => Promise.all([
    agents.findPrincipal(did), agents.getPolicy(did), agents.listRules(did), agents.listActiveBudgets(did),
  ]);
  const before = await state();
  await db.query(`
    create function fail_release_policy() returns trigger language plpgsql as $$
    begin
      raise exception 'policy reset failed';
    end $$;
    create trigger fail_release_policy before update or delete on agent_policies
      for each row execute function fail_release_policy()
  `);
  try {
    expect((await ownerPost(did, ownerUserId)).statusCode).toBe(500);
    expect(await state()).toEqual(before);
  } finally {
    await db.query('drop trigger fail_release_policy on agent_policies');
    await db.query('drop function fail_release_policy()');
  }
});

const allowSelector = { effect: 'allow', subject: 'selector', value: '0xabcdef01' };
const grantBody = { cap_wei: '12', expires_in_seconds: 600 };

async function ownerWriter(did: string, owner: string) {
  const headers = { authorization: `Bearer ${await idp.mintUserToken(owner)}` };
  return async (path: string, payload?: object) => app.inject({
    method: path === 'policy' ? 'PUT' : /\/\d+$/.test(path) ? 'DELETE' : 'POST',
    url: `/v1/agents/${encodeURIComponent(did)}/${path}`,
    headers, payload,
  });
}

async function storedState(did: string) {
  const { rows } = await db.query(
    `select owner_user_id, is_frozen, mode,
            (select count(*)::int from agent_policy_rules where did = $1) as rules,
            (select count(*)::int from agent_budgets where did = $1 and active) as budgets
       from agent_principals join agent_policies using (did) where did = $1`, [did]
  );
  return rows[0]!;
}

// Inspect from a separate session so each poll sees fresh activity statistics.
async function waitForRowLock(blocker: number, statement: string) {
  let waiter: number | undefined;
  await expect.poll(async () => {
    const { rows } = await db.query(
      `select pid from pg_stat_activity
        where datname = current_database() and wait_event_type = 'Lock'
          and $1 = any(pg_blocking_pids(pid)) and query ilike $2`,
      [blocker, statement]
    );
    waiter = rows[0]?.pid;
    return waiter;
  }, { timeout: 5000, interval: 10 }).toBeDefined();
  return waiter!;
}

it.each([
  'policy', 'freeze', 'unfreeze', 'rule', 'batch', 'delete rule', 'budget', 'delete budget',
])('rejects a stale owner write after handoff: %s', async (operation) => {
  const { did, ownerUserId } = await ownedAgent('handoff');
  const next = randomUUID();
  const write = await ownerWriter(did, ownerUserId);
  const sequence = async () => (await db.query(
    'select sequence from wallet_custody_authority where singleton'
  )).rows[0]?.sequence;
  const before = await sequence();

  // Pre-stage the successor's rows so even a stale DELETE can see and target their ids.
  const rule = operation === 'delete rule' && await agents.addRule({
    did, effect: 'deny', subject: 'selector', value: '0x12345678', createdBy: next,
  });
  const budget = operation === 'delete budget' && await agents.addBudget({
    did, capWei: 1n, expiresAt: new Date(Date.now() + 600_000), createdBy: next,
  });
  const { pending } = await db.withTransaction(async (holder) => {
    const { rows } = await holder.query(
      'select pg_backend_pid() as pid from agent_principals where did = $1 for update', [did]
    );
    // The old implementation bypasses the principal on updates and deletes.
    // Hold those targets too so it reaches the same handoff before it can finish.
    if (rule) await holder.query('select id from agent_policy_rules where id = $1 for update', [rule.id]);
    if (budget) await holder.query('select id from agent_budgets where id = $1 for update', [budget.id]);
    if (operation === 'policy')
      await holder.query('select did from agent_policies where did = $1 for update', [did]);

    const pending = rule ? write(`rules/${rule.id}`)
      : budget ? write(`budgets/${budget.id}`)
      : operation === 'policy' ? write('policy', { mode: 'full' })
      : operation === 'rule' ? write('rules', allowSelector)
      : operation === 'batch' ? write('rules/batch', { rules: [allowSelector] })
      : operation === 'budget' ? write('budgets', grantBody)
      : write(operation);
    await waitForRowLock(rows[0]!.pid, '%agent_%');
    const released = await holder.query(
      `update agent_principals set owner_user_id = null, is_frozen = true
        where did = $1 and owner_user_id = $2 and wallet_id is null`, [did, ownerUserId]
    );
    expect(released.rowCount).toBe(1);
    await holder.query(
      'update agent_principals set owner_user_id = $2 where did = $1 and owner_user_id is null',
      [did, next]
    );
    return { pending };
  });

  const response = await pending;
  expect.soft(response.statusCode).toBe(404);
  expect.soft(response.json()).toEqual({ error: 'not_found', message: 'no such agent' });
  expect.soft(await storedState(did)).toEqual({
    owner_user_id: next, is_frozen: true, mode: 'read_only', rules: rule ? 1 : 0, budgets: budget ? 1 : 0,
  });
  expect(await sequence()).toBe(before);
});

it('release waits behind the owner policy transaction and resets it before claim', async () => {
  const { did, ownerUserId } = await ownedAgent('write-first');
  const write = await ownerWriter(did, ownerUserId);
  await agents.addRule({ did, effect: 'deny', subject: 'selector', value: '0x12345678' });
  await agents.addBudget({ did, capWei: 5n, expiresAt: new Date(Date.now() + 600_000) });
  const { update, release } = await db.withTransaction(async (holder) => {
    const { rows } = await holder.query(
      'select pg_backend_pid() as pid from agent_policies where did = $1 for update', [did]
    );
    const update = write('policy', { mode: 'full' });
    const writer = await waitForRowLock(rows[0]!.pid, 'update agent_policies%');
    const release = write('release');
    await waitForRowLock(writer, 'update agent_principals%');
    return { update, release };
  });
  const [updated, released] = await Promise.all([update, release]);
  expect(updated.statusCode).toBe(200);
  expect(updated.json().policy.mode).toBe('full');
  expect(released.statusCode).toBe(200);
  const next = randomUUID();
  expect(await agents.claimPrincipal(did, next)).toBe(true);
  expect(await storedState(did)).toEqual({
    owner_user_id: next, is_frozen: true, mode: 'read_only', rules: 0, budgets: 0,
  });
});

// Keep each group within the per-test timeout even when stale writes all publish.
it.each([0, 5, 10, 15, 20, 25, 30, 35])(
  '40 overlapping releases with eight owner writes leave no grants or 5xx (five from %i)',
  async (start) => {
    const totals = { rules: 0, budgets: 0, full: 0, unfrozen: 0, serverErrors: 0 };
    for (let round = start; round < start + 5; round++) {
      const { did, ownerUserId } = await ownedAgent(`overlap-${round}`);
      const write = await ownerWriter(did, ownerUserId);
      const { release, writes } = await db.withTransaction(async (holder) => {
        // Queue the release first. Hold policy too so even unguarded updates overlap.
        const { rows } = await holder.query(
          `select pg_backend_pid() as pid from agent_principals
             join agent_policies using (did) where did = $1 for update`, [did]
        );
        const release = write('release');
        await waitForRowLock(rows[0]!.pid, 'update agent_principals%');
        const writes = ['0x12345678', '0xabcdef01'].flatMap(value => [
          write('rules', { ...allowSelector, value }), write('policy', { mode: 'full' }),
          write('unfreeze'), write('budgets', grantBody),
        ]);
        await expect.poll(async () => (await db.query(
          `select count(*)::int as n from pg_stat_activity where datname = current_database()
             and wait_event_type = 'Lock' and query ilike '%agent_%'`
        )).rows[0]!.n, { timeout: 5000, interval: 10 }).toBe(9);
        return { release, writes };
      });
      const [released, ...responses] = await Promise.all([release, ...writes]);
      expect(released.statusCode).toBe(200);
      totals.serverErrors += responses.filter(r => r.statusCode >= 500).length;
      const next = randomUUID();
      expect(await agents.claimPrincipal(did, next)).toBe(true);
      const state = await storedState(did);
      totals.rules += state.rules;
      totals.budgets += state.budgets;
      totals.full += Number(state.mode !== 'read_only');
      totals.unfrozen += Number(!state.is_frozen);
    }
    expect(totals).toEqual({ rules: 0, budgets: 0, full: 0, unfrozen: 0, serverErrors: 0 });
  }
);
