import { afterEach, describe, expect, it } from 'vitest';
import { createServer } from 'node:http';
import { generateKeyPair, exportJWK, SignJWT } from 'jose';
import { createBrowserController } from '../src/server.js';
import { readConfig } from '../src/config.js';
import { SessionCaps, IDLE_MS } from '../src/caps.js';
import { Sessions } from '../src/sessions.js';
import { Tickets } from '../src/tickets.js';
import type { SessionMachineProvider, SessionMachineInput, SessionMachine } from '../src/providers/index.js';

const owner = `0x${'ab'.repeat(20)}`;
const other = `0x${'cd'.repeat(20)}`;
const body = { url: 'https://fixture.test/', viewport: { width: 800, height: 600, dpr: 1 }, touch: false };
const cleanups: (() => Promise<unknown>)[] = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0).reverse()) await cleanup(); });
function providerDouble() {
  const inputs: SessionMachineInput[] = [];
  const destroyed: string[] = [];
  const provider: SessionMachineProvider = { available: true,
    async create(input) { inputs.push(input); return { id: input.session_id, session_id: input.session_id, region: 'local', api_url: 'http://127.0.0.1:1', stream_url: 'ws://127.0.0.1:1/stream' }; },
    async start() {}, async stop() {}, async destroy(machine) { destroyed.push(machine.id); },
  };
  return { provider, inputs, destroyed };
}
async function setup(maxSessions = 20) {
  const keys = await generateKeyPair('ES256');
  const jwk = { ...await exportJWK(keys.publicKey), kid: 'test', alg: 'ES256' };
  const broker = createServer((request, response) => {
    expect(request.url).toBe('/.well-known/jwks.json');
    response.setHeader('content-type', 'application/json');
    response.end(JSON.stringify({ keys: [jwk] }));
  });
  await new Promise<void>(resolve => broker.listen(0, '127.0.0.1', resolve));
  cleanups.push(() => new Promise<void>(resolve => broker.close(() => resolve())));
  const address = broker.address() as { port: number };
  const config = { ...readConfig({}), connectUrl: `http://127.0.0.1:${address.port}`, internalToken: 'test-service', maxSessions };
  const double = providerDouble();
  const controller = createBrowserController({ config, provider: double.provider, lookup: async () => [{ address: '93.184.216.34', family: 4 }] });
  cleanups.push(() => controller.app.close());
  async function token(subject = owner, issuer = 'https://link.paxportwallet.com', audience = 'paxeer-wallet', expiry = '1h') {
    return new SignJWT({}).setProtectedHeader({ alg: 'ES256', kid: 'test' }).setSubject(subject).setIssuer(issuer).setAudience(audience).setIssuedAt().setExpirationTime(expiry).sign(keys.privateKey);
  }
  return { ...controller, ...double, token };
}

describe('C12 sessions', () => {
  it('authenticates, isolates ownership, destroys on delete and passes only page settings to machines', async () => {
    const service = await setup();
    const headers = { authorization: `Bearer ${await service.token()}`, origin: 'https://evoswap.app' };
    const created = await service.app.inject({ method: 'POST', url: '/v1/browser/sessions', headers, payload: body });
    expect(created.statusCode).toBe(200);
    expect(created.headers['access-control-allow-origin']).toBe('https://evoswap.app');
    expect(created.headers['access-control-allow-credentials']).toBeUndefined();
    const answer = created.json();
    expect(answer.stream_url).toBe(`wss://browse.paxportwallet.com/v1/browser/sessions/${answer.session_id}/stream?ticket=${answer.ticket}`);
    expect(service.inputs).toEqual([{ ...body, session_id: answer.session_id, region: 'iad' }]);
    const list = await service.app.inject({ url: '/v1/browser/sessions', headers });
    expect(list.json().sessions[0]).toMatchObject({ session_id: answer.session_id, origin: 'https://fixture.test' });
    const foreign = { authorization: `Bearer ${await service.token(other)}` };
    expect((await service.app.inject({ url: '/v1/browser/sessions', headers: foreign })).json()).toEqual({ sessions: [] });
    expect((await service.app.inject({ method: 'DELETE', url: `/v1/browser/sessions/${answer.session_id}`, headers: foreign })).statusCode).toBe(404);
    expect((await service.app.inject({ method: 'DELETE', url: `/v1/browser/sessions/${answer.session_id}`, headers })).statusCode).toBe(204);
    expect(service.destroyed).toEqual([answer.session_id]);
    expect(service.tickets.consume(answer.ticket, answer.session_id)).toBeUndefined();
  });
  it('rejects wrong issuer, audience, expiry, subject, missing tokens and foreign origins', async () => {
    const service = await setup();
    const tokens = [undefined, 'invalid', await service.token(owner, 'https://other.test'),
      await service.token(owner, undefined, 'other'), await service.token(owner, undefined, undefined, '-1h'), await service.token('invalid')];
    for (const token of tokens) {
      const response = await service.app.inject({ method: 'POST', url: '/v1/browser/sessions', payload: body,
        headers: token ? { authorization: `Bearer ${token}` } : {} });
      expect(response.statusCode).toBe(401);
    }
    expect((await service.app.inject({ url: '/v1/browser/sessions', headers: { origin: 'https://foreign.test' } })).statusCode).toBe(403);
    expect(service.inputs).toHaveLength(0);
  });
  it('returns contract refusals, caps and strict body validation', async () => {
    const service = await setup(1);
    const headers = { authorization: `Bearer ${await service.token()}` };
    for (const [url, reason] of [['http://fixture.test', 'not_https'], ['https://127.0.0.1', 'private_address']]) {
      const response = await service.app.inject({ method: 'POST', url: '/v1/browser/sessions', headers, payload: { ...body, url } });
      expect(response.statusCode).toBe(422);
      expect(response.json()).toEqual({ error: 'address_refused', reason });
    }
    expect((await service.app.inject({ method: 'POST', url: '/v1/browser/sessions', headers, payload: { ...body, token: 'forbidden' } })).statusCode).toBe(400);
    const attempts = await Promise.all([1, 2].map(() => service.app.inject({ method: 'POST', url: '/v1/browser/sessions', headers, payload: body })));
    expect(attempts.map(result => result.statusCode).sort()).toEqual([200, 429]);
    expect(attempts.find(result => result.statusCode === 429)!.json()).toEqual({ error: 'session_limit' });
  });
  it('destroys failed starts and expired sessions even when stopping fails', async () => {
    const double = providerDouble();
    let now = 0;
    const sessions = new Sessions(double.provider, new SessionCaps(1, () => now), new Tickets(() => now));
    double.provider.start = async () => { throw new Error('start failed'); };
    double.provider.stop = async () => { throw new Error('stop failed'); };
    await expect(sessions.create(owner, body)).rejects.toThrow('start failed');
    expect(double.destroyed).toHaveLength(1);
    double.provider.start = async () => {};
    const session = await sessions.create(owner, body);
    now = IDLE_MS;
    await sessions.sweep();
    expect(double.destroyed).toContain(session.id);
    expect(sessions.list(owner)).toEqual([]);
  });
  it('keeps capacity reserved when destruction fails and retries cleanup', async () => {
    const double = providerDouble();
    const sessions = new Sessions(double.provider, new SessionCaps(1), new Tickets());
    const session = await sessions.create(owner, body);
    double.provider.destroy = async () => { throw new Error('delete failed'); };
    await expect(sessions.end(session.id, 'user_closed')).rejects.toThrow('delete failed');
    expect(() => sessions.create(other, body)).toThrow('limit');
    double.provider.destroy = async () => {};
    await sessions.end(session.id, 'user_closed');
    expect(sessions.entries.size).toBe(0);
  });
});
