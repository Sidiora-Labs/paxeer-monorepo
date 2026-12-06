import { createHash, createPublicKey, verify } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ed25519 } from '@noble/curves/ed25519.js';
import { OwnerClient } from '../../../wallet/src/owner.js';
import { AgentClient } from '../../../wallet/src/agent-client.js';
import {
  agentPlans, AgentCreationError, AgentRevokeError, createAgentPlan, createPolicyPlan,
  createRevokePlan, evoSwapPreset, formatAgentActivity, resumeRevokePlan, validatePolicyEdit,
  type AgentAddress, type AgentKeyFile, type AgentPolicyEdit, type AgentPolicyPatch,
  type AgentRevokeCheckpoint, type AgentRuleInput, type AgentBudgetInput,
} from './index.js';

const address = `0x${'11'.repeat(20)}` as const;
const token = `0x${'22'.repeat(20)}` as const;
const secondToken = `0x${'33'.repeat(20)}` as const;
const vault = `0x${'44'.repeat(20)}` as const;
const txHash = `0x${'aa'.repeat(32)}` as const;
const did = 'did:matrix:trader:0123456789abcdef';
const ownerUserId = 'owner-test';
const wallet = { id: 'wallet-test', address, chain_id: 125 };
const holdings = { native_wei: '17', tokens: [{ token, balance: '200' }, { token: secondToken, balance: '0' }] };

function lengthPrefix(value: string) {
  const bytes = Buffer.from(value);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(bytes.length);
  return Buffer.concat([length, bytes]);
}

function publicKey(hex: string) {
  return createPublicKey({
    key: Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), Buffer.from(hex, 'hex')]),
    format: 'der', type: 'spki',
  });
}

class Gateway {
  calls: { method: string; path: string; body: Record<string, any>; headers: Headers }[] = [];
  policy: AgentPolicyPatch = { mode: 'full', max_tx_value_wei: '10' };
  rules = new Map<string, AgentRuleInput>([
    ['1', { effect: 'allow', subject: 'contract', value: vault }],
    ['2', { effect: 'deny', subject: 'token', value: secondToken }],
  ]);
  budgets = new Map<string, AgentBudgetInput>([['1', { cap_wei: '50', expires_in_seconds: 60 }]]);
  frozen = false;
  failPath: string | null = null;
  failMethod: string | null = null;
  failRulePostAt = 0;
  rulePosts = 0;
  loseRuleResponse = false;
  loseSweepResponse = false;
  provisionState = 'evm_key';
  publicKeyHex = '';
  createdDid = '';
  nextId = 3;
  swept: { token: AgentAddress | null; amount: string }[] = [];
  events = [
    { kind: 'transaction', to_address: address, value_wei: '9007199254740993000000001', tx_hash: txHash, created_at: '2026-01-02T03:04:05Z' },
    { kind: 'message', to_address: null, value_wei: '0', tx_hash: null, created_at: '2026-01-01T00:00:00Z' },
  ];
  fetch: typeof fetch = async (input, init) => {
    const path = decodeURIComponent(new URL(String(input)).pathname);
    const method = init?.method ?? 'GET';
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    const headers = new Headers(init?.headers);
    this.calls.push({ method, path, body, headers });
    if (path === this.failPath && (this.failMethod === null || method === this.failMethod)) {
      this.failPath = null;
      return Response.json({ error: 'temporarily_unavailable' }, { status: 503 });
    }
    if (path.startsWith('/v1/agents/')) {
      expect(headers.get('authorization')).toBe('Bearer owner-test-token');
      const suffix = path.slice(path.indexOf('/', '/v1/agents/'.length));
      if (suffix === '/policy' && method === 'PUT') {
        this.policy = { ...this.policy, ...body };
        return Response.json({ did, policy: this.policy });
      }
      if (suffix === '/freeze') { this.frozen = true; return Response.json({ did, is_frozen: true }); }
      if (suffix === '/unfreeze') { this.frozen = false; return Response.json({ did, is_frozen: false }); }
      if (suffix === '/rules' && method === 'GET') return Response.json({ did, rules: [...this.rules].map(([id, rule]) => ({ id, ...rule })) });
      if (suffix === '/rules' && method === 'POST') {
        this.rulePosts++;
        if (this.rulePosts === this.failRulePostAt) {
          return Response.json({ error: 'temporarily_unavailable' }, { status: 503 });
        }
        const existing = [...this.rules].find(([, rule]) => rule.effect === body.effect &&
          rule.subject === body.subject && rule.value.toLowerCase() === body.value.toLowerCase());
        const id = existing?.[0] ?? String(this.nextId++);
        const rule = {
          effect: body.effect, subject: body.subject, value: body.value.toLowerCase(),
          max_value_wei: body.max_value_wei ?? null, note: body.note ?? null,
        };
        this.rules.set(id, rule);
        if (this.loseRuleResponse) { this.loseRuleResponse = false; throw new Error('Connection interrupted'); }
        return Response.json({ rule: { id, ...rule } });
      }
      if (suffix.startsWith('/rules/') && method === 'DELETE') return Response.json({ deleted: this.rules.delete(suffix.split('/')[2]!) });
      if (suffix === '/budgets' && method === 'GET') return Response.json({ did, budgets: [...this.budgets].map(([id, budget]) => ({ id, ...budget })) });
      if (suffix === '/budgets' && method === 'POST') {
        const id = String(this.nextId++);
        this.budgets.set(id, body);
        return Response.json({ budget: { id, ...body, expires_at: '2026-01-02T00:00:00Z' } });
      }
      if (suffix.startsWith('/budgets/') && method === 'DELETE') return Response.json({ deactivated: this.budgets.delete(suffix.split('/')[2]!) });
      if (suffix === '/sweep') {
        expect(Object.keys(body).sort()).toEqual(['amount', 'token']);
        this.swept.push(body);
        if (this.loseSweepResponse) { this.loseSweepResponse = false; throw new Error('Connection interrupted'); }
        return Response.json({ tx_hash: txHash, from: address, to: vault });
      }
      if (suffix === '/claim') {
        expect(Object.keys(body).sort()).toEqual(['expires', 'signature']);
        const expiry = Buffer.alloc(8);
        expiry.writeBigUInt64BE(BigInt(body.expires));
        const digest = createHash('sha256').update(Buffer.concat([
          Buffer.from('PXW:AGENT-CLAIM:v1'), lengthPrefix(this.createdDid), lengthPrefix(ownerUserId), expiry,
        ])).digest();
        expect(verify(null, digest, publicKey(this.publicKeyHex), Buffer.from(body.signature, 'hex'))).toBe(true);
        expect(body.expires).toBe('1760000060');
        return Response.json({ did: this.createdDid, owner_user_id: ownerUserId });
      }
      if (suffix === '/activity') return Response.json({ did, events: this.events });
    }
    if (path === '/v1/agent/auth/challenge') {
      expect(body.did).toMatch(/^did:matrix:trader:[0-9a-f]{16}$/);
      this.createdDid = body.did;
      return Response.json({ did: body.did, nonce: 'single-use-nonce', expires_in: 60, message: `paxeer-agent-auth:${body.did}:single-use-nonce` });
    }
    if (path === '/v1/agent/auth/verify') {
      this.publicKeyHex = body.public_key;
      expect(body.did).toBe(`did:matrix:trader:${body.public_key.slice(0, 16)}`);
      expect(body.nonce).toBe('single-use-nonce');
      expect(verify(null, Buffer.from(`paxeer-agent-auth:${body.did}:${body.nonce}`), publicKey(body.public_key), Buffer.from(body.signature, 'hex'))).toBe(true);
      return Response.json({ did: body.did, token: 'agent-test-token', is_frozen: false });
    }
    if (path === '/v1/agent/provision') {
      expect(body).toEqual({});
      expect(headers.get('authorization')).toBeNull();
      expect(headers.get('x-agent-key')).toBe(this.createdDid);
      const expiry = Buffer.alloc(8);
      expiry.writeBigUInt64BE(BigInt(headers.get('x-agent-expires')!));
      const digest = createHash('sha256').update(Buffer.concat([
        Buffer.from('PXW:AGENT-REQUEST:v1'), lengthPrefix('POST /v1/agent/provision'), lengthPrefix(this.createdDid),
        Buffer.from(headers.get('x-agent-nonce')!, 'hex'), expiry, createHash('sha256').update(String(init?.body)).digest(),
      ])).digest();
      expect(verify(null, digest, publicKey(this.publicKeyHex), Buffer.from(headers.get('x-agent-signature')!, 'hex'))).toBe(true);
      return Response.json({ wallet, provision: { state: this.provisionState, awaiting: 'owner' } });
    }
    if (path === '/v1/agent/me') {
      expect(headers.get('authorization')).toBe('Bearer agent-test-token');
      return Response.json({ did: this.createdDid, wallet });
    }
    throw new Error(`Unexpected route: ${method} ${path}`);
  };
  owner = new OwnerClient({ apiUrl: 'http://127.0.0.1', token: 'owner-test-token', fetch: this.fetch });
  agent = new AgentClient({ apiUrl: 'http://127.0.0.1', fetch: this.fetch });
}

function creation(gateway: Gateway) {
  return createAgentPlan({ owner: gateway.owner, agent: gateway.agent, ownerUserId, label: 'trader', nowSeconds: () => 1760000000 });
}

afterEach(() => vi.restoreAllMocks());

describe('agent policy plans', () => {
  it('exports the shared plans and applies typed modes, caps, rules and budgets over owner routes', async () => {
    const gateway = new Gateway();
    const edits: AgentPolicyEdit[] = [
      { kind: 'policy', patch: { mode: 'trade_only', max_tx_value_wei: '1', max_daily_value_wei: '50', max_approve_wei: '500', rate_limit_per_min: 5, daily_reset_utc_hour: 23, allow_native_transfer: false, withdrawal_allowlist_only: true } },
      { kind: 'addRule', rule: { effect: 'deny', subject: 'selector', value: '0xa9059cbb', max_value_wei: '0', note: 'Transfers blocked' } },
      { kind: 'removeRule', ruleId: '1' },
      { kind: 'addBudget', budget: { target_contract: vault, token, cap_wei: '123', expires_in_seconds: 600 } },
      { kind: 'removeBudget', budgetId: '1' },
    ];
    const plan = agentPlans.policy(did, edits);
    await plan.run(gateway.owner);
    expect(plan.completed).toBe(5);
    expect(gateway.policy).toMatchObject(edits[0].patch);
    expect([...gateway.rules.values()]).toContainEqual(edits[1].rule);
    expect([...gateway.budgets.values()]).toEqual([edits[3].budget]);
    expect((await gateway.owner.listBudgets(did)).budgets).toHaveLength(1);
    const calls = gateway.calls.length;
    await plan.run(gateway.owner);
    expect(gateway.calls).toHaveLength(calls);
    expect(agentPlans.create).toBe(createAgentPlan);
  });

  it.each(['read_only', 'trade_only', 'full'] as const)('accepts mode %s and explicit resets', async (mode) => {
    const gateway = new Gateway();
    await createPolicyPlan(did, [{ kind: 'policy', patch: { mode, max_tx_value_wei: null, max_daily_value_wei: '0', rate_limit_per_min: null } }]).run(gateway.owner);
    expect(gateway.policy.mode).toBe(mode);
    expect(gateway.policy.max_tx_value_wei).toBeNull();
  });

  it.each([
    { kind: 'policy', patch: {} },
    { kind: 'policy', patch: { mode: 'admin' } },
    { kind: 'policy', patch: { max_tx_value_wei: '-1' } },
    { kind: 'policy', patch: { max_daily_value_wei: '1.5' } },
    { kind: 'policy', patch: { max_approve_wei: (1n << 256n).toString() } },
    { kind: 'policy', patch: { rate_limit_per_min: 0 } },
    { kind: 'policy', patch: { daily_reset_utc_hour: 24 } },
    { kind: 'policy', patch: { allow_native_transfer: 'yes' } },
    { kind: 'policy', patch: { unknown: true } },
    { kind: 'addRule', rule: { effect: 'allow', subject: 'token', value: 'bad' } },
    { kind: 'addRule', rule: { effect: 'deny', subject: 'selector', value: address } },
    { kind: 'addRule', rule: { effect: 'allow', subject: 'address', value: address, note: 'x'.repeat(257) } },
    { kind: 'addBudget', budget: { cap_wei: '1', expires_in_seconds: 0 } },
    { kind: 'addBudget', budget: { cap_wei: '1', expires_in_seconds: 31_536_001 } },
    { kind: 'addBudget', budget: { cap_wei: '1', expires_in_seconds: 1, token: 'bad' } },
    { kind: 'removeRule', ruleId: '../rule' },
    { kind: 'removeBudget', budgetId: '' },
  ])('rejects invalid edits before any mutation: %j', (edit) => {
    expect(() => createPolicyPlan(did, [{ kind: 'policy', patch: { mode: 'full' } }, edit as AgentPolicyEdit])).toThrow();
  });

  it('uses the EvoSwap defaults and every advertised daily and approval preset', async () => {
    const gateway = new Gateway();
    gateway.rules.clear();
    const defaults = evoSwapPreset({ vault, tokens: [token, secondToken, token] });
    expect(defaults[0]).toEqual({ kind: 'policy', patch: { mode: 'trade_only', max_daily_value_wei: '10000000000000000000', max_approve_wei: '1000000000000000000000' } });
    await createPolicyPlan(did, defaults).run(gateway.owner);
    expect([...gateway.rules.values()]).toEqual([
      { effect: 'allow', subject: 'contract', value: vault },
      { effect: 'allow', subject: 'contract', value: token },
      { effect: 'allow', subject: 'token', value: token },
      { effect: 'allow', subject: 'contract', value: secondToken },
      { effect: 'allow', subject: 'token', value: secondToken },
      { effect: 'allow', subject: 'withdrawal', value: vault },
    ].map((rule) => ({ ...rule, max_value_wei: null, note: null })));
    for (const dailyPax of [1, 10, 100] as const) {
      for (const approvalUnits of [100, 1_000, 10_000] as const) {
        const edits = evoSwapPreset({ vault, tokens: [], dailyPax, approvalUnits });
        expect(edits[0]).toMatchObject({ patch: { max_daily_value_wei: (BigInt(dailyPax) * 10n ** 18n).toString(), max_approve_wei: (BigInt(approvalUnits) * 10n ** 18n).toString() } });
        edits.forEach(validatePolicyEdit);
      }
    }
  });

  it('models rule upserts including clearing omitted caps and notes', async () => {
    const gateway = new Gateway();
    await gateway.owner.addRule(did, { effect: 'allow', subject: 'contract', value: vault, max_value_wei: '7', note: 'Vault cap' });
    expect(gateway.rules.get('1')).toMatchObject({ max_value_wei: '7', note: 'Vault cap' });
    await gateway.owner.addRule(did, { effect: 'allow', subject: 'contract', value: vault });
    expect(gateway.rules.get('1')).toMatchObject({ max_value_wei: null, note: null });
    expect(gateway.rules.size).toBe(2);
  });

  it('preserves capped allows, notes and denies and only inserts missing tuples on repeated preset application', async () => {
    const gateway = new Gateway();
    const mixedVault = `0x${'aB'.repeat(20)}` as const;
    const mixedToken = `0x${'cD'.repeat(20)}` as const;
    const existing: [string, AgentRuleInput][] = [
      ['10', { effect: 'allow', subject: 'contract', value: mixedVault, max_value_wei: '7', note: 'Vault cap' }],
      ['11', { effect: 'allow', subject: 'contract', value: mixedToken, max_value_wei: '9', note: 'Token call cap' }],
      ['12', { effect: 'allow', subject: 'token', value: mixedToken, max_value_wei: '0', note: 'Token spending disabled' }],
      ['13', { effect: 'allow', subject: 'withdrawal', value: mixedVault, max_value_wei: '5', note: 'Withdrawal cap' }],
      ['14', { effect: 'deny', subject: 'token', value: secondToken, max_value_wei: '0', note: 'Blocked token' }],
      ['15', { effect: 'deny', subject: 'contract', value: mixedVault, max_value_wei: null, note: 'Blocked vault' }],
      ['16', { effect: 'allow', subject: 'address', value: address, max_value_wei: '2', note: 'Other rule' }],
    ];
    gateway.rules = new Map(structuredClone(existing));
    gateway.frozen = true;
    const options = {
      vault: mixedVault.toLowerCase() as AgentAddress,
      tokens: [mixedToken.toLowerCase() as AgentAddress, secondToken],
    };
    const plan = agentPlans.policy(did, agentPlans.presets(options));
    await plan.run(gateway.owner);
    for (const [id, rule] of existing) expect(gateway.rules.get(id)).toEqual(rule);
    const additions = gateway.calls.filter((call) => call.method === 'POST' && call.path.endsWith('/rules'));
    expect(additions.map((call) => call.body)).toEqual([
      { effect: 'allow', subject: 'contract', value: secondToken },
      { effect: 'allow', subject: 'token', value: secondToken },
    ]);
    expect(gateway.rules.size).toBe(9);
    expect(gateway.calls[0]).toMatchObject({ method: 'GET', path: `/v1/agents/${did}/rules` });
    expect(gateway.calls.at(-1)).toMatchObject({ method: 'POST', path: `/v1/agents/${did}/unfreeze` });
    expect(gateway.frozen).toBe(false);
    const count = gateway.calls.length;
    await plan.run(gateway.owner);
    expect(gateway.calls).toHaveLength(count);
    const before = structuredClone([...gateway.rules]);
    await agentPlans.policy(did, agentPlans.presets(options)).run(gateway.owner);
    expect([...gateway.rules]).toEqual(before);
    expect(gateway.rulePosts).toBe(2);
    expect(gateway.calls.slice(count).map((call) => [call.method, call.path.split('/').pop()])).toEqual([
      ['GET', 'rules'], ['PUT', 'policy'], ['POST', 'unfreeze'],
    ]);
  });

  it.each([
    ['GET', 'rules'], ['PUT', 'policy'], ['POST', 'rules'], ['POST', 'unfreeze'],
  ])('keeps a frozen agent frozen when %s %s fails and resumes to unfreeze last', async (method, route) => {
    const gateway = new Gateway();
    gateway.frozen = true;
    gateway.failPath = `/v1/agents/${did}/${route}`;
    gateway.failMethod = method;
    const plan = createPolicyPlan(did, evoSwapPreset({ vault, tokens: [token] }));
    await expect(plan.run(gateway.owner)).rejects.toThrow('temporarily_unavailable');
    expect(gateway.frozen).toBe(true);
    expect(gateway.calls.filter((call) => call.path.endsWith('/unfreeze'))).toHaveLength(route === 'unfreeze' ? 1 : 0);
    await plan.run(gateway.owner);
    expect(gateway.frozen).toBe(false);
    expect(gateway.calls.at(-1)).toMatchObject({ method: 'POST', path: `/v1/agents/${did}/unfreeze` });
    expect(gateway.rules.size).toBe(5);
  });

  it('re-reads after a partial preset failure and preserves a newly capped allow on retry', async () => {
    const gateway = new Gateway();
    gateway.frozen = true;
    gateway.failRulePostAt = 2;
    const plan = createPolicyPlan(did, evoSwapPreset({ vault, tokens: [token] }));
    await expect(plan.run(gateway.owner)).rejects.toThrow('temporarily_unavailable');
    expect(gateway.frozen).toBe(true);
    expect(gateway.calls.some((call) => call.path.endsWith('/unfreeze'))).toBe(false);
    await gateway.owner.addRule(did, { effect: 'allow', subject: 'token', value: token, max_value_wei: '3', note: 'New cap' });
    const before = gateway.calls.length;
    await plan.run(gateway.owner);
    expect(gateway.calls[before]).toMatchObject({ method: 'GET', path: `/v1/agents/${did}/rules` });
    expect([...gateway.rules.values()]).toContainEqual({ effect: 'allow', subject: 'token', value: token, max_value_wei: '3', note: 'New cap' });
    expect(gateway.calls.slice(before).filter((call) => call.method === 'POST' && call.path.endsWith('/rules')).map((call) => call.body)).toEqual([
      { effect: 'allow', subject: 'withdrawal', value: vault },
    ]);
    expect(gateway.frozen).toBe(false);
  });

  it('does not upsert a rule again after its successful write loses the reply', async () => {
    const gateway = new Gateway();
    gateway.frozen = true;
    gateway.loseRuleResponse = true;
    const plan = createPolicyPlan(did, evoSwapPreset({ vault, tokens: [token] }));
    await expect(plan.run(gateway.owner)).rejects.toThrow('Connection interrupted');
    expect(gateway.frozen).toBe(true);
    const inserted = [...gateway.rules].find(([, rule]) => rule.subject === 'contract' && rule.value === token)!;
    gateway.rules.set(inserted[0], { ...inserted[1], max_value_wei: '4', note: 'Retain cap' });
    await plan.run(gateway.owner);
    expect(gateway.rules.get(inserted[0])).toMatchObject({ max_value_wei: '4', note: 'Retain cap' });
    expect(gateway.rulePosts).toBe(3);
    expect(gateway.frozen).toBe(false);
  });

  it('rejects unfreeze before policy edits', () => {
    expect(() => createPolicyPlan(did, [{ kind: 'unfreeze' }, { kind: 'policy', patch: { mode: 'trade_only' } }])).toThrow('final policy step');
  });
});

describe('agent revoke plans', () => {
  it('sweeps tokens then native to the owner, freezes, zeroes caps and deletes every rule and budget', async () => {
    const gateway = new Gateway();
    const plan = await createRevokePlan(gateway.owner, did, holdings);
    const saved: AgentRevokeCheckpoint[] = [];
    await plan.run(gateway.owner, (state) => { saved.push(state); });
    expect(gateway.swept).toEqual([{ token, amount: '200' }, { token: null, amount: '17' }]);
    expect(gateway.frozen).toBe(true);
    expect(gateway.policy).toMatchObject({ mode: 'read_only', max_tx_value_wei: '0', max_daily_value_wei: '0', max_approve_wei: '0' });
    expect(gateway.rules.size).toBe(0);
    expect(gateway.budgets.size).toBe(0);
    expect(gateway.calls.filter((call) => call.method !== 'GET').map((call) => call.path.split('/').slice(-1)[0])).toEqual(['sweep', 'sweep', 'freeze', 'policy', '1', '2', '1']);
    expect(saved[0]).toMatchObject({ next: 0, sweepPending: true });
    expect(plan.done).toBe(true);
    const count = gateway.calls.length;
    await resumeRevokePlan(JSON.parse(JSON.stringify(plan.checkpoint))).run(gateway.owner);
    expect(gateway.calls).toHaveLength(count);
  });

  it.each(['freeze', 'policy', 'rules/1', 'rules/2', 'budgets/1'])('resumes after a failed %s without repeating completed sweeps', async (route) => {
    const gateway = new Gateway();
    const plan = await createRevokePlan(gateway.owner, did, holdings);
    gateway.failPath = `/v1/agents/${did}/${route}`;
    await expect(plan.run(gateway.owner)).rejects.toBeInstanceOf(AgentRevokeError);
    const recovered = resumeRevokePlan(JSON.parse(JSON.stringify(plan.checkpoint)));
    await recovered.run(gateway.owner);
    expect(recovered.done).toBe(true);
    expect(gateway.swept).toHaveLength(2);
    expect(gateway.rules.size).toBe(0);
    expect(gateway.budgets.size).toBe(0);
  });

  it('requires reconciliation after a lost sweep reply and never sends it twice', async () => {
    const gateway = new Gateway();
    const plan = await createRevokePlan(gateway.owner, did, holdings);
    gateway.loseSweepResponse = true;
    await expect(plan.run(gateway.owner)).rejects.toBeInstanceOf(AgentRevokeError);
    const recovered = resumeRevokePlan(plan.checkpoint);
    await expect(recovered.run(gateway.owner)).rejects.toThrow('Reconcile');
    expect(gateway.swept).toHaveLength(1);
    recovered.resolveSweep({ status: 'submitted', txHash });
    await recovered.run(gateway.owner);
    expect(gateway.swept).toHaveLength(2);
    expect(recovered.done).toBe(true);
  });

  it('retries a sweep only after confirming that it was not submitted', async () => {
    const gateway = new Gateway();
    const plan = await createRevokePlan(gateway.owner, did, holdings);
    gateway.failPath = `/v1/agents/${did}/sweep`;
    await expect(plan.run(gateway.owner)).rejects.toThrow();
    plan.resolveSweep({ status: 'not_submitted' });
    await plan.run(gateway.owner);
    expect(gateway.swept).toHaveLength(2);
  });

  it('refuses unknown or duplicate balances instead of silently omitting holdings', async () => {
    const gateway = new Gateway();
    await expect(createRevokePlan(gateway.owner, did, { native_wei: null, tokens: [] })).rejects.toThrow();
    await expect(createRevokePlan(gateway.owner, did, { native_wei: '0', tokens: [{ token, balance: null }] })).rejects.toThrow();
    await expect(createRevokePlan(gateway.owner, did, { native_wei: '0', tokens: [{ token, balance: '1' }, { token, balance: '1' }] })).rejects.toThrow('Duplicate');
    expect(gateway.calls).toHaveLength(0);
  });
});

describe('agent creation', () => {
  it('authenticates, provisions and claims with valid signatures, delivers the key once and wipes every key buffer', async () => {
    const gateway = new Gateway();
    const generate = globalThis.crypto.getRandomValues.bind(globalThis.crypto);
    let seed: Uint8Array | undefined;
    vi.spyOn(globalThis.crypto, 'getRandomValues').mockImplementation((bytes) => {
      const result = generate(bytes);
      if (result instanceof Uint8Array && result.length === 32) seed = result;
      return result;
    });
    const plan = creation(gateway);
    let delivered: AgentKeyFile | undefined;
    const deliver = vi.fn(async (file: AgentKeyFile) => {
      delivered = file;
      const decoded = JSON.parse(new TextDecoder().decode(file.bytes));
      expect(decoded).toMatchObject({ version: 1, algorithm: 'ed25519', did: gateway.createdDid, public_key: gateway.publicKeyHex });
      const exportedSeed = Buffer.from(decoded.private_key, 'hex');
      expect(Buffer.from(ed25519.getPublicKey(exportedSeed)).toString('hex')).toBe(gateway.publicKeyHex);
      exportedSeed.fill(0);
      expect(seed!.every((byte) => byte === 0)).toBe(true);
    });
    const result = await plan.run(deliver);
    expect(deliver).toHaveBeenCalledTimes(1);
    expect(result).toEqual({ did: gateway.createdDid, ownerUserId, wallet, provision: { state: 'evm_key', awaiting: 'owner' } });
    expect(delivered!.bytes.every((byte) => byte === 0)).toBe(true);
    expect(seed!.every((byte) => byte === 0)).toBe(true);
    expect(gateway.calls.map((call) => call.path.split('/').pop())).toEqual(['challenge', 'verify', 'provision', 'me', 'claim']);
    await expect(plan.run(deliver)).rejects.toThrow('already been used');
    expect(deliver).toHaveBeenCalledTimes(1);
  });

  it.each(['challenge', 'verify', 'provision', 'me', 'claim', 'delivery'])('erases the seed and forbids replay after %s fails', async (stage) => {
    const gateway = new Gateway();
    const generate = globalThis.crypto.getRandomValues.bind(globalThis.crypto);
    let seed: Uint8Array | undefined;
    let file: AgentKeyFile | undefined;
    vi.spyOn(globalThis.crypto, 'getRandomValues').mockImplementation((bytes) => {
      const result = generate(bytes);
      if (result instanceof Uint8Array && result.length === 32) seed = result;
      return result;
    });
    const originalFetch = gateway.fetch;
    const fetchImpl: typeof fetch = async (input, init) => {
      if (new URL(String(input)).pathname.endsWith(`/${stage}`)) return Response.json({ error: 'failed' }, { status: 503 });
      return originalFetch(input, init);
    };
    gateway.owner = new OwnerClient({ apiUrl: 'http://127.0.0.1', token: 'owner-test-token', fetch: fetchImpl });
    gateway.agent = new AgentClient({ apiUrl: 'http://127.0.0.1', fetch: fetchImpl });
    const deliver = vi.fn((value: AgentKeyFile) => { file = value; throw new Error('Delivery failed'); });
    const plan = creation(gateway);
    await expect(plan.run(deliver)).rejects.toMatchObject({ name: 'AgentCreationError', stage });
    expect(seed!.every((byte) => byte === 0)).toBe(true);
    if (stage === 'delivery') expect(file!.bytes.every((byte) => byte === 0)).toBe(true);
    else expect(deliver).not.toHaveBeenCalled();
    await expect(plan.run(deliver)).rejects.toThrow('already been used');
  });

  it('stops refused provisioning before claim or delivery', async () => {
    const gateway = new Gateway();
    gateway.provisionState = 'refused';
    const deliver = vi.fn();
    await expect(creation(gateway).run(deliver)).rejects.toBeInstanceOf(AgentCreationError);
    expect(deliver).not.toHaveBeenCalled();
    expect(gateway.calls.some((call) => call.path.endsWith('/claim'))).toBe(false);
  });
});

describe('agent activity', () => {
  it('formats the owner activity without precision loss or invented transaction status', async () => {
    const gateway = new Gateway();
    const events = await agentPlans.activity(gateway.owner, did);
    expect(events[0]).toEqual({ kind: 'transaction', label: 'Transaction', to: address, valueWei: '9007199254740993000000001', valuePax: '9007199.254740993000000001', txHash, createdAt: '2026-01-02T03:04:05.000Z' });
    expect(events[1]).toMatchObject({ label: 'Message signed', valuePax: '0', txHash: null, to: null });
    expect(formatAgentActivity({ did, events: [] })).toEqual([]);
    expect(formatAgentActivity({ did, events: [{ ...gateway.events[0]!, kind: 'constructor', value_wei: '1' }] })[0]).toMatchObject({ label: 'constructor', valuePax: '0.000000000000000001' });
    expect(() => formatAgentActivity({ did, events: [{ ...gateway.events[0]!, created_at: 'invalid' }] })).toThrow();
  });
});
