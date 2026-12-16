import { beforeAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { randomUUID, randomBytes } from 'node:crypto';
import { Pool } from 'pg';
import { exportPKCS8, generateKeyPair, createLocalJWKSet, jwtVerify } from 'jose';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { SignClient } from '@walletconnect/sign-client';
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

describe('C11 browser controller boundary', () => {
  function input() { return { uri: h.uri, origin: 'https://browser-dapp.example', owner: h.account.address, browser_session: randomUUID() }; }
  it('accepts only the configured Authorization Bearer service token', async () => {
    const payload = input();
    for (const headers of [{}, h.headers, { authorization: 'Bearer another-service' }, { authorization: `Basic ${h.config.internalToken}` }, { 'x-service-token': h.config.internalToken }]) {
      expect((await h.app.inject({ method: 'POST', url: '/internal/v1/pairings', headers, payload })).statusCode).toBe(401);
    }
    expect(h.relay.pair).not.toHaveBeenCalled();
    const result = await h.app.inject({ method: 'POST', url: '/internal/v1/pairings', headers: { authorization: `Bearer ${h.config.internalToken}` }, payload });
    expect(result.statusCode).toBe(200);
    await h.drain();
    expect(h.relay.pair).toHaveBeenCalledExactlyOnceWith({ ...payload, source: 'browser' });
    const events = await h.store.replay(h.account.address, undefined, true);
    expect(events).toHaveLength(1);
    expect(events[0]!.data).toMatchObject({ origin: payload.origin, origin_status: 'verified', chain_id: 125 });
    expect((await h.store.getPairing(result.json().pairing_id))?.owner).toBe(h.account.address);
  });
  it('rejects unknown fields, invalid origins and non-v2 pairings', async () => {
    const headers = { authorization: `Bearer ${h.config.internalToken}` };
    for (const payload of [{ ...input(), source: 'browser' }, { ...input(), origin: 'http://example.test' }, { ...input(), origin: 'https://dapp.example/path' }, { ...input(), uri: 'wc:invalid@1' }]) {
      expect((await h.app.inject({ method: 'POST', url: '/internal/v1/pairings', headers, payload })).statusCode).toBe(400);
    }
    expect(h.relay.pair).not.toHaveBeenCalled();
    expect((await h.app.inject({ method: 'POST', url: '/v1/connect/pairings', headers: h.headers, payload: { uri: h.uri, source: 'paste', origin: 'https://forged.example' } })).statusCode).toBe(400);
  });
  it('selects configured adapters without opening remote connections at construction', async () => {
    const internalToken = randomBytes(32).toString('hex');
    const config = readConfig({ CONNECT_INTERNAL_TOKEN: internalToken, WALLETCONNECT_PROJECT_ID: 'test-project',
      CONNECT_WALLETCONNECT_RELAY_URL: 'ws://127.0.0.1:1234', CONNECT_RISK_RPC_URL: 'http://127.0.0.1:1234' });
    expect(config.internalToken).toBe(internalToken);
    expect(config.walletConnectProjectId).toBe('test-project');
    expect(config.walletConnectRelayUrl).toBe('ws://127.0.0.1:1234');
    expect(config.riskRpcUrl).toBe('http://127.0.0.1:1234');
    const initialize = vi.spyOn(SignClient, 'init').mockRejectedValue(new Error('Unexpected relay initialization.'));
    const fetch = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Unexpected HTTP request.'));
    const relay = createWalletConnectAdapter(config);
    try {
      expect(relay.available).toBe(true);
      expect(createRiskAssessor(config).available).toBe(true);
      expect(initialize).not.toHaveBeenCalled();
      expect(fetch).not.toHaveBeenCalled();
    } finally {
      await relay.close();
      initialize.mockRestore();
      fetch.mockRestore();
    }
  });
  it('keeps unconfigured adapters unavailable and refuses pairing and assessment', async () => {
    const config = readConfig({});
    const relay = createWalletConnectAdapter(config);
    const risk = createRiskAssessor(config);
    try {
      expect(relay.available).toBe(false);
      expect(risk.available).toBe(false);
      expect(await relay.sessions()).toEqual([]);
      await expect(relay.pair({ uri: h.uri, owner: h.account.address, source: 'paste' }))
        .rejects.toMatchObject({ code: 'walletconnect_unavailable', statusCode: 503 });
      await expect(risk.assess({ origin: 'https://dapp.example', origin_status: 'unverified', owner: h.account.address, chain_id: 125 }))
        .rejects.toMatchObject({ code: 'risk_unavailable', statusCode: 503 });
    } finally { await relay.close(); }
  });
});
