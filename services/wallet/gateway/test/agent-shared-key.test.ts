import { TestChain } from './support/chain.js';
import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { serializeTransaction } from 'viem';
import { startPostgres, type EphemeralPostgres } from './support/postgres.js';
import { newAgentKey, startIdentityProvider, type AgentKey, type IdentityProvider } from './support/identity.js';
import { startCustodyAuthority } from './support/custody.js';
import { BudgetBody, PolicyPatchBody, RuleBody } from '../src/schemas/agent.js';

const chain = new TestChain(125, 'evm');
let idp: IdentityProvider;
let pg: EphemeralPostgres;
let custody: Awaited<ReturnType<typeof startCustodyAuthority>>;
let app: FastifyInstance;
let poolModule: typeof import('../src/db/pool.js');
let authorityModule: typeof import('../src/agent/authority.js');
let walletsModule: typeof import('../src/db/wallets.js');

beforeAll(async () => {
  await chain.start();
  idp = await startIdentityProvider();
  process.env.SUPABASE_URL = idp.url;
  process.env.AGENT_JWT_SECRET = randomBytes(32).toString('hex');
  process.env.LOG_LEVEL = 'warn';
  process.env.RPC_URLS = chain.url;
  process.env.HYPERPAXEER_RPC_URL = chain.url;
  process.env.SEQUENCER_RPC_URL = chain.url;
  custody = await startCustodyAuthority(idp, process.env.RPC_URLS);
  Object.assign(process.env, custody.env);
  pg = await startPostgres();
  const index = await import('../src/index.js');
  poolModule = await import('../src/db/pool.js');
  authorityModule = await import('../src/agent/authority.js');
  walletsModule = await import('../src/db/wallets.js');
  app = await index.buildApp();
  await app.ready();
}, 120_000);

afterAll(async () => {
  await app?.close();
  await poolModule?.closePool();
  await pg?.stop();
  await custody?.stop();
  await idp?.stop();
  await chain.stop();
}, 120_000);

async function signIn(agent: AgentKey, did = agent.did): Promise<number> {
  const challenge = await app.inject({ method: 'POST', url: '/v1/agent/auth/challenge', payload: { did } });
  expect(challenge.statusCode).toBe(200);
  const { nonce, message } = challenge.json() as { nonce: string; message: string };
  const verify = await app.inject({
    method: 'POST',
    url: '/v1/agent/auth/verify',
    payload: { did, public_key: agent.publicKeyHex, nonce, signature: agent.sign(Buffer.from(message, 'utf8')) },
  });
  return verify.statusCode;
}

async function publishSnapshot(): Promise<Record<string, any>> {
  let token = '';
  await authorityModule.publishCustodyAuthority({ publishAuthority: async (next) => { token = next; } }, 3);
  return JSON.parse(Buffer.from(token.split('.')[1]!, 'base64url').toString('utf8')) as Record<string, any>;
}

async function insertPrincipal(agent: AgentKey, label: string, createdAt?: string): Promise<string> {
  const did = `did:matrix:${label}:${agent.publicKeyHex.slice(0, 16)}`;
  const db = poolModule.getPool();
  await db.query(
    `insert into agent_principals (did, label, key_fingerprint, public_key, is_frozen, created_at)
     values ($1, $2, $3, $4, true, coalesce($5::timestamptz, now()))
     on conflict (did) do nothing`,
    [did, label, agent.publicKeyHex.slice(0, 16), agent.publicKeyHex, createdAt ?? null]
  );
  await db.query(`insert into agent_policies (did, mode) values ($1, 'read_only') on conflict (did) do nothing`, [did]);
  return did;
}

async function ownerRequest(
  did: string,
  userId: string,
  method: 'PUT' | 'POST',
  path: string,
  payload: unknown
): Promise<{ statusCode: number; body: Record<string, any> }> {
  const response = await app.inject({
    method,
    url: `/v1/agents/${encodeURIComponent(did)}${path}`,
    headers: { authorization: `Bearer ${await idp.mintUserToken(userId)}` },
    payload,
  });
  return { statusCode: response.statusCode, body: response.json() as Record<string, any> };
}

async function signedProvision(agent: AgentKey, did: string): Promise<{ statusCode: number; body: Record<string, any> }> {
  const { agentRequestDigest } = await import('../src/agent/verify.js');
  const body = JSON.stringify({ stage: 'wallet' });
  const nonce = randomBytes(16);
  const expiry = BigInt(Math.floor(Date.now() / 1000) + 300);
  const response = await app.inject({
    method: 'POST',
    url: '/v1/agent/provision',
    headers: {
      'content-type': 'application/json',
      'x-agent-key': did,
      'x-agent-nonce': nonce.toString('hex'),
      'x-agent-expires': expiry.toString(),
      'x-agent-signature': agent.sign(agentRequestDigest({
        method: 'POST /v1/agent/provision',
        keyId: did,
        nonce,
        expiry,
        body: Buffer.from(body),
      })),
    },
    payload: body,
  });
  return { statusCode: response.statusCode, body: response.json() as Record<string, any> };
}

async function insertBrokenAction(agent: AgentKey): Promise<string> {
  const did = await insertPrincipal(agent, 'broken-action');
  const db = poolModule.getPool();
  const budget = await db.query<{ id: string }>(
    `insert into agent_budgets (did, cap_wei, spent_wei, expires_at, active)
     values ($1, 10, 0, now() + interval '1 hour', true) returning id::text`,
    [did]
  );
  await db.query(
    `insert into agent_actions
      (id, did, kind, idempotency_key, request, reserved_budget_id, reserved_value_wei)
     values ($1, $2, 'allowance_and_call', $3, $4::jsonb, $5, 1)`,
    [
      `act_${randomBytes(12).toString('hex')}`,
      did,
      randomUUID(),
      JSON.stringify({ _execution: { call: { draft: { chainId: 125, to: 'not-an-address', data: '0x', value: '1', nonce: 0, gas: '21000', maxFeePerGas: '1000000000', maxPriorityFeePerGas: '1' } } } }),
      budget.rows[0].id,
    ]
  );
  return did;
}

it('one key under two names rejects the second label without poisoning other agents', async () => {
  const a = newAgentKey();
  const b = newAgentKey();
  const seen: number[] = [];
  seen.push(await signIn(a));
  seen.push(await signIn(b));
  const [, , , fp] = a.did.split(':');
  seen.push(await signIn(a, `did:matrix:second-name:${fp}`));
  seen.push(await signIn(b));
  seen.push(await signIn(newAgentKey()));
  expect(seen).toEqual([200, 200, 409, 200, 200]);
}, 120_000);

it('keeps the wallet-backed then oldest duplicate and warns without identity data', async () => {
  const agent = newAgentKey('duplicate');
  const walletDid = await insertPrincipal(agent, 'wallet-first', '2000-01-01T00:00:00Z');
  const oldDid = await insertPrincipal(agent, 'oldest', '1999-01-01T00:00:00Z');
  const { row } = await walletsModule.provisionWalletForUser(randomUUID(), 'agent');
  await poolModule.getPool().query(`update wallets set attestor_key_id = 'kept-key' where id = $1`, [row.id]);
  await poolModule.getPool().query(`update agent_principals set wallet_id = $2 where did = $1`, [walletDid, row.id]);
  const warnings: unknown[] = [];
  authorityModule.setCustodyAuthorityLogger({ warn(fields) { warnings.push(fields); } });
  const snapshot = await publishSnapshot();
  expect(snapshot.principals.map((p: any) => p.did)).toContain(walletDid);
  expect(snapshot.principals.map((p: any) => p.did)).not.toContain(oldDid);
  expect(snapshot.principals.find((p: any) => p.did === walletDid).key_ids).toEqual(['kept-key']);
  expect(snapshot.principals.some((p: any) => p.key_ids?.includes('dropped-key'))).toBe(false);
  expect(JSON.stringify(warnings)).not.toContain(agent.publicKeyHex);
  expect(JSON.stringify(warnings)).not.toContain(walletDid);
  expect(await signIn(agent, walletDid)).toBe(200);
  expect(await signIn(agent, oldDid)).toBe(409);
  expect(await signIn(newAgentKey('third-duplicate'))).toBe(200);
});

it('freezes a principal with spent budget above its cap in the signed list', async () => {
  const agent = newAgentKey('bad-budget');
  const did = await insertPrincipal(agent, 'bad-budget');
  await poolModule.getPool().query(
    `insert into agent_budgets (did, cap_wei, spent_wei, expires_at, active)
     values ($1, 1, 2, now() + interval '1 hour', true)`,
    [did]
  );
  const snapshot = await publishSnapshot();
  const frozen = snapshot.principals.find((p: any) => p.did === did);
  expect(frozen?.frozen).toBe(true);
  expect(frozen?.rules).toEqual([]);
  expect(frozen?.budgets).toEqual([]);
  expect(frozen?.reservations).toEqual([]);
  expect(await signIn(newAgentKey('third-bad-budget'))).toBe(200);
});

it('writes SQL-valid bad policy, rule, and reservation rows without blocking a third agent', async () => {
  const badPolicy = newAgentKey('bad-policy');
  const badRule = newAgentKey('bad-rule');
  const badReservation = newAgentKey('bad-reservation');
  const policyDid = await insertPrincipal(badPolicy, 'bad-policy');
  const ruleDid = await insertPrincipal(badRule, 'bad-rule');
  const reservationDid = await insertPrincipal(badReservation, 'bad-reservation');
  const db = poolModule.getPool();
  await db.query(`update agent_policies set rate_limit_per_min = null where did = $1`, [policyDid]);
  await db.query(
    `insert into agent_policy_rules (did, effect, subject, value) values ($1, 'allow', 'selector', '0x0')`,
    [ruleDid]
  );
  const budget = await db.query<{ id: string }>(
    `insert into agent_budgets (did, cap_wei, spent_wei, expires_at, active)
     values ($1, 10, 0, now() + interval '1 hour', true) returning id::text`,
    [reservationDid]
  );
  await db.query(
    `insert into custody_budget_reservations
      (id, did, budget_id, request_nonce, unsigned_transaction, value_wei)
     values ($1, $2, $3, $4, '0x00', 1)`,
    [randomUUID(), reservationDid, budget.rows[0].id, randomBytes(16).toString('hex')]
  );
  const warnings: Array<{ fields: Record<string, unknown>; message: string }> = [];
  authorityModule.setCustodyAuthorityLogger({ warn(fields, message) { warnings.push({ fields, message }); } });
  expect(await signIn(newAgentKey('third-after-sql-bad-rows'))).toBe(200);
  const snapshot = await publishSnapshot();
  const dids = snapshot.principals.map((p: any) => p.did);
  expect(dids).toContain(ruleDid);
  expect(dids).toContain(reservationDid);
  expect(snapshot.principals.find((p: any) => p.did === ruleDid)?.frozen).toBe(true);
  expect(snapshot.principals.find((p: any) => p.did === reservationDid)?.frozen).toBe(true);
  const counts = warnings.flatMap((entry) => Object.values({
    ...(entry.fields.filtered as Record<string, number> ?? {}),
    ...(entry.fields.frozen as Record<string, number> ?? {}),
  }));
  expect(counts.some((count) => count >= 1)).toBe(true);
});

it('freezes a broken open action without stopping another sign-in', async () => {
  const broken = newAgentKey('broken-action');
  const brokenDid = await insertBrokenAction(broken);
  const warnings: Array<{ fields: Record<string, unknown>; message: string }> = [];
  authorityModule.setCustodyAuthorityLogger({ warn(fields, message) { warnings.push({ fields, message }); } });
  expect(await signIn(newAgentKey('third-after-broken'))).toBe(200);
  const snapshot = await publishSnapshot();
  expect(snapshot.principals.find((p: any) => p.did === brokenDid)?.frozen).toBe(true);
  expect(warnings.some((entry) => entry.message === 'custody authority rows left out')).toBe(true);
  expect(warnings.some((entry) => ((entry.fields.frozen as Record<string, number>)?.invalid_reservation ?? 0) >= 1)).toBe(true);
});

it('keeps authority rank under a small limit and emits rows in did order', () => {
  const makeRow = (label: string, rank: number, wallet: boolean) => {
    const publicKey = `${rank.toString(16).padStart(2, '0')}${'a'.repeat(62)}`;
    return {
    principal: {
      did: `did:matrix:${label}:${publicKey.slice(0, 16)}`,
      public_key: publicKey,
      owner_subject: '',
      policy: { mode: 'read_only', daily_reset_utc_hour: 0, rate_limit_per_min: 1, max_tx_value_wei: '0', max_daily_value_wei: '0', max_approve_wei: '0', allow_native_transfer: false, withdrawal_allowlist_only: true },
      key_ids: [`key-${rank}`],
      rules: [],
      budgets: [],
      reservations: [],
      legacy_spent: '0',
      legacy_window: 0,
      legacy_recent_requests: 0,
    },
    authority_rank: rank,
    wallet_present: wallet,
    normalized_public_key: publicKey,
    };
  };
  const result = authorityModule.filterAuthorityRows([
    makeRow('z', 3, false),
    makeRow('a', 2, false),
    makeRow('m', 1, true),
  ] as any, 2);
  expect(result.rows.map((row: any) => row.principal.did)).toEqual([
    'did:matrix:a:02aaaaaaaaaaaaaa',
    'did:matrix:m:01aaaaaaaaaaaaaa',
  ]);
  expect(result.counts.principal_limit).toBe(1);
});

it('admits mixed-case budget addresses and both open reservation forms through custody', async () => {
  const agent = newAgentKey('reservations');
  const did = await insertPrincipal(agent, 'reservations');
  const target = '0xAbcdefabcdefabcdefabcdefabcdefabcdefAbCd';
  const db = poolModule.getPool();
  const budget = await db.query<{ id: string }>(
    `insert into agent_budgets (did, target_contract, cap_wei, spent_wei, expires_at, active)
     values ($1, $2, 10, 0, now() + interval '1 hour', true) returning id::text`,
    [did, target]
  );
  const tx = serializeTransaction(
    {
      type: 'eip1559',
      chainId: 125,
      to: target.toLowerCase() as `0x${string}`,
      value: 1n,
      nonce: 0,
      gas: 21_000n,
      maxFeePerGas: 1_000_000_000n,
      maxPriorityFeePerGas: 1n,
    },
    { r: '0x0', s: '0x0', yParity: 0 }
  );
  const eip1559ReservationId = randomUUID();
  await db.query(
    `insert into custody_budget_reservations
      (id, did, budget_id, request_nonce, unsigned_transaction, value_wei)
     values ($1, $2, $3, $4, $5, 1)`,
    [eip1559ReservationId, did, budget.rows[0].id, randomBytes(16).toString('hex'), tx]
  );
  const legacy = serializeTransaction({
    chainId: 125,
    to: target.toLowerCase() as `0x${string}`,
    value: 1n,
    nonce: 1,
    gas: 21_000n,
    gasPrice: 1_000_000_000n,
  });
  const legacyReservationId = randomUUID();
  await db.query(
    `insert into custody_budget_reservations
      (id, did, budget_id, request_nonce, unsigned_transaction, value_wei)
     values ($1, $2, $3, $4, $5, 1)`,
    [legacyReservationId, did, budget.rows[0].id, randomBytes(16).toString('hex'), legacy]
  );
  await db.query(
    `insert into agent_actions
      (id, did, kind, idempotency_key, request, reserved_budget_id, reserved_value_wei)
     values ($1, $2, 'allowance_and_call', $3, $4::jsonb, $5, 1)`,
    [
      `act_${randomBytes(12).toString('hex')}`,
      did,
      randomUUID(),
      JSON.stringify({
        _execution: {
          call: {
            draft: {
              chainId: 125,
              to: target,
              data: '0x',
              value: '1',
              nonce: 0,
              gas: '21000',
              maxFeePerGas: '1000000000',
              maxPriorityFeePerGas: '1',
            },
          },
        },
      }),
      budget.rows[0].id,
    ]
  );
  expect(await signIn(agent)).toBe(200);
  const snapshot = await publishSnapshot();
  const published = snapshot.principals.find((principal: any) => principal.did === did);
  expect(published).toBeDefined();
  expect(published.reservations.map((reservation: any) => reservation.id)).toEqual(
    expect.arrayContaining([eip1559ReservationId, legacyReservationId, expect.stringMatching(/^action:/)])
  );
  expect(published.reservations).toHaveLength(3);
});

it('serializes two simultaneous names to one row and one conflict', async () => {
  const agent = newAgentKey('race');
  const [, , , fp] = agent.did.split(':');
  const [first, second] = await Promise.all([
    signIn(agent, `did:matrix:race-one:${fp}`),
    signIn(agent, `did:matrix:race-two:${fp}`),
  ]);
  expect([first, second].sort()).toEqual([200, 409]);
  const count = await poolModule.getPool().query(
    `select count(*)::int as count from agent_principals where public_key = $1`,
    [agent.publicKeyHex]
  );
  expect(count.rows[0].count).toBe(1);
});

it('leaves out a row with bad amount and duplicate key ids while freezing bad amount alone', async () => {
  const bothBad = newAgentKey('bad-amount-and-keys');
  const amountOnly = newAgentKey('bad-amount-only');
  const bothBadDid = await insertPrincipal(bothBad, 'bad-amount-and-keys');
  const amountOnlyDid = await insertPrincipal(amountOnly, 'bad-amount-only');
  const db = poolModule.getPool();
  await db.query(`update agent_policies set max_tx_value_wei = repeat('9', 78)::numeric where did in ($1, $2)`, [bothBadDid, amountOnlyDid]);

  const duplicateWallet = await walletsModule.provisionWalletForUser(randomUUID(), 'agent');
  await db.query(
    `update wallets set attestor_key_id = 'same-key', layerx_key_id = 'same-key' where id = $1`,
    [duplicateWallet.row.id]
  );
  await db.query(`update agent_principals set wallet_id = $2 where did = $1`, [bothBadDid, duplicateWallet.row.id]);
  const singleWallet = await walletsModule.provisionWalletForUser(randomUUID(), 'agent');
  await db.query(`update wallets set attestor_key_id = 'single-key' where id = $1`, [singleWallet.row.id]);
  await db.query(`update agent_principals set wallet_id = $2 where did = $1`, [amountOnlyDid, singleWallet.row.id]);

  expect(await signIn(newAgentKey('third-after-bad-identity'))).toBe(200);
  const snapshot = await publishSnapshot();
  expect(snapshot.principals.some((principal: any) => principal.did === bothBadDid)).toBe(false);
  expect(snapshot.principals.find((principal: any) => principal.did === amountOnlyDid)?.frozen).toBe(true);
});

it('accepts uint256 maximum and rejects larger owner policy, rule, and budget values', async () => {
  const agent = newAgentKey('uint256-owner-values');
  const did = await insertPrincipal(agent, 'uint256-owner-values');
  const ownerId = randomUUID();
  const db = poolModule.getPool();
  await db.query(`update agent_principals set owner_user_id = $2, is_frozen = false where did = $1`, [did, ownerId]);
  const tooLarge = '9'.repeat(78);
  const maximum = ((1n << 256n) - 1n).toString();
  const address = `0x${'a'.repeat(40)}`;

  expect(PolicyPatchBody.safeParse({ max_tx_value_wei: tooLarge }).success).toBe(false);
  expect(PolicyPatchBody.safeParse({ max_tx_value_wei: maximum }).success).toBe(true);
  expect(RuleBody.safeParse({ effect: 'allow', subject: 'contract', value: address, max_value_wei: tooLarge }).success).toBe(false);
  expect(RuleBody.safeParse({ effect: 'allow', subject: 'contract', value: address, max_value_wei: maximum }).success).toBe(true);
  expect(BudgetBody.safeParse({ cap_wei: tooLarge, expires_in_seconds: 60 }).success).toBe(false);
  expect(BudgetBody.safeParse({ cap_wei: maximum, expires_in_seconds: 60 }).success).toBe(true);

  const before = await db.query(`select max_tx_value_wei::text from agent_policies where did = $1`, [did]);
  const rejected = await ownerRequest(did, ownerId, 'PUT', '/policy', { max_tx_value_wei: tooLarge });
  expect(rejected.statusCode).toBe(400);
  const after = await db.query(`select max_tx_value_wei::text from agent_policies where did = $1`, [did]);
  expect(after.rows[0].max_tx_value_wei).toBe(before.rows[0].max_tx_value_wei);
  expect((await ownerRequest(did, ownerId, 'PUT', '/policy', { max_tx_value_wei: maximum })).statusCode).toBe(200);
  expect((await ownerRequest(did, ownerId, 'POST', '/budgets', { cap_wei: tooLarge, expires_in_seconds: 60 })).statusCode).toBe(400);
  expect((await ownerRequest(did, ownerId, 'POST', '/budgets', { cap_wei: maximum, expires_in_seconds: 60 })).statusCode).toBe(201);
  expect((await ownerRequest(did, ownerId, 'POST', '/rules', { effect: 'allow', subject: 'contract', value: address, max_value_wei: tooLarge })).statusCode).toBe(400);
  expect((await ownerRequest(did, ownerId, 'POST', '/rules', { effect: 'allow', subject: 'contract', value: address, max_value_wei: maximum })).statusCode).toBe(201);
});

it('freezes a legacy oversized policy row and unfreezes it after an owner repair', async () => {
  const agent = newAgentKey('legacy-oversized-policy');
  const did = await insertPrincipal(agent, 'legacy-oversized-policy');
  const ownerId = randomUUID();
  const db = poolModule.getPool();
  await db.query(`update agent_principals set owner_user_id = $2, is_frozen = false where did = $1`, [did, ownerId]);
  await db.query(`update agent_policies set max_tx_value_wei = repeat('9', 78)::numeric where did = $1`, [did]);
  const frozenSnapshot = await publishSnapshot();
  expect(frozenSnapshot.principals.find((principal: any) => principal.did === did)?.frozen).toBe(true);
  expect(await signIn(newAgentKey('third-after-legacy-oversized'))).toBe(200);
  expect((await ownerRequest(did, ownerId, 'PUT', '/policy', { max_tx_value_wei: '100' })).statusCode).toBe(200);
  const repairedSnapshot = await publishSnapshot();
  expect(repairedSnapshot.principals.find((principal: any) => principal.did === did)?.frozen).toBe(false);
});

it('refuses a signed provision under a second name without creating its wallet', async () => {
  const agent = newAgentKey('provision-shared-key');
  const olderDid = agent.did;
  const [, , , fingerprint] = olderDid.split(':');
  const newerDid = `did:matrix:provision-newer:${fingerprint}`;
  expect(await signIn(agent, olderDid)).toBe(200);
  const db = poolModule.getPool();
  await db.query(
    `insert into agent_principals (did, label, key_fingerprint, public_key, is_frozen)
     values ($1, $2, $3, $4, false)`,
    [newerDid, 'provision-newer', fingerprint, agent.publicKeyHex]
  );
  await db.query(`insert into agent_policies (did, mode) values ($1, 'read_only')`, [newerDid]);
  const before = await db.query(`select count(*)::int as count from wallets where user_id::text like $1`, [`agent:%`]);
  const newer = await signedProvision(agent, newerDid);
  expect(newer.statusCode).toBe(409);
  expect(newer.body.error).toBe('agent_key_registered');
  expect(newer.body.did).toBe(olderDid);
  const after = await db.query(`select count(*)::int as count from wallets where user_id::text like $1`, [`agent:%`]);
  expect(after.rows[0].count).toBe(before.rows[0].count);
});

it('a bad identity is left out even when the row also has a bad reservation', () => {
  const pk = 'b'.repeat(64);
  const did = `did:matrix:two-faults:${pk.slice(0, 16)}`;
  const row = () => ({
    principal: {
      did, public_key: pk, owner_subject: '',
      policy: { mode: 'read_only', daily_reset_utc_hour: 0, rate_limit_per_min: 1, max_tx_value_wei: '0', max_daily_value_wei: '0', max_approve_wei: '0', allow_native_transfer: false, withdrawal_allowlist_only: true },
      key_ids: ['same-key', 'same-key'], rules: [], budgets: [], reservations: [], legacy_spent: '0', legacy_window: 0, legacy_recent_requests: 0,
    },
    authority_rank: 1, wallet_present: true, normalized_public_key: pk,
  });
  const alone = authorityModule.filterAuthorityRows([row()] as any);
  const both = authorityModule.filterAuthorityRows([row()] as any, 65_536, new Set([did]));
  expect(alone.rows.length).toBe(0);
  expect(both.rows.length).toBe(0);
});

it('another agent signs in while a row has doubled key ids and a broken open action', async () => {
  const broken = newAgentKey('two-faults');
  const did = await insertBrokenAction(broken);
  const wallet = await walletsModule.provisionWalletForUser(randomUUID(), 'agent');
  await poolModule.getPool().query(`update wallets set attestor_key_id = 'same-key-twice', layerx_key_id = 'same-key-twice' where id = $1`, [wallet.row.id]);
  await poolModule.getPool().query(`update agent_principals set wallet_id = $2 where did = $1`, [did, wallet.row.id]);
  const status = await signIn(newAgentKey('third-agent'));
  expect(status).toBe(200);
});
