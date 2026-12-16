import { randomBytes, randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Pool } from 'pg';
import { exportPKCS8, generateKeyPair } from 'jose';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { readConfig } from '../src/config.js';
import { createConnectService } from '../src/server.js';
import { METHODS } from '../src/pipeline/methods.js';
import { createWalletConnectAdapter, type RelaySession } from '../src/walletconnect/index.js';
import { RelayWalletConnectAdapter, type SignClientOptions } from '../src/walletconnect/adapter.js';
import { verificationOrigin, type VerificationContext } from '../src/walletconnect/verify.js';
import { RelayDouble, attested, peer, unverified, localSignRelay } from './relay-double.js';

const initialize = vi.hoisted(() => vi.fn());
vi.mock('@walletconnect/sign-client', () => ({ SignClient: { init: initialize } }));

async function harness(configured = true) {
  if (!process.env.CONNECT_DATABASE_URL) throw new Error('A local PostgreSQL database is required.');
  const admin = new Pool({ connectionString: process.env.CONNECT_DATABASE_URL });
  const schema = `walletconnect_${randomUUID().replaceAll('-', '')}`;
  await admin.query(`CREATE SCHEMA "${schema}"`);
  const database = new URL(process.env.CONNECT_DATABASE_URL);
  database.searchParams.set('options', `-c search_path=${schema}`);
  const keys = await generateKeyPair('ES256', { extractable: true });
  const config = { ...readConfig({}), databaseUrl: database.toString(), tokenPrivateKey: await exportPKCS8(keys.privateKey),
    internalToken: randomBytes(32).toString('hex'), walletConnectProjectId: configured ? 'local-relay-test' : undefined };
  const account = privateKeyToAccount(generatePrivateKey());
  const relay = new RelayDouble();
  initialize.mockImplementation((options: SignClientOptions) => relay.initialize(options));
  const risk = { available: true, assess: async () => ({ risk: [], simulation: { ok: true, gas: '21000' } }) };
  let service = createConnectService({ config, risk });
  await service.app.ready();
  if (configured) await service.walletconnect.sessions();
  const headers = { authorization: `Bearer ${(await service.tokens!.issue(account.address)).token}` };
  const approval = { accounts: [`eip155:125:${account.address}`], methods: [...METHODS], events: ['accountsChanged', 'chainChanged'] };
  async function settle() {
    if (configured) await (service.walletconnect as RelayWalletConnectAdapter).drain();
    await service.drain();
    if (configured) await (service.walletconnect as RelayWalletConnectAdapter).drain();
    await service.drain();
  }
  async function pair(offer = relay.offer()) {
    const response = await service.app.inject({ method: 'POST', url: '/v1/connect/pairings', headers, payload: { uri: offer.uri, source: 'paste' } });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ pairing_id: offer.proposal.pairingTopic });
    await settle();
    return String(offer.proposal.id);
  }
  async function approve(offer = relay.offer({}, attested)) {
    const id = await pair(offer);
    const response = await service.app.inject({ method: 'POST', url: `/v1/connect/proposals/${id}/approve`, headers, payload: approval });
    expect(response.statusCode).toBe(200);
    await settle();
    return response.json().session as RelaySession;
  }
  async function respond(id: string, payload: object) {
    const response = await service.app.inject({ method: 'POST', url: `/v1/connect/requests/${id}/respond`, headers, payload });
    await settle();
    return response;
  }
  return {
    config, account, relay, headers, approval, pair, approve, respond, settle,
    get service() { return service; },
    get app() { return service.app; },
    get store() { return service.store!; },
    get adapter() { return service.walletconnect; },
    async restart() {
      await service.app.close();
      service = createConnectService({ config, risk });
      await service.app.ready();
      await service.walletconnect.sessions();
      await settle();
    },
    async close() {
      await service.app.close();
      await admin.query(`DROP SCHEMA "${schema}" CASCADE`);
      await admin.end();
    },
  };
}

let h: Awaited<ReturnType<typeof harness>> | undefined;
beforeEach(() => { initialize.mockReset(); });
afterEach(async () => { await h?.close(); h = undefined; });

describe('WalletConnect factory and availability', () => {
  it('keeps the factory inert without a project id, including blank settings', async () => {
    for (const projectId of [undefined, '', '  ']) {
      const adapter = createWalletConnectAdapter({ ...readConfig({}), walletConnectProjectId: projectId });
      expect(adapter.available).toBe(false);
      expect(await adapter.sessions()).toEqual([]);
      await expect(adapter.pair({ uri: 'wc:unused', owner: 'unused', source: 'paste' })).rejects.toMatchObject({ code: 'walletconnect_unavailable', statusCode: 503 });
      await adapter.close();
    }
    expect(initialize).not.toHaveBeenCalled();
  });

  it('selects the Sign API adapter through the factory and passes configured options', async () => {
    const relay = new RelayDouble();
    initialize.mockImplementation((options: SignClientOptions) => relay.initialize(options));
    const adapter = createWalletConnectAdapter({ ...readConfig({}), walletConnectProjectId: 'local-relay-test', walletConnectRelayUrl: 'ws://127.0.0.1:1' });
    try {
      expect(adapter).toBeInstanceOf(RelayWalletConnectAdapter);
      expect(adapter.available).toBe(true);
      await adapter.sessions();
      expect(initialize).toHaveBeenCalledOnce();
      expect(relay.client.options).toMatchObject({ projectId: 'local-relay-test', relayUrl: 'ws://127.0.0.1:1', logger: 'silent', telemetryEnabled: false });
    } finally { await adapter.close(); }
    expect(relay.client.transportClosed).toBe(true);
    expect(relay.client.heartbeatStopped).toBe(true);
    expect(relay.client.listenerCount()).toBe(0);
  });

  it('returns the typed unavailable code from the authenticated pairing route', async () => {
    h = await harness(false);
    const offer = h.relay.offer();
    const response = await h.app.inject({ method: 'POST', url: '/v1/connect/pairings', headers: h.headers, payload: { uri: offer.uri, source: 'scan' } });
    expect(response.statusCode).toBe(503);
    expect(response.json().code).toBe('walletconnect_unavailable');
    expect((await h.store.query('SELECT * FROM connect_pairings')).rowCount).toBe(0);
    expect(initialize).not.toHaveBeenCalled();
  });

  it('reports initialization failure without exposing the underlying error', async () => {
    initialize.mockRejectedValue(new Error('Private relay diagnostic'));
    const adapter = createWalletConnectAdapter({ ...readConfig({}), walletConnectProjectId: 'local-relay-test' });
    try {
      await expect(adapter.sessions()).rejects.toMatchObject({ code: 'walletconnect_unavailable', message: 'dApp connections are unavailable.' });
      expect(adapter.available).toBe(false);
    } finally { await adapter.close(); }
  });
});

describe('WalletConnect Sign API through the broker', () => {
  it('pairs, approves chain 125, and answers every C11 method only with the wallet response', async () => {
    h = await harness();
    const session = await h.approve();
    expect(session).toMatchObject({ origin: 'https://dapp.example', origin_status: 'attested', accounts: h.approval.accounts, methods: [...METHODS], chains: ['eip155:125'] });
    expect(h.relay.approvals[0]?.namespaces).toEqual({ eip155: { chains: ['eip155:125'], ...h.approval } });
    const cases = [
      ['eth_sendTransaction', [{ from: h.account.address, to: h.account.address, value: '0x0' }], `0x${'a'.repeat(64)}`],
      ['personal_sign', ['0x1234', h.account.address], '0xwallet-message-signature'],
      ['eth_signTypedData_v4', [h.account.address, { domain: { chainId: 125 }, types: {}, message: {} }], '0xwallet-typed-signature'],
      ['wallet_switchEthereumChain', [{ chainId: '0x7d' }], null],
      ['eth_accounts', [], [h.account.address]],
      ['eth_chainId', [], '0x7d'],
    ] as const;
    for (const [method, params, result] of cases) {
      const previous = h.relay.responses.length;
      const id = await h.relay.client.request(session.topic, method, params);
      await h.settle();
      expect(h.relay.responses).toHaveLength(previous);
      const events = await h.store.replay(h.account.address, undefined, true);
      const request = events.find(event => event.item_id === id);
      expect(request?.data).toMatchObject({ method, params, chain_id: 125, origin_status: 'attested' });
      expect((await h.respond(id, { result })).statusCode).toBe(204);
      expect(h.relay.responses.at(-1)).toEqual({ topic: session.topic, response: { jsonrpc: '2.0', id: Number(id.split(':').at(-1)), result } });
      expect((await h.respond(id, { result: 'second answer' })).statusCode).toBe(409);
      expect(h.relay.responses).toHaveLength(previous + 1);
    }
    expect(h.relay.extensions).toEqual(cases.map(() => session.topic));
    const stored = await h.store.session(session.topic);
    expect(Date.parse(stored!.data.expires_at)).toBeGreaterThan(Date.parse(session.expires_at));
    expect(JSON.stringify((await h.store.query('SELECT row_to_json(p) FROM connect_pairings p')).rows)).not.toContain('symKey');
  });

  it('forwards a wallet refusal unchanged and never answers an unrelated request id', async () => {
    h = await harness();
    const session = await h.approve();
    const id = await h.relay.client.request(session.topic, 'personal_sign', ['0x12', h.account.address]);
    await h.settle();
    const error = { code: 4001, message: 'User declined this signature.' };
    expect((await h.respond(id, { error })).statusCode).toBe(204);
    expect(h.relay.responses[0]?.response).toEqual({ jsonrpc: '2.0', id: Number(id.split(':').at(-1)), error });
    await expect(h.adapter.respond(session.topic, `${session.topic}:999`, { result: 'unexpected' })).rejects.toMatchObject({ statusCode: 409 });
    expect(h.relay.responses).toHaveLength(1);
  });

  it.each(['publish', 'acknowledgement'])('keeps a delivered response successful when extension %s fails', async stage => {
    h = await harness();
    const session = await h.approve();
    const extend = vi.spyOn(h.relay.client, 'extend');
    if (stage === 'publish') extend.mockRejectedValueOnce(new Error('Extension failed.'));
    else extend.mockResolvedValueOnce({ acknowledged: async () => { throw new Error('Extension failed.'); } });
    const id = await h.relay.client.request(session.topic, 'eth_chainId');
    await h.settle();
    expect((await h.respond(id, { result: '0x7d' })).statusCode).toBe(204);
    expect(h.relay.responses).toHaveLength(1);
    expect((await h.store.query('SELECT delivered_at FROM connect_requests WHERE id=$1', [id])).rows[0].delivered_at).not.toBeNull();
    expect((await h.respond(id, { result: '0x7d' })).statusCode).toBe(409);
    const next = await h.relay.client.request(session.topic, 'eth_chainId');
    await h.settle();
    expect((await h.respond(next, { result: '0x7d' })).statusCode).toBe(204);
    expect(extend).toHaveBeenCalledTimes(2);
    expect(h.relay.extensions).toEqual([session.topic]);
    expect(h.adapter.available).toBe(true);
  });

  it('refuses unsupported methods, namespaces, and chain switches with 4200 before emitting requests', async () => {
    h = await harness();
    const session = await h.approve();
    const cases = [
      ['eth_sign', [], 'eip155:125'], ['eth_signTransaction', [], 'eip155:125'],
      ['wallet_sendCalls', [], 'eip155:125'], ['wallet_addEthereumChain', [{ chainId: '0x1' }], 'eip155:125'],
      ['personal_sign', [], 'eip155:1'], ['eth_chainId', [], 'cosmos:125'],
      ['wallet_switchEthereumChain', [{ chainId: '0x1' }], 'eip155:125'],
      ['wallet_switchEthereumChain', [], 'eip155:125'],
    ] as const;
    for (const [method, params, chain] of cases) {
      const id = await h.relay.client.request(session.topic, method, params, chain);
      await h.settle();
      expect(h.relay.responses.at(-1)?.response).toMatchObject({ id: Number(id.split(':').at(-1)), error: { code: 4200 } });
    }
    expect((await h.store.query('SELECT * FROM connect_requests')).rowCount).toBe(0);
    expect(await h.store.replay(h.account.address, undefined, true)).toEqual([]);
  });

  it('refuses unsupported required proposals and maps a user rejection to 4001', async () => {
    h = await harness();
    for (const requiredNamespaces of [
      { eip155: { chains: ['eip155:1'], methods: ['personal_sign'], events: [] } },
      { eip155: { chains: ['eip155:125'], methods: ['eth_sign'], events: [] } },
    ]) {
      const offer = h.relay.offer({ requiredNamespaces });
      await h.pair(offer);
      expect(h.relay.rejections.at(-1)).toMatchObject({ id: offer.proposal.id, reason: { code: 4200 } });
    }
    expect((await h.store.query('SELECT * FROM connect_proposals')).rowCount).toBe(0);
    const id = await h.pair();
    const response = await h.app.inject({ method: 'POST', url: `/v1/connect/proposals/${id}/reject`, headers: h.headers, payload: { reason: 'Declined' } });
    expect(response.statusCode).toBe(204);
    expect(h.relay.rejections.at(-1)).toEqual({ id: Number(id), reason: { code: 4001, message: 'Declined' } });
  });

  it('filters optional unsupported capabilities and enforces the required approval scope', async () => {
    h = await harness();
    const offer = h.relay.offer({ requiredNamespaces: { 'eip155:125': { methods: ['personal_sign'], events: [] } },
      optionalNamespaces: { eip155: { chains: ['eip155:125', 'eip155:1'], methods: [...METHODS, 'eth_sign'], events: ['accountsChanged', 'chainChanged'] },
        cosmos: { chains: ['cosmos:cosmoshub-4'], methods: ['cosmos_signDirect'], events: [] } } });
    const id = await h.pair(offer);
    const proposal = await h.store.getProposal(id, h.account.address);
    expect(proposal?.chains).toEqual(['eip155:125']);
    expect(proposal?.methods).toEqual(['personal_sign', ...METHODS.filter(method => method !== 'personal_sign')]);
    await expect(h.adapter.approve(id, { ...h.approval, methods: ['eth_chainId'] })).rejects.toMatchObject({ code: 4200 });
    await expect(h.adapter.approve(id, { ...h.approval, accounts: [`eip155:1:${h.account.address}`] })).rejects.toMatchObject({ code: 4200 });
    expect(h.relay.approvals).toHaveLength(0);
    const response = await h.app.inject({ method: 'POST', url: `/v1/connect/proposals/${id}/approve`, headers: h.headers, payload: h.approval });
    expect(response.statusCode).toBe(200);
  });

  it('keeps equal request numbers on different sessions separate', async () => {
    h = await harness();
    const first = await h.approve();
    const second = await h.approve();
    const firstId = await h.relay.client.request(first.topic, 'eth_chainId', [], 'eip155:125', 777);
    const secondId = await h.relay.client.request(second.topic, 'eth_chainId', [], 'eip155:125', 777);
    await h.settle();
    expect(firstId).not.toBe(secondId);
    await expect(h.adapter.respond(second.topic, firstId, { result: '0x7d' })).rejects.toMatchObject({ statusCode: 409 });
    expect((await h.respond(firstId, { result: '0x7d' })).statusCode).toBe(204);
    expect((await h.respond(secondId, { error: { code: 4001, message: 'Declined' } })).statusCode).toBe(204);
    expect(h.relay.responses.map(response => response.topic)).toEqual([first.topic, second.topic]);
  });

  it('disconnects on revoke and refuses pending requests before deleting the relay session', async () => {
    h = await harness();
    const session = await h.approve();
    const id = await h.relay.client.request(session.topic, 'eth_accounts');
    await h.settle();
    const response = await h.app.inject({ method: 'DELETE', url: `/v1/connect/sessions/${session.topic}`, headers: h.headers });
    expect(response.statusCode).toBe(204);
    await h.settle();
    expect(h.relay.responses[0]?.response).toMatchObject({ id: Number(id.split(':').at(-1)), error: { code: 4001 } });
    expect(h.relay.disconnections).toEqual([{ topic: session.topic, reason: { code: 6000, message: 'Disconnected by wallet.' } }]);
    expect(await h.adapter.sessions()).toEqual([]);
    expect(await h.store.sessions(h.account.address)).toEqual([]);
  });

  it('handles relay expiration and deletion after native pending state has already disappeared', async () => {
    h = await harness();
    const session = await h.approve();
    const firstId = await h.relay.client.request(session.topic, 'eth_chainId');
    await h.settle();
    await h.relay.client.expireRequest(Number(firstId.split(':').at(-1)));
    await h.settle();
    expect((await h.store.query('SELECT status FROM connect_requests WHERE id=$1', [firstId])).rows[0].status).toBe('expired');
    await h.relay.client.request(session.topic, 'eth_accounts');
    await h.settle();
    await h.relay.client.forget(session.topic);
    h.relay.client.emit('session_expire', { topic: session.topic });
    await h.settle();
    expect(await h.store.sessions(h.account.address)).toEqual([]);
    expect(h.adapter.available).toBe(true);
    expect(h.relay.responses).toEqual([]);
  });

  it('caps request expiry at five minutes and persists remote extension without expanding approval', async () => {
    h = await harness();
    const session = await h.approve();
    const before = Date.now();
    const id = await h.relay.client.request(session.topic, 'eth_chainId', [], 'eip155:125', 888, unverified, Math.floor(before / 1000) + 3600);
    await h.settle();
    const request = (await h.store.query('SELECT data FROM connect_requests WHERE id=$1', [id])).rows[0].data;
    expect(Date.parse(request.expires_at)).toBeGreaterThanOrEqual(before + 299_000);
    expect(Date.parse(request.expires_at)).toBeLessThanOrEqual(Date.now() + 300_000);
    const native = h.relay.client.session.get(session.topic);
    native.expiry += 1000;
    await h.relay.client.replace(native);
    h.relay.client.emit('session_extend', { id: 1, topic: session.topic });
    await h.settle();
    expect((await h.store.session(session.topic))?.data.expires_at).toBe(new Date(native.expiry * 1000).toISOString());
    native.namespaces.eip155!.methods.push('eth_sign');
    await h.relay.client.replace(native);
    h.relay.client.emit('session_update', { id: 2, topic: session.topic, params: { namespaces: native.namespaces } });
    await h.settle();
    expect(await h.store.sessions(h.account.address)).toEqual([]);
    expect(h.relay.disconnections.at(-1)?.reason.code).toBe(4200);
  });
});

describe('WalletConnect SDK request validation', () => {
  it('sends 4200 through the real SDK rejection path without admitting unapproved requests', async () => {
    h = await harness();
    const session = await h.approve();
    const native = h.relay.client.session.get(session.topic);
    const actual = await vi.importActual<typeof import('@walletconnect/sign-client')>('@walletconnect/sign-client');
    let relay: Awaited<ReturnType<typeof localSignRelay>>;
    let malformedResponse: unknown;
    initialize.mockImplementation(async (options: SignClientOptions) => {
      relay = await localSignRelay(actual.SignClient, options, [native]);
      await relay.request(session.topic, '', [], 'eip155:125', 990);
      malformedResponse = relay.published.pop()?.payload;
      return relay.client;
    });
    await h.restart();
    const requests = vi.fn();
    relay!.client.on('session_request', requests);
    const cases = [
      ['eth_sign', [], 'eip155:125'], ['eth_signTransaction', [], 'eip155:125'],
      ['wallet_sendCalls', [], 'eip155:125'], ['wallet_addEthereumChain', [{ chainId: '0x1' }], 'eip155:125'],
      ['personal_sign', [], 'eip155:1'], ['eth_chainId', [], 'cosmos:125'],
    ] as const;
    let sequence = 1000;
    for (const [method, params, chain] of cases) {
      const id = ++sequence;
      await relay!.request(session.topic, method, params, chain, id);
      await h.settle();
      expect(relay!.published.at(-1)).toEqual({ topic: session.topic, payload: {
        id, jsonrpc: '2.0', error: { code: 4200, message: 'Unsupported method or chain.' },
      } });
    }
    expect(relay!.published).toHaveLength(cases.length);
    expect(requests).not.toHaveBeenCalled();
    expect(relay!.client.getPendingSessionRequests()).toEqual([]);
    expect((await h.store.query('SELECT * FROM connect_requests')).rowCount).toBe(0);

    // A permitted request still reaches the wallet and receives only its answer.
    const id = await relay!.request(session.topic, 'eth_chainId', [], 'eip155:125', ++sequence);
    await h.settle();
    expect(requests).toHaveBeenCalledOnce();
    expect(relay!.published).toHaveLength(cases.length);
    vi.spyOn(relay!.client, 'extend').mockRejectedValue(new Error('Extension failed.'));
    expect((await h.respond(id, { result: '0x7d' })).statusCode).toBe(204);
    expect(relay!.published.at(-1)).toEqual({ topic: session.topic, payload: { id: sequence, jsonrpc: '2.0', result: '0x7d' } });

    // Structural errors are still SDK errors, not method-policy refusals.
    await relay!.request(session.topic, '', [], 'eip155:125', ++sequence);
    await h.settle();
    expect(malformedResponse).toHaveProperty('error');
    expect(relay!.published.at(-1)?.payload).toEqual({ ...malformedResponse as object, id: sequence });
    expect(requests).toHaveBeenCalledOnce();
    expect(h.adapter.available).toBe(true);
  });
});

describe('WalletConnect restart synchronization', () => {
  it('restores persisted relay state, approved scope, origin and pending requests after restarting the service', async () => {
    h = await harness();
    const session = await h.approve();
    const id = await h.relay.client.request(session.topic, 'personal_sign', ['0x1234', h.account.address]);
    await h.settle();
    const oldClient = h.relay.client;
    await h.restart();
    expect(oldClient.transportClosed).toBe(true);
    expect(oldClient.listenerCount()).toBe(0);
    expect(h.relay.client).not.toBe(oldClient);
    expect(h.relay.disconnections).toEqual([]);
    expect(await h.adapter.sessions()).toEqual([session]);
    expect((await h.app.inject({ url: '/v1/connect/sessions', headers: h.headers })).json()).toEqual({ sessions: [session] });
    expect((await h.store.replay(h.account.address, undefined, true)).filter(event => event.item_id === id)).toHaveLength(1);
    expect((await h.respond(id, { result: '0xapproved-after-restart' })).statusCode).toBe(204);
    expect(h.relay.responses.at(-1)?.response).toMatchObject({ result: '0xapproved-after-restart' });
  });

  it.each([
    { result: '0x7d' },
    { error: { code: 4001, message: 'User declined this request.' } },
  ])('replays only the durable wallet answer %j when a restart interrupts delivery', async response => {
    h = await harness();
    const session = await h.approve();
    const id = await h.relay.client.request(session.topic, 'eth_chainId');
    await h.settle();
    expect(await h.store.claimRequest(id, h.account.address, response)).toBeDefined();
    expect((await h.store.query('SELECT delivered_at FROM connect_requests WHERE id=$1', [id])).rows[0].delivered_at).toBeNull();
    expect(h.relay.responses).toEqual([]);
    await h.restart();
    expect(h.relay.responses).toEqual([{ topic: session.topic, response: { id: Number(id.split(':').at(-1)), jsonrpc: '2.0', ...response } }]);
    const delivered = (await h.store.query('SELECT delivered_at,response FROM connect_requests WHERE id=$1', [id])).rows[0];
    expect(delivered.delivered_at).not.toBeNull();
    expect(delivered.response).toEqual(response);
    expect(h.relay.client.getPendingSessionRequests()).toEqual([]);
    expect(await h.store.replay(h.account.address, undefined, true)).toEqual([]);
    expect((await h.respond(id, response)).statusCode).toBe(409);
    await h.restart();
    expect(h.relay.responses).toHaveLength(1);
    expect((await h.store.query('SELECT delivered_at FROM connect_requests WHERE id=$1', [id])).rows[0].delivered_at).toEqual(delivered.delivered_at);
  });

  it('keeps a recovered wallet answer retryable when relay delivery fails', async () => {
    h = await harness();
    const session = await h.approve();
    const id = await h.relay.client.request(session.topic, 'eth_chainId');
    await h.settle();
    const response = { result: '0x7d' };
    expect(await h.store.claimRequest(id, h.account.address, response)).toBeDefined();
    const relay = h.relay;
    let deliveryAvailable = false;
    const attempts = vi.fn();
    initialize.mockImplementation(async (options: SignClientOptions) => {
      const client = await relay.initialize(options);
      const respond = client.respond;
      vi.spyOn(client, 'respond').mockImplementation(async input => {
        attempts(input);
        if (!deliveryAvailable) throw new Error('Relay delivery unavailable.');
        await respond(input);
      });
      return client;
    });
    await h.restart();
    expect(attempts).toHaveBeenCalled();
    expect(h.adapter.available).toBe(true);
    expect(h.relay.responses).toEqual([]);
    expect(h.relay.client.getPendingSessionRequests()).toHaveLength(1);
    expect((await h.store.query('SELECT delivered_at FROM connect_requests WHERE id=$1', [id])).rows[0].delivered_at).toBeNull();
    expect(await h.store.replay(h.account.address, undefined, true)).toEqual([]);
    expect((await h.respond(id, { result: 'changed answer' })).statusCode).toBe(409);
    deliveryAvailable = true;
    expect((await h.respond(id, response)).statusCode).toBe(204);
    expect(h.relay.responses).toEqual([{ topic: session.topic, response: { id: Number(id.split(':').at(-1)), jsonrpc: '2.0', ...response } }]);
    expect((await h.store.query('SELECT delivered_at FROM connect_requests WHERE id=$1', [id])).rows[0].delivered_at).not.toBeNull();
    expect(h.relay.client.getPendingSessionRequests()).toEqual([]);
  });

  it('revokes missing relay sessions and disconnects revoked, orphaned and changed relay sessions', async () => {
    h = await harness();
    const missing = await h.approve();
    const revoked = await h.approve();
    const changed = await h.approve();
    const pending = await h.relay.client.request(missing.topic, 'eth_accounts');
    await h.settle();
    await h.store.revoke(revoked.topic, h.account.address, 'Revoked while offline.');
    const native = h.relay.client.session.get(changed.topic);
    const orphan = { ...structuredClone(native), topic: randomBytes(32).toString('hex') };
    native.namespaces.eip155!.accounts = [`eip155:125:0x${'1'.repeat(40)}`];
    await h.relay.client.forget(missing.topic);
    await h.relay.client.replace(native);
    await h.relay.client.replace(orphan);
    await h.restart();
    expect(await h.store.sessions(h.account.address)).toEqual([]);
    expect(await h.adapter.sessions()).toEqual([]);
    expect(h.relay.disconnections.map(item => item.topic).sort()).toEqual([revoked.topic, changed.topic, orphan.topic].sort());
    expect((await h.store.query('SELECT status FROM connect_requests WHERE id=$1', [pending])).rows[0].status).toBe('expired');
  });
});

describe('Relay origin verification', () => {
  it.each([
    ['valid', attested, 'attested'],
    ['unknown', unverified, 'unverified'],
    ['missing', undefined, 'unverified'],
    ['invalid', { verified: { ...attested.verified, validation: 'INVALID' } }, 'unverified'],
    ['mismatched', { verified: { ...attested.verified, origin: 'https://other.example' } }, 'unverified'],
    ['scam', { verified: { ...attested.verified, isScam: true } }, 'unverified'],
  ] as const)('maps %s relay verification without granting browser verification', (_name, context, status) => {
    expect(verificationOrigin(peer.url, context as VerificationContext | undefined)).toEqual({ origin: 'https://dapp.example', origin_status: status });
  });

  it('does not attest an opaque, malformed or credential-bearing origin', () => {
    for (const value of ['javascript:alert(1)', 'not a URL', 'https://user:password@dapp.example']) {
      expect(verificationOrigin(value, attested)).toEqual({ origin: '', origin_status: 'unverified' });
    }
  });

  it('uses a request attestation when the proposal had no verification', async () => {
    h = await harness();
    const session = await h.approve(h.relay.offer());
    expect(session.origin_status).toBe('unverified');
    const id = await h.relay.client.request(session.topic, 'eth_chainId', [], 'eip155:125', 999, attested);
    await h.settle();
    expect((await h.store.replay(h.account.address, undefined, true)).find(event => event.item_id === id)?.data.origin_status).toBe('attested');
    expect((await h.store.session(session.topic))?.data.origin_status).toBe('attested');
    await h.restart();
    expect((await h.adapter.sessions())[0]?.origin_status).toBe('attested');
  });

  it('preserves the browser controller origin through approval and restart', async () => {
    h = await harness();
    const offer = h.relay.offer({}, attested);
    const paired = await h.app.inject({ method: 'POST', url: '/internal/v1/pairings',
      headers: { authorization: `Bearer ${h.config.internalToken}` },
      payload: { uri: offer.uri, origin: 'https://browser.example', owner: h.account.address, browser_session: 'browser-session' } });
    expect(paired.statusCode).toBe(200);
    await h.settle();
    const approved = await h.app.inject({ method: 'POST', url: `/v1/connect/proposals/${offer.proposal.id}/approve`, headers: h.headers, payload: h.approval });
    expect(approved.statusCode).toBe(200);
    expect(approved.json().session).toMatchObject({ origin: 'https://browser.example', origin_status: 'verified' });
    await h.restart();
    expect((await h.adapter.sessions())[0]).toMatchObject({ origin: 'https://browser.example', origin_status: 'verified' });
  });
});
