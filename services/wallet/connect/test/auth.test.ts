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

describe('C11 account sign-in', () => {
  async function challenge() {
    const response = await h.app.inject({ method: 'POST', url: '/v1/connect/auth/challenge', payload: { address: h.account.address } });
    expect(response.statusCode).toBe(200);
    return response.json();
  }
  it('verifies EIP-4361, publishes public ES256 keys, and consumes each nonce once', async () => {
    const proof = await challenge();
    expect(proof.message).toContain('link.paxportwallet.com wants you to sign in');
    expect(proof.message).toContain('Chain ID: 125');
    expect(proof.message).toContain(`Nonce: ${proof.nonce}`);
    expect(Date.parse(proof.expires_at) - h.now().getTime()).toBe(600_000);
    const signature = await h.account.signMessage({ message: proof.message });
    const input = { method: 'POST' as const, url: '/v1/connect/auth/verify', payload: { message: proof.message, signature } };
    const response = await h.app.inject(input);
    expect(response.statusCode).toBe(200);
    const auth = response.json();
    expect(auth.address).toBe(h.account.address);
    const jwks = (await h.app.inject('/.well-known/jwks.json')).json();
    expect(jwks.keys[0]).toMatchObject({ kty: 'EC', crv: 'P-256', alg: 'ES256' });
    expect(jwks.keys[0]).not.toHaveProperty('d');
    const verified = await jwtVerify(auth.token, createLocalJWKSet(jwks), { issuer: 'https://link.paxportwallet.com', audience: 'paxeer-wallet', currentDate: h.now() });
    expect(verified.payload.sub).toBe(h.account.address);
    expect(verified.payload.exp! - verified.payload.iat!).toBe(43_200);
    expect((await h.app.inject(input)).statusCode).toBe(401);
  });
  it('refuses another signature, altered messages and expired challenges', async () => {
    const proof = await challenge();
    const wrong = await h.other.signMessage({ message: proof.message });
    expect((await h.app.inject({ method: 'POST', url: '/v1/connect/auth/verify', payload: { message: proof.message, signature: wrong } })).statusCode).toBe(401);
    const altered = proof.message.replace('Chain ID: 125', 'Chain ID: 1');
    const alteredSignature = await h.account.signMessage({ message: altered });
    expect((await h.app.inject({ method: 'POST', url: '/v1/connect/auth/verify', payload: { message: altered, signature: alteredSignature } })).statusCode).toBe(401);
    h.advance(600_000);
    const signature = await h.account.signMessage({ message: proof.message });
    expect((await h.app.inject({ method: 'POST', url: '/v1/connect/auth/verify', payload: { message: proof.message, signature } })).statusCode).toBe(401);
  });
  it('enforces twelve-hour expiry and strict auth bodies', async () => {
    expect((await h.app.inject({ url: '/v1/connect/sessions', headers: h.headers })).statusCode).toBe(200);
    h.advance(43_200_000);
    expect((await h.app.inject({ url: '/v1/connect/sessions', headers: h.headers })).statusCode).toBe(401);
    expect((await h.app.inject({ method: 'POST', url: '/v1/connect/auth/challenge', payload: { address: h.account.address, bearer: 'not-accepted' } })).statusCode).toBe(400);
    expect((await h.app.inject({ method: 'POST', url: '/v1/connect/auth/challenge', payload: { address: 'invalid' } })).statusCode).toBe(400);
  });
  it('keeps production factories inert and readiness unavailable without their implementations', async () => {
    expect(createWalletConnectAdapter(h.config).available).toBe(false);
    expect(createRiskAssessor(h.config).available).toBe(false);
    const unavailable = createConnectService({ config: readConfig({}) });
    try {
      expect((await unavailable.app.inject('/healthz')).statusCode).toBe(200);
      expect((await unavailable.app.inject('/readyz')).statusCode).toBe(503);
    } finally { await unavailable.app.close(); }
  });
});
