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

describe('C11 event stream', () => {
  async function connect(app = h.app, last?: string, headers = h.headers) {
    if (!app.server.listening) await app.listen({ host: '127.0.0.1', port: 0 });
    const address = app.server.address();
    if (!address || typeof address === 'string') throw new Error('Expected a loopback listener.');
    const controller = new AbortController();
    const response = await fetch(`http://127.0.0.1:${address.port}/v1/connect/events`, {
      headers: { ...headers, ...(last ? { 'Last-Event-ID': last } : {}) }, signal: controller.signal,
    });
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('text/event-stream');
    const reader = response.body!.getReader();
    let buffer = '';
    async function until(fragment: string) {
      const timeout = setTimeout(() => controller.abort(), 5000);
      try {
        while (!buffer.includes(fragment)) {
          const next = await reader.read();
          if (next.done) throw new Error('Stream closed before the event.');
          buffer += new TextDecoder().decode(next.value);
        }
        return buffer;
      } finally { clearTimeout(timeout); }
    }
    return { response, reader, until, close: () => controller.abort() };
  }
  it('replays pending proposals after reconnect and after service restart', async () => {
    const id = await h.pair();
    const first = await connect();
    let cursor: string;
    try {
      const content = await first.until(`"id":"${id}"`);
      expect(content).toContain('event: proposal');
      cursor = /id: (\d+)/.exec(content)![1]!;
    } finally { first.close(); }
    const second = await connect(h.app, cursor);
    try { expect(await second.until(`"id":"${id}"`)).toContain('event: proposal'); }
    finally { second.close(); }
    await h.app.close();
    const restarted = createConnectService({ config: h.config, store: h.store, walletconnect: h.relay, risk: h.risk, now: h.now });
    try {
      await restarted.app.ready();
      const third = await connect(restarted.app, cursor);
      try { expect(await third.until(`"id":"${id}"`)).toContain('event: proposal'); }
      finally { third.close(); }
    } finally { await restarted.app.close(); }
  });
  it('delivers live requests, replays pending requests, and isolates addresses', async () => {
    const session = await h.approve();
    const stream = await connect();
    const id = randomUUID();
    try {
      await h.emit({ type: 'request', request: { id, topic: session.topic, method: 'eth_accounts', params: [], chain_id: 125, expires_at: new Date(h.now().getTime() + 300_000).toISOString() } });
      expect(await stream.until(`"id":"${id}"`)).toContain('event: request');
    } finally { stream.close(); }
    const reconnect = await connect();
    try { expect(await reconnect.until(`"id":"${id}"`)).toContain('event: request'); }
    finally { reconnect.close(); }
    expect(await h.store.replay(h.other.address, '0', true)).toEqual([]);
    const other = await connect(h.app, undefined, h.otherHeaders);
    try {
      const content = await other.until(': connected');
      expect(content).not.toContain(id);
    } finally { other.close(); }
  });
  it('requires bearer authentication, validates cursors and closes at token expiry', async () => {
    expect((await h.app.inject('/v1/connect/events')).statusCode).toBe(401);
    expect((await h.app.inject({ url: '/v1/connect/events', headers: { ...h.headers, 'last-event-id': 'invalid' } })).statusCode).toBe(400);
    const stream = await connect();
    try {
      await stream.until(': connected');
      h.advance(43_200_000);
      expect((await stream.reader.read()).done).toBe(true);
    } finally { stream.close(); }
  });
  it('replays session deletion after the last event id', async () => {
    const session = await h.approve();
    const cursor = await h.store.latestSequence(h.account.address);
    await h.app.inject({ method: 'DELETE', url: `/v1/connect/sessions/${session.topic}`, headers: h.headers });
    const stream = await connect(h.app, cursor);
    try { expect(await stream.until('event: session_deleted')).toContain(session.topic); }
    finally { stream.close(); }
  });
});
