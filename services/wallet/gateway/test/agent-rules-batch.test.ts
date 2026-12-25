import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { type AgentKey, newAgentKey } from './support/identity.js';
import { startPostgres, type EphemeralPostgres } from './support/postgres.js';
import { startAttestorNetwork, startIdentity, type AttestorNetwork, type Identity } from './e2e/attestors.js';
import { TestChain } from './support/chain.js';
import { readFileSync } from 'node:fs';
import { request as httpsRequest } from 'node:https';
import type { WalletInventoryKey } from '../src/agent/authority.js';

const chain = new TestChain(125);
let network: AttestorNetwork;
let idp: Identity;
let pg: EphemeralPostgres;
let app: FastifyInstance;
let db: typeof import('../src/db/pool.js');

beforeAll(async () => {
  idp = await startIdentity();
  await chain.start();
  network = await startAttestorNetwork({ identity: idp, rpcUrl: chain.url });
  Object.assign(process.env, {
    SUPABASE_URL: idp.url,
    RPC_URLS: chain.url,
    HYPERPAXEER_RPC_URL: chain.url,
    SEQUENCER_RPC_URL: chain.url,
    AGENT_JWT_SECRET: randomBytes(32).toString('hex'),
    GATEWAY_ADMIN_TOKEN: randomBytes(32).toString('hex'),
    WALLET_IDENTITY_BINDING_PRIVATE_KEY_FILE: network.authority.producerKeyFile,
    WALLET_IDENTITY_BINDING_TENANT: network.authority.tenant,
    WALLET_CUSTODY_INVENTORY_FILE: network.authority.inventoryFile,
    WALLET_CUSTODY_INVENTORY_PUBLIC_KEY_FILE: network.authority.inventoryPublicKeyFile,
    ATTESTOR_ENDPOINTS: network.nodes.map(n => n.apiUrl).join(','),
    ATTESTOR_CLIENT_CERT_FILE: network.pki.clientCert,
    ATTESTOR_CLIENT_KEY_FILE: network.pki.clientKey,
    ATTESTOR_CA_FILE: network.pki.caFile,
    LOG_LEVEL: 'fatal',
  });
  pg = await startPostgres();
  db = await import('../src/db/pool.js');
  const { buildApp } = await import('../src/index.js');
  app = await buildApp();
  await app.ready();
}, 120_000);

afterAll(async () => {
  await app?.close();
  await db?.closePool();
  await pg?.stop();
  await network?.stop();
  await chain.stop();
  await idp?.close();
}, 120_000);

async function fixture(label: string): Promise<{ agent: AgentKey; owner: string; token: string }> {
  const agent = newAgentKey(label);
  const owner = randomUUID();
  const agents = await import('../src/db/agents.js');
  await agents.upsertPrincipalOnVerify({
    did: agent.did,
    label,
    keyFingerprint: agent.publicKeyHex.slice(0, 16),
    publicKey: agent.publicKeyHex,
  });
  expect(await agents.claimPrincipal(agent.did, owner)).toBe(true);
  return { agent, owner, token: await idp.mint(owner) };
}

function rule(i: number) {
  return {
    effect: 'allow',
    subject: 'contract',
    value: `0x${i.toString(16).padStart(40, '0')}`,
    note: `rule-${i}`,
  };
}

async function request(did: string, token: string, payload: unknown) {
  return app.inject({
    method: 'POST',
    url: `/v1/agents/${encodeURIComponent(did)}/rules/batch`,
    headers: { authorization: `Bearer ${token}` },
    payload,
  });
}

it('writes twelve rules in one transaction and publishes custody once', async () => {
  const before = await sequence();
  const { agent, token } = await fixture('batch-twelve');
  const rules = Array.from({ length: 12 }, (_, i) => rule(12 - i));
  const response = await request(agent.did, token, { rules });
  expect(response.statusCode).toBe(201);
  expect(response.json()).toEqual({
    did: agent.did,
    rules: rules.map(r => ({ ...r, id: expect.any(String), max_value_wei: null })),
  });
  expect(await sequence()).toBe(before + 1n);
  const listed = await app.inject({
    method: 'GET',
    url: `/v1/agents/${encodeURIComponent(agent.did)}/rules`,
    headers: { authorization: `Bearer ${token}` },
  });
  expect(listed.statusCode).toBe(200);
  // GET orders by id, whereas the batch response follows the request.
  expect(listed.json().did).toBe(agent.did);
  expect(listed.json().rules).toHaveLength(12);
  expect(listed.json().rules).toEqual(expect.arrayContaining(response.json().rules));
});

it('reports the first bad entry and writes nothing', async () => {
  const { agent, token } = await fixture('batch-invalid');
  const before = await sequence();
  const response = await request(agent.did, token, {
    rules: [rule(21), { ...rule(22), value: '0x123' }, { bad: true }],
  });
  expect(response.statusCode).toBe(400);
  expect(response.json()).toMatchObject({ error: 'invalid_rule_value', index: 1 });
  const badField = await request(agent.did, token, { rules: [rule(21), { ...rule(22), extra: 1 }] });
  expect(badField.statusCode).toBe(400);
  expect(badField.json()).toMatchObject({ error: 'invalid_body', index: 1 });
  expect((await request(agent.did, token, { rules: [rule(21)], extra: 1 })).statusCode).toBe(400);
  expect(await sequence()).toBe(before);
  const listed = await app.inject({ method: 'GET', url: `/v1/agents/${encodeURIComponent(agent.did)}/rules`, headers: { authorization: `Bearer ${token}` } });
  expect(listed.json().rules).toEqual([]);
});

it('rolls back all entries when the last database insert fails', async () => {
  const { agent, token } = await fixture('batch-db-error');
  const target = rule(32).value;
  await db.query(`create function batch_test_failure() returns trigger language plpgsql as $$ begin if NEW.value = '${target}' then raise exception 'batch test failure'; end if; return NEW; end $$`);
  await db.query('create trigger batch_test_failure_trigger before insert on agent_policy_rules for each row execute function batch_test_failure()');
  try {
    const response = await request(agent.did, token, { rules: [rule(31), rule(32)] });
    expect(response.statusCode).toBe(500);
    const listed = await app.inject({ method: 'GET', url: `/v1/agents/${encodeURIComponent(agent.did)}/rules`, headers: { authorization: `Bearer ${token}` } });
    expect(listed.json().rules).toEqual([]);
  } finally {
    await db.query('drop trigger batch_test_failure_trigger on agent_policy_rules');
    await db.query('drop function batch_test_failure()');
  }
});

it('is idempotent by upsert ids and collapses duplicates', async () => {
  const { agent, token } = await fixture('batch-repeat');
  const updated = { ...rule(43), note: 'updated', max_value_wei: '9007199254740993' };
  const payload = { rules: [{ ...rule(43), value: rule(43).value.toUpperCase() }, rule(42), updated] };
  const first = await request(agent.did, token, payload);
  const second = await request(agent.did, token, payload);
  expect(first.statusCode).toBe(201);
  expect(second.statusCode).toBe(201);
  expect(first.json().rules).toHaveLength(2);
  expect(first.json().rules).toMatchObject([updated, rule(42)]);
  expect(second.json()).toEqual(first.json());
  expect(second.json().rules.map((r: { id: string }) => r.id)).toEqual(first.json().rules.map((r: { id: string }) => r.id));
  const listed = await app.inject({ method: 'GET', url: `/v1/agents/${encodeURIComponent(agent.did)}/rules`, headers: { authorization: `Bearer ${token}` } });
  expect(listed.json().rules).toHaveLength(2);
});

it('enforces the one-to-sixty-four limit and owner authentication', async () => {
  const { agent, token } = await fixture('batch-limits');
  expect((await request(agent.did, token, { rules: [] })).statusCode).toBe(400);
  expect((await request(agent.did, token, { rules: Array.from({ length: 64 }, (_, i) => rule(i + 50)) })).statusCode).toBe(201);
  expect((await request(agent.did, token, { rules: Array.from({ length: 65 }, (_, i) => rule(i + 50)) })).statusCode).toBe(400);
  expect((await app.inject({ method: 'POST', url: `/v1/agents/${encodeURIComponent(agent.did)}/rules/batch`, payload: { rules: [rule(70)] } })).statusCode).toBe(401);
  expect((await request(agent.did, await idp.mint(randomUUID()), { rules: [rule(71)] })).statusCode).toBe(403);
});

async function sequence() {
  const { rows } = await db.query(
    'select sequence from wallet_custody_authority where singleton'
  );
  return BigInt(rows[0]!.sequence);
}

async function approve(entry: WalletInventoryKey) {
  network.authority.approveInventory([entry]);
  const result = await app.inject({
    method: 'POST',
    url: '/v1/admin/custody-inventory',
    headers: { authorization: `Bearer ${process.env.GATEWAY_ADMIN_TOKEN}` },
    payload: { token: readFileSync(network.authority.inventoryFile, 'utf8') },
  });
  expect(result.statusCode).toBe(200);
}

it('the custody server enforces a batch deny rule directly at the published sequence', async () => {
  const { agent, owner, token } = await fixture('batch-custody');
  const agents = await import('../src/db/agents.js');
  const wallets = await import('../src/db/wallets.js');
  const { agentRequestDigest } = await import('../src/agent/verify.js');
  const { signRequestBody, unsignedTransactionBytes, authorisationHeaders } =
    await import('../src/attestor/client.js');
  const user = wallets.agentWalletUserId(agent.did);
  const keyId = `wallet:${user}:agent:secp256k1:0`;
  const entry: WalletInventoryKey = {
    key_id: keyId, owner: `agent:${agent.publicKeyHex}`, epoch: 0,
    curve: 'secp256k1', operations: ['generate'], public_key: '',
  };
  await approve(entry);
  const generated = await network.generate(keyId, entry.owner);
  await approve({ ...entry, operations: ['sign', 'refresh'], public_key: generated.publicKey });
  const { row } = await wallets.provisionWalletForUser(user, 'agent');
  await db.query('update wallets set attestor_key_id = $2 where id = $1', [row.id, keyId]);
  await agents.setPrincipalWallet(agent.did, row.id);
  await agents.setPrincipalFrozen(agent.did, false);
  await agents.upsertPolicy(agent.did, {
    mode: 'full', withdrawal_allowlist_only: false, allow_native_transfer: true,
  }, owner);
  const to = randomBytes(20).toString('hex');
  const destination = `0x${to}` as const;
  const response = await request(agent.did, token, {
    rules: [rule(1), { effect: 'deny', subject: 'contract', value: destination }],
  });
  expect(response.statusCode).toBe(201);

  // Ask a member directly so neither the gateway policy nor a fresh publish can mask a stale rule.
  const members = network.nodes.slice(0, 3);
  const body = JSON.stringify(signRequestBody(randomUUID(), keyId, members.map(n => n.nodeId), {
    kind: 'evm_tx',
    transaction: unsignedTransactionBytes({
      type: 'eip1559', chainId: 125, to: destination, nonce: 0, gas: 21000n,
      maxFeePerGas: 1000000000n, maxPriorityFeePerGas: 1n, value: 1n,
    }),
  }));
  const nonce = randomBytes(16);
  const expiry = Math.floor(Date.now() / 1000) + 120;
  const signature = agent.sign(agentRequestDigest({
    method: '/v1/sign', keyId, nonce, expiry: BigInt(expiry), body: Buffer.from(body),
  }));
  const headers = authorisationHeaders({
    scheme: 'agent_ed25519', publicKey: agent.publicKeyHex,
    nonce: nonce.toString('hex'), expiry, signature,
  });
  const current = await sequence();
  const refusal = await new Promise<string>((resolve, reject) => {
    const req = httpsRequest(members[0]!.apiUrl + '/v1/sign', {
      method: 'POST',
      ca: readFileSync(network.pki.caFile),
      cert: readFileSync(network.pki.clientCert),
      key: readFileSync(network.pki.clientKey),
      headers: { ...headers, 'Content-Type': 'application/json', 'X-Custody-Sequence': String(current) },
    }, res => {
      let text = '';
      res.on('data', chunk => { text += chunk; });
      res.on('end', () => resolve(text));
    });
    req.on('error', reject);
    req.end(body);
  });
  expect(JSON.parse(refusal).error).toMatchObject({
    code: 'policy_denied', policy_code: 'destination_denied',
    message: 'replicated agent policy refused the decoded request',
  });
});

it('upserts opposite batches concurrently for 20 rounds in each requested response order', async () => {
  const { agent, token } = await fixture('batch-opposite');
  const forward = [rule(201), rule(202), rule(203)];
  const reverse = [...forward].reverse();
  expect((await request(agent.did, token, { rules: forward })).statusCode).toBe(201);

  // Widen the overlap after each INSERT has locked its first conflict target.
  await db.query(`
    create function pause_middle_rule() returns trigger language plpgsql as $$
    begin
      if NEW.value = '${rule(202).value}' then perform pg_sleep(0.05); end if;
      return NEW;
    end $$;
    create trigger pause_middle_rule before insert on agent_policy_rules
      for each row execute function pause_middle_rule()
  `);
  try {
    for (let round = 0; round < 20; round++) {
      const responses = await Promise.all([forward, reverse].map(rules =>
        request(agent.did, token, { rules })
      ));
      expect(responses.map(r => r.statusCode)).toEqual([201, 201]);
      expect(responses[0]!.json().rules).toMatchObject(forward);
      expect(responses[1]!.json().rules).toMatchObject(reverse);
    }
  } finally {
    await db.query('drop trigger pause_middle_rule on agent_policy_rules');
    await db.query('drop function pause_middle_rule()');
  }
});

it.each(['single', 'batch'])('rejects a zero byte in a %s rule note without writing', async (kind) => {
  const { agent, token } = await fixture(`nul-${kind}`);
  const before = await sequence();
  const bad = { ...rule(302), note: 'left\u0000right' };
  const response = kind === 'batch'
    ? await request(agent.did, token, { rules: [rule(301), bad] })
    : await app.inject({
        method: 'POST',
        url: `/v1/agents/${encodeURIComponent(agent.did)}/rules`,
        headers: { authorization: `Bearer ${token}` },
        payload: bad,
      });
  expect(response.statusCode).toBe(400);
  expect(response.json()).toMatchObject({ error: 'invalid_body', issues: [{ path: ['note'] }] });
  if (kind === 'batch') expect(response.json().index).toBe(1);
  expect((await db.query('select id from agent_policy_rules where did = $1', [agent.did])).rows).toEqual([]);
  expect(await sequence()).toBe(before);
});

it('allows two freezes and eight single rule writes in parallel for the same owner', async () => {
  const { agent, token } = await fixture('parallel-owner');
  const url = `/v1/agents/${encodeURIComponent(agent.did)}`;
  const headers = { authorization: `Bearer ${token}` };
  const freeze = () => app.inject({ method: 'POST', url: `${url}/freeze`, headers });
  const rules = Array.from({ length: 8 }, (_, i) => rule(400 + i));
  const responses = await Promise.all([
    freeze(), freeze(),
    ...rules.map(payload => app.inject({ method: 'POST', url: `${url}/rules`, headers, payload })),
  ]);
  expect(responses.map(r => r.statusCode)).toEqual([200, 200, ...rules.map(() => 201)]);
  expect(responses.slice(2).map(r => r.json().rule)).toMatchObject(rules);
  const agents = await import('../src/db/agents.js');
  expect((await agents.findPrincipal(agent.did))?.is_frozen).toBe(true);
  expect(await agents.listRules(agent.did)).toHaveLength(8);
});
