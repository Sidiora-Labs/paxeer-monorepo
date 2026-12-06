import { beforeAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { randomUUID, randomBytes, createHash } from 'node:crypto';
import { Pool } from 'pg';
import { exportPKCS8, generateKeyPair, createLocalJWKSet, jwtVerify } from 'jose';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { createConnectService } from '../src/server.js';
import { ConnectStore } from '../src/db/store.js';
import { readConfig } from '../src/config.js';
import { createUnavailableWalletConnectAdapter, createWalletConnectAdapter, type RelayEvent, type RelaySession } from '../src/walletconnect/index.js';
import { createRiskAssessor, type RiskAssessment } from '../src/risk/index.js';
import { METHODS } from '../src/pipeline/methods.js';


let databaseUrl: string;
beforeAll(() => {
  const configuredUrl = process.env.CONNECT_DATABASE_URL;
  if (!configuredUrl) throw new Error('Run the tests through the local database wrapper.');
  let url: URL;
  try { url = new URL(configuredUrl); }
  catch { throw new Error('Tests require a valid local database URL.'); }
  if (!['postgres:', 'postgresql:'].includes(url.protocol) ||
      !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) {
    throw new Error('Tests require a local database.');
  }
  databaseUrl = configuredUrl;
});

async function harness() {
  const admin = new Pool({ connectionString: databaseUrl });
  const schema = `connect_${randomUUID().replaceAll('-', '')}`;
  await admin.query(`CREATE SCHEMA "${schema}"`);
  const pool = new Pool({ connectionString: databaseUrl, options: `-c search_path=${schema}` });
  let time = Date.now();
  const now = () => new Date(time);
  const store = new ConnectStore(pool, now);
  const keys = await generateKeyPair('ES256', { extractable: true });
  const config = { ...readConfig({}), tokenPrivateKey: await exportPKCS8(keys.privateKey), internalToken: randomBytes(32).toString('hex') };
  const account = privateKeyToAccount(generatePrivateKey());
  const other = privateKeyToAccount(generatePrivateKey());
  const uri = `wc:${randomBytes(32).toString('hex')}@2?relay-protocol=irn&symKey=${randomBytes(32).toString('hex')}`;
  let listener: ((event: RelayEvent) => void) | undefined;
  let lastProposal = '';
  const peer = { name: 'Local dApp', url: 'https://dapp.example', icons: [] };
  const session = (topic = randomUUID()): RelaySession => ({ topic, peer, origin: peer.url, origin_status: 'unverified',
    accounts: [`eip155:125:${account.address}`], chains: ['eip155:125'], methods: [...METHODS], events: ['accountsChanged'],
    created_at: now().toISOString(), last_used_at: now().toISOString(), expires_at: new Date(time + 86_400_000).toISOString() });
  const relay = { ...createUnavailableWalletConnectAdapter(), available: true,
    pair: vi.fn(async () => {
      const pairing_id = randomUUID();
      lastProposal = randomUUID();
      listener?.({ type: 'proposal', proposal: { id: lastProposal, pairing_id, peer, origin: peer.url, origin_status: 'unverified',
        chains: ['eip155:125'], methods: [...METHODS], events: ['accountsChanged'], expires_at: new Date(time + 600_000).toISOString() } });
      return { pairing_id };
    }),
    approve: vi.fn(async (_id, approval) => ({ ...session(), ...approval })),
    reject: vi.fn(async () => {}), respond: vi.fn(async () => {}), disconnect: vi.fn(async () => {}),
    subscribe: vi.fn(callback => { listener = callback; return () => { listener = undefined; }; }),
    close: vi.fn(async () => {}),
  };
  const risk = { available: true, assess: vi.fn(async (): Promise<RiskAssessment> => ({ risk: [], simulation: { ok: true, gas: '21000' } })) };
  const logs: string[] = [];
  const service = createConnectService({ config, store, walletconnect: relay, risk, now,
    logStream: { write: message => { logs.push(message); } } });
  await service.app.ready();
  const headers = { authorization: `Bearer ${(await service.tokens!.issue(account.address)).token}` };
  const otherHeaders = { authorization: `Bearer ${(await service.tokens!.issue(other.address)).token}` };
  async function pair() {
    const response = await service.app.inject({ method: 'POST', url: '/v1/connect/pairings', headers, payload: { uri, source: 'paste' } });
    expect(response.statusCode).toBe(200);
    await service.drain();
    return lastProposal;
  }
  async function approve() {
    const id = await pair();
    const response = await service.app.inject({ method: 'POST', url: `/v1/connect/proposals/${id}/approve`, headers,
      payload: { accounts: [`eip155:125:${account.address}`], methods: [...METHODS], events: ['accountsChanged'] } });
    expect(response.statusCode).toBe(200);
    return response.json().session as RelaySession;
  }
  async function emit(event: RelayEvent) { listener?.(event); await service.drain(); }
  return { ...service, config, store, account, other, headers, otherHeaders, uri, relay, risk, pair, approve, session, emit, now, logs, peer,
    advance: (milliseconds: number) => { time += milliseconds; },
    close: async () => { await service.app.close(); await store.close(); await admin.query(`DROP SCHEMA "${schema}" CASCADE`); await admin.end(); },
  };
}
let h: Awaited<ReturnType<typeof harness>>;
beforeEach(async () => { h = await harness(); });
afterEach(async () => { await h?.close(); });

describe('C11 proposals and sessions', () => {
  it.each([false, true])('logs blocklisted proposals without publishing them even when relay rejection fails: %s', async rejectionFails => {
    const password = randomBytes(32).toString('hex');
    const token = randomBytes(32).toString('hex');
    h.peer.url = `https://user:${password}@blocked.example/private?token=${token}#fragment\nforged-log`;
    h.risk.assess.mockResolvedValue({ risk: ['blocklisted'] });
    if (rejectionFails) h.relay.reject.mockRejectedValueOnce(new Error('Relay rejection failed.'));
    const id = await h.pair();
    expect(h.relay.reject).toHaveBeenCalledExactlyOnceWith(id, 'Origin is blocklisted.');
    const records = h.logs.map(line => JSON.parse(line));
    const refusals = records.filter(record => record.event === 'connect_origin_refused');
    expect(refusals).toHaveLength(1);
    expect(refusals[0]).toEqual({ level: 40, time: expect.any(Number),
      event: 'connect_origin_refused', reason: 'blocklisted', kind: 'proposal',
      origin_hash: createHash('sha256').update(h.peer.url).digest('hex'),
      msg: 'Connection refused: blocklisted origin.' });
    const output = h.logs.join('');
    for (const sensitive of [h.peer.url, password, token, 'forged-log', h.uri, h.account.address,
      h.headers.authorization.slice(7), h.config.internalToken, h.config.tokenPrivateKey]) {
      expect(output.includes(sensitive)).toBe(false);
    }
    expect(h.relay.approve).not.toHaveBeenCalled();
    expect((await h.store.query('SELECT * FROM connect_proposals')).rowCount).toBe(0);
    expect((await h.store.query('SELECT * FROM connect_events')).rowCount).toBe(0);
    expect((await h.store.query('SELECT * FROM connect_sessions')).rowCount).toBe(0);
    expect(await h.store.replay(h.account.address, undefined, true)).toEqual([]);
    expect((await h.app.inject({ url: '/v1/connect/sessions', headers: h.headers })).json()).toEqual({ sessions: [] });
  });
  it('pairs, approves the account and persists session metadata', async () => {
    const session = await h.approve();
    expect(session.origin_status).toBe('unverified');
    expect(h.relay.approve).toHaveBeenCalledOnce();
    const result = await h.app.inject({ url: '/v1/connect/sessions', headers: h.headers });
    expect(result.json().sessions).toEqual([session]);
    expect((await h.app.inject({ url: '/v1/connect/sessions', headers: h.otherHeaders })).json().sessions).toEqual([]);
    const stored = await h.store.query('SELECT peer,origin,origin_status,accounts,methods FROM connect_sessions WHERE topic=$1', [session.topic]);
    expect(stored.rows[0].accounts).toEqual(session.accounts);
    expect(stored.rows[0].peer).toEqual(session.peer);
    const pairing = await h.store.query('SELECT row_to_json(p) AS value FROM connect_pairings p');
    expect(JSON.stringify(pairing.rows)).not.toContain('symKey');
  });
  it('rejects proposals with 4001 once and excludes them from replay', async () => {
    const id = await h.pair();
    const input = { method: 'POST' as const, url: `/v1/connect/proposals/${id}/reject`, headers: h.headers, payload: { reason: 'Declined' } };
    expect((await h.app.inject(input)).statusCode).toBe(204);
    expect(h.relay.reject).toHaveBeenCalledWith(id, '4001: Declined');
    expect((await h.app.inject(input)).statusCode).toBe(404);
    expect(h.relay.reject).toHaveBeenCalledOnce();
    expect(await h.store.replay(h.account.address, undefined, true)).toEqual([]);
  });
  it('refuses cross-account and expanded approvals without resolving the proposal', async () => {
    const id = await h.pair();
    const url = `/v1/connect/proposals/${id}/approve`;
    const payload = { accounts: [`eip155:125:${h.other.address}`], methods: ['personal_sign'], events: [] };
    expect((await h.app.inject({ method: 'POST', url, headers: h.headers, payload })).statusCode).toBe(403);
    expect((await h.app.inject({ method: 'POST', url, headers: h.otherHeaders, payload })).statusCode).toBe(404);
    expect((await h.app.inject({ method: 'POST', url, headers: h.headers, payload: { ...payload, accounts: [`eip155:125:${h.account.address}`], events: ['unrequested'] } })).statusCode).toBe(400);
    expect(h.relay.approve).not.toHaveBeenCalled();
    expect(await h.store.getProposal(id, h.account.address)).toBeDefined();
  });
  it('revokes one and all sessions only for the authenticated account', async () => {
    const first = await h.approve();
    const second = await h.approve();
    const foreign = { ...h.session(), accounts: [`eip155:125:${h.other.address}`] };
    await h.store.saveSession(h.other.address, foreign);
    expect((await h.app.inject({ method: 'DELETE', url: `/v1/connect/sessions/${first.topic}`, headers: h.otherHeaders })).statusCode).toBe(404);
    expect((await h.app.inject({ method: 'DELETE', url: `/v1/connect/sessions/${first.topic}`, headers: h.headers })).statusCode).toBe(204);
    expect((await h.store.sessions(h.account.address)).map(s => s.topic)).toEqual([second.topic]);
    expect((await h.app.inject({ method: 'DELETE', url: '/v1/connect/sessions', headers: h.headers })).statusCode).toBe(204);
    expect(await h.store.sessions(h.account.address)).toEqual([]);
    expect(await h.store.sessions(h.other.address)).toEqual([foreign]);
    expect(h.relay.disconnect.mock.calls.map(call => call[0])).toEqual([first.topic, second.topic]);
    expect((await h.store.query('SELECT * FROM connect_revocations')).rowCount).toBe(2);
  });
  it('expires proposals and refuses approval after their deadline', async () => {
    const id = await h.pair();
    h.advance(600_000);
    await h.pipeline!.expire();
    expect(await h.store.getProposal(id, h.account.address)).toBeUndefined();
    expect((await h.store.replay(h.account.address, '0')).some(event => event.kind === 'expired' && event.item_id === id)).toBe(true);
  });
});
