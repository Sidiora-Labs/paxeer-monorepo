import { beforeAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { randomUUID, randomBytes } from 'node:crypto';
import { Pool } from 'pg';
import { exportPKCS8, generateKeyPair, createLocalJWKSet, jwtVerify } from 'jose';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { createConnectService } from '../src/server.js';
import { ConnectStore } from '../src/db/store.js';
import { readConfig } from '../src/config.js';
import { createUnavailableWalletConnectAdapter, createWalletConnectAdapter, type RelayEvent, type RelaySession } from '../src/walletconnect/index.js';
import { createRiskAssessor } from '../src/risk/index.js';
import { METHODS } from '../src/pipeline/methods.js';
import { RequestPipeline } from '../src/pipeline/requests.js';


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
  const risk = { available: true, assess: vi.fn(async () => ({ risk: [], simulation: { ok: true, gas: '21000' } })) };
  const service = createConnectService({ config, store, walletconnect: relay, risk, now });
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
  return { ...service, config, store, account, other, headers, otherHeaders, uri, relay, risk, pair, approve, session, emit, now,
    advance: (milliseconds: number) => { time += milliseconds; },
    close: async () => { await service.app.close(); await store.close(); await admin.query(`DROP SCHEMA "${schema}" CASCADE`); await admin.end(); },
  };
}
let h: Awaited<ReturnType<typeof harness>>;
beforeEach(async () => { h = await harness(); });
afterEach(async () => { await h?.close(); });

describe('C11 request pipeline', () => {
  async function incoming(method = 'personal_sign', params: unknown = ['0x1234', h.account.address], chain_id = 125) {
    const session = await h.approve();
    const id = randomUUID();
    await h.emit({ type: 'request', request: { id, topic: session.topic, method, params, chain_id, expires_at: new Date(h.now().getTime() + 3_600_000).toISOString() } });
    return { id, session };
  }
  it('relays exactly the wallet result once under concurrent response attempts', async () => {
    const { id, session } = await incoming();
    h.advance(1000);
    const input = { method: 'POST' as const, url: `/v1/connect/requests/${id}/respond`, headers: h.headers, payload: { result: 'wallet-returned-signature' } };
    const replies = await Promise.all([h.app.inject(input), h.app.inject(input)]);
    expect(replies.map(reply => reply.statusCode).sort()).toEqual([204, 409]);
    expect(h.relay.respond).toHaveBeenCalledExactlyOnceWith(session.topic, id, input.payload);
    expect((await h.store.query('SELECT status,response FROM connect_requests WHERE id=$1', [id])).rows[0]).toEqual({ status: 'answered', response: input.payload });
    expect((await h.store.session(session.topic))?.data.last_used_at).toBe(h.now().toISOString());
  });
  it('passes a user refusal unchanged and rejects malformed or cross-account replies', async () => {
    const { id, session } = await incoming();
    const url = `/v1/connect/requests/${id}/respond`;
    const payload = { error: { code: 4001, message: 'User refused.' } };
    expect((await h.app.inject({ method: 'POST', url, headers: h.otherHeaders, payload })).statusCode).toBe(404);
    for (const invalid of [{}, { ...payload, result: null }, { result: true, extra: true }, { error: { code: '4001', message: 'No' } }]) {
      expect((await h.app.inject({ method: 'POST', url, headers: h.headers, payload: invalid })).statusCode).toBe(400);
    }
    expect(h.relay.respond).not.toHaveBeenCalled();
    expect((await h.app.inject({ method: 'POST', url, headers: h.headers, payload })).statusCode).toBe(204);
    expect(h.relay.respond).toHaveBeenCalledExactlyOnceWith(session.topic, id, payload);
  });
  it('retries a failed delivery with the same answer and refuses replacement answers', async () => {
    const { id, session } = await incoming();
    const payload = { result: { signature: 'wallet-result', chain: 125 } };
    const input = { method: 'POST' as const, url: `/v1/connect/requests/${id}/respond`, headers: h.headers, payload };
    h.relay.respond.mockRejectedValueOnce(new Error('Relay unavailable.'));
    expect((await h.app.inject(input)).statusCode).toBe(500);
    expect((await h.store.query('SELECT status,response,delivered_at FROM connect_requests WHERE id=$1', [id])).rows[0])
      .toEqual({ status: 'answered', response: payload, delivered_at: null });
    expect((await h.app.inject({ ...input, payload: { result: 'replacement' } })).statusCode).toBe(409);
    expect((await h.app.inject({ ...input, headers: h.otherHeaders })).statusCode).toBe(404);
    expect((await h.store.replay(h.account.address, undefined, true)).some(event => event.item_id === id)).toBe(false);
    expect((await h.app.inject(input)).statusCode).toBe(204);
    expect(h.relay.respond.mock.calls).toEqual([[session.topic, id, payload], [session.topic, id, payload]]);
    expect((await h.store.query('SELECT delivered_at FROM connect_requests WHERE id=$1', [id])).rows[0].delivered_at).toBeInstanceOf(Date);
    expect((await h.app.inject(input)).statusCode).toBe(409);
  });
  it('recovers the stored answer after restart even when its request deadline has passed', async () => {
    const { id, session } = await incoming();
    const payload = { error: { code: 4001, message: 'Declined by wallet.' } };
    h.relay.respond.mockRejectedValue(new Error('Relay unavailable.'));
    expect((await h.app.inject({ method: 'POST', url: `/v1/connect/requests/${id}/respond`, headers: h.headers, payload })).statusCode).toBe(500);
    await h.app.close();
    h.advance(300_001);
    h.relay.respond.mockReset().mockResolvedValue(undefined);
    const restarted = createConnectService({ config: h.config, store: h.store, walletconnect: h.relay, risk: h.risk, now: h.now });
    try {
      await restarted.app.ready();
      expect(h.relay.respond).toHaveBeenCalledExactlyOnceWith(session.topic, id, payload);
      await restarted.pipeline!.retryDeliveries();
      await restarted.pipeline!.expire();
      expect(h.relay.respond).toHaveBeenCalledOnce();
      expect((await h.store.query('SELECT response FROM connect_requests WHERE id=$1', [id])).rows[0].response).toEqual(payload);
    } finally { await restarted.app.close(); }
  });
  it('retries a lost acknowledgement with the same relay identity and one logical answer', async () => {
    const { id, session } = await incoming();
    const payload = { result: 'wallet-result' };
    const accepted = new Map<string, unknown>();
    let acknowledgementLost = true;
    h.relay.respond.mockImplementation(async (topic, requestId, response) => {
      const key = `${topic}:${requestId}`;
      if (accepted.has(key)) expect(accepted.get(key)).toEqual(response);
      else accepted.set(key, response);
      if (acknowledgementLost) {
        acknowledgementLost = false;
        throw new Error('Acknowledgement lost.');
      }
    });
    await expect(h.pipeline!.answer(h.account.address, id, payload)).rejects.toThrow('Acknowledgement lost.');
    await h.pipeline!.retryDeliveries();
    await h.pipeline!.retryDeliveries();
    expect(accepted).toEqual(new Map([[`${session.topic}:${id}`, payload]]));
    expect(h.relay.respond).toHaveBeenCalledTimes(2);
  });
  it('serializes delivery from two pipeline instances using database locks', async () => {
    const { id, session } = await incoming();
    const payload = { result: 'wallet-result' };
    await h.store.claimRequest(id, h.account.address, payload);
    const second = new RequestPipeline(new ConnectStore(h.store.pool, h.now), h.relay, h.risk, h.app.log);
    let release!: () => void;
    let started!: () => void;
    const ready = new Promise<void>(resolve => { started = resolve; });
    const barrier = new Promise<void>(resolve => { release = resolve; });
    h.relay.respond.mockImplementation(async () => { started(); await barrier; });
    const first = h.pipeline!.retryDeliveries();
    await ready;
    const next = second.retryDeliveries();
    release();
    await Promise.all([first, next]);
    expect(h.relay.respond).toHaveBeenCalledExactlyOnceWith(session.topic, id, payload);
  });
  it('retries failed expiry delivery without emitting another expiry event', async () => {
    const { id } = await incoming();
    h.advance(300_000);
    h.relay.respond.mockRejectedValueOnce(new Error('Relay unavailable.'));
    await expect(h.pipeline!.expire()).rejects.toThrow('Relay unavailable.');
    await h.pipeline!.retryDeliveries();
    await h.pipeline!.expire();
    expect(h.relay.respond).toHaveBeenCalledTimes(2);
    expect((await h.store.query("SELECT * FROM connect_events WHERE kind='expired' AND item_id=$1", [id])).rowCount).toBe(1);
    expect((await h.store.query('SELECT status,delivered_at FROM connect_requests WHERE id=$1', [id])).rows[0])
      .toEqual({ status: 'expired', delivered_at: expect.any(Date) });
  });
  it('automatically retries responses while the service is running', async () => {
    const { id, session } = await incoming();
    const payload = { result: 'wallet-result' };
    h.relay.respond.mockRejectedValueOnce(new Error('Relay unavailable.'));
    await expect(h.pipeline!.answer(h.account.address, id, payload)).rejects.toThrow('Relay unavailable.');
    await vi.waitFor(async () => {
      expect((await h.store.query('SELECT delivered_at FROM connect_requests WHERE id=$1', [id])).rows[0].delivered_at).toBeInstanceOf(Date);
    }, { timeout: 3000 });
    expect(h.relay.respond.mock.calls).toEqual([[session.topic, id, payload], [session.topic, id, payload]]);
  });
  it.each([true, false])('finishes revoking all pending requests when reply delivery fails, local disconnect: %s', async disconnect => {
    const { id, session } = await incoming();
    const nextId = randomUUID();
    await h.emit({ type: 'request', request: { id: nextId, topic: session.topic, method: 'eth_accounts', params: [], chain_id: 125,
      expires_at: new Date(h.now().getTime() + 300_000).toISOString() } });
    h.relay.respond.mockRejectedValue(new Error('Relay unavailable.'));
    await expect(h.pipeline!.revoke(h.account.address, session.topic, disconnect)).rejects.toThrow('Pending request delivery failed.');
    expect(h.relay.disconnect).toHaveBeenCalledTimes(disconnect ? 1 : 0);
    if (disconnect) expect(h.relay.disconnect).toHaveBeenCalledWith(session.topic);
    expect(h.relay.respond.mock.calls.map(call => call[1]).sort()).toEqual([id, nextId].sort());
    expect(await h.store.sessions(h.account.address)).toEqual([]);
    expect((await h.store.query('SELECT status FROM connect_requests WHERE topic=$1', [session.topic])).rows)
      .toEqual([{ status: 'answered' }, { status: 'answered' }]);
  });
  it('continues revoke-all after one session has a failed pending reply', async () => {
    await incoming();
    await incoming();
    h.relay.respond.mockRejectedValue(new Error('Relay unavailable.'));
    expect((await h.app.inject({ method: 'DELETE', url: '/v1/connect/sessions', headers: h.headers })).statusCode).toBe(500);
    expect(h.relay.disconnect).toHaveBeenCalledTimes(2);
    expect(await h.store.sessions(h.account.address)).toEqual([]);
  });
  it.each(['eth_sign', 'eth_signTransaction', 'wallet_sendCalls', 'wallet_addEthereumChain', 'unknown_method'])('refuses %s with 4200 without a wallet approval', async method => {
    const { id, session } = await incoming(method);
    expect(h.relay.respond).toHaveBeenCalledExactlyOnceWith(session.topic, id, { error: { code: 4200, message: 'Unsupported method or chain.' } });
    expect((await h.store.replay(h.account.address, undefined, true)).some(event => event.kind === 'request')).toBe(false);
  });
  it('refuses other chains and accepts only a switch to 125', async () => {
    await incoming('wallet_switchEthereumChain', [{ chainId: '0x1' }]);
    await incoming('personal_sign', [], 1);
    expect(h.relay.respond).toHaveBeenCalledTimes(2);
    const { id } = await incoming('wallet_switchEthereumChain', [{ chainId: '0x7d' }]);
    expect((await h.store.replay(h.account.address, undefined, true)).some(event => event.item_id === id)).toBe(true);
  });
  it('bounds expiry to five minutes, refuses late responses, and sends one expiry answer', async () => {
    const { id, session } = await incoming();
    const row = (await h.store.query('SELECT data FROM connect_requests WHERE id=$1', [id])).rows[0];
    expect(Date.parse(row.data.expires_at) - h.now().getTime()).toBe(300_000);
    h.advance(300_000);
    expect((await h.app.inject({ method: 'POST', url: `/v1/connect/requests/${id}/respond`, headers: h.headers, payload: { result: 'too-late' } })).statusCode).toBe(409);
    await h.pipeline!.expire();
    await h.pipeline!.expire();
    expect(h.relay.respond).toHaveBeenCalledExactlyOnceWith(session.topic, id, { error: { code: -32000, message: 'Request expired.' } });
  });
  it('stores risk and simulation, deduplicates relay requests, and cancels pending requests on revoke', async () => {
    const { id, session } = await incoming('eth_sendTransaction', [{ from: h.account.address, to: h.other.address }]);
    const row = (await h.store.query('SELECT data FROM connect_requests WHERE id=$1', [id])).rows[0];
    expect(row.data).toMatchObject({ origin: 'https://dapp.example', origin_status: 'unverified', risk: [], simulation: { ok: true, gas: '21000' } });
    await h.emit({ type: 'request', request: row.data });
    expect((await h.store.query("SELECT * FROM connect_events WHERE kind='request' AND item_id=$1", [id])).rowCount).toBe(1);
    expect((await h.app.inject({ method: 'DELETE', url: `/v1/connect/sessions/${session.topic}`, headers: h.headers })).statusCode).toBe(204);
    expect(h.relay.respond).toHaveBeenCalledExactlyOnceWith(session.topic, id, { error: { code: 4001, message: 'Disconnected by wallet.' } });
  });
});
