import { afterEach, describe, expect, it } from 'vitest';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { randomBytes } from 'node:crypto';
import WebSocket, { WebSocketServer } from 'ws';
import { Sessions } from '../src/sessions.js';
import { SessionCaps } from '../src/caps.js';
import { Tickets } from '../src/tickets.js';
import { PairingForwarder } from '../src/pairing-forward.js';
import { proxyStream } from '../src/stream-proxy.js';

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => { for (const close of cleanup.splice(0).reverse()) await close(); });
async function setup(initialPairings: { uri: string; origin: string }[] = []) {
  const received: any[] = [];
  const broker = createServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(Buffer.from(chunk));
    received.push({ path: request.url, authorization: request.headers.authorization, body: JSON.parse(Buffer.concat(chunks).toString()) });
    response.setHeader('content-type', 'application/json');
    response.end('{"pairing_id":"accepted"}');
  });
  await new Promise<void>(resolve => broker.listen(0, '127.0.0.1', resolve));
  cleanup.push(() => new Promise<void>(resolve => broker.close(() => resolve())));
  const agentHttp = createServer((request, response) => {
    expect(request.url).toBe('/pairings');
    expect(request.headers.authorization).toMatch(/^Bearer [a-f0-9]{64}$/);
    response.setHeader('content-type', 'application/json');
    response.end(JSON.stringify({ pairings: initialPairings.splice(0) }));
  });
  await new Promise<void>(resolve => agentHttp.listen(0, '127.0.0.1', resolve));
  cleanup.push(() => new Promise<void>(resolve => agentHttp.close(() => resolve())));
  const agent = new WebSocketServer({ server: agentHttp });
  cleanup.push(() => new Promise<void>(resolve => { for (const client of agent.clients) client.terminate(); agent.close(() => resolve()); }));
  const destroyed: string[] = [];
  const sessions = new Sessions({ available: true, async create(input) {
    return { id: 'machine', session_id: input.session_id, region: 'local', api_url: `http://127.0.0.1:${(agent.address() as { port: number }).port}`, stream_url: `ws://127.0.0.1:${(agent.address() as { port: number }).port}` };
  }, async start() {}, async stop() {}, async destroy(machine) { destroyed.push(machine.id); } }, new SessionCaps(), new Tickets());
  const session = await sessions.create(`0x${'ab'.repeat(20)}`, { url: 'https://fixture.test/', viewport: { width: 800, height: 600, dpr: 1 }, touch: false });
  const forward = new PairingForwarder(`http://127.0.0.1:${(broker.address() as { port: number }).port}`, 'test-internal');
  const publicServer = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  await once(publicServer, 'listening');
  publicServer.on('connection', client => proxyStream(client, session, sessions, forward));
  cleanup.push(async () => {
    await sessions.close();
    for (const client of publicServer.clients) client.terminate();
    await new Promise<void>(resolve => publicServer.close(() => resolve()));
  });
  const connected = once(agent, 'connection');
  const client = new WebSocket(`ws://127.0.0.1:${(publicServer.address() as { port: number }).port}`);
  await once(client, 'open');
  const upstream = (await connected)[0] as WebSocket;
  return { client, upstream, received, destroyed, session, sessions };
}
function frame(sequence: number) { const result = Buffer.from([1, 0, 0, 0, 0, 0xff, 0xd8, 0xff]); result.writeUInt32BE(sequence, 1); return result; }

describe('private stream proxy', () => {
  it('forwards pairings detected before the stream connected', async () => {
    const pairing = { uri: `wc:${randomBytes(32).toString('hex')}@2?relay-protocol=irn&symKey=${randomBytes(32).toString('hex')}`, origin: 'https://fixture.test' };
    const { received, session } = await setup([pairing]);
    await expect.poll(() => received.length).toBe(1);
    expect(received[0].body).toEqual({ ...pairing, owner: session.owner, browser_session: session.id });
  });
  it('relays a new tab through its empty document and subsequent HTTPS navigation', async () => {
    const { client, upstream, session, destroyed } = await setup();
    const blank = { type: 'state', url: 'about:blank', origin: '', title: '', secure: false, loading: false,
      can_back: false, can_forward: false, tabs: [{ id: '2', origin: '', title: '' }], active_tab: '2' };
    const loaded = { ...blank, url: 'https://fixture.test/next', origin: 'https://fixture.test', title: 'Next', secure: true,
      tabs: [{ id: '2', origin: 'https://fixture.test', title: 'Next' }] };
    for (const state of [blank, loaded]) {
      const received = once(client, 'message');
      upstream.send(JSON.stringify(state));
      expect(JSON.parse((await received)[0].toString())).toEqual(state);
      expect(session.url).toBe(state.url);
      expect(session.origin).toBe(state.origin);
      expect(session.ready).toBe(true);
      expect(destroyed).toEqual([]);
    }
  });
  it.each([
    { url: 'about:blank', origin: 'https://fixture.test', secure: false },
    { url: 'about:blank', origin: '', secure: true },
    { url: 'about:blank', origin: '' },
    { url: 'about:blank#fragment', origin: '', secure: false },
    { url: 'about:srcdoc', origin: '', secure: false },
    { url: 'http://fixture.test/', origin: 'http://fixture.test', secure: false },
    { url: 'https://fixture.test/', origin: 'https://forged.test', secure: true },
  ])('refuses an invalid document state $url with origin $origin and secure $secure', async state => {
    const { client, upstream, destroyed } = await setup();
    const received = once(client, 'message');
    upstream.send(JSON.stringify({ type: 'state', ...state }));
    expect(JSON.parse((await received)[0].toString())).toEqual({ type: 'closed', reason: 'invalid_state' });
    await expect.poll(() => destroyed).toEqual(['machine']);
  });
  it('relays binary frames unchanged, input and acknowledgements with a two-frame window', async () => {
    const { client, upstream } = await setup();
    for (const sequence of [1, 2]) {
      const message = once(client, 'message');
      upstream.send(frame(sequence));
      const [data, binary] = await message;
      expect(binary).toBe(true);
      expect(data).toEqual(frame(sequence));
    }
    const ack = once(upstream, 'message');
    client.send(JSON.stringify({ type: 'ack', sequence: 1 }));
    expect(JSON.parse((await ack)[0].toString())).toEqual({ type: 'ack', sequence: 1 });
    const third = once(client, 'message');
    upstream.send(frame(3));
    expect((await third)[0]).toEqual(frame(3));
    const input = once(upstream, 'message');
    client.send(JSON.stringify({ type: 'pointer', action: 'down', x: 10, y: 20 }));
    expect(JSON.parse((await input)[0].toString())).toEqual({ type: 'pointer', action: 'down', x: 10, y: 20 });
  });
  it('forwards only agent pairings using the service header and verified origin, once', async () => {
    const { client, upstream, received, session } = await setup();
    const uri = `wc:${randomBytes(32).toString('hex')}@2?relay-protocol=irn&symKey=${randomBytes(32).toString('hex')}`;
    const notification = once(client, 'message');
    upstream.send(JSON.stringify({ type: 'pairing', uri, origin: 'https://fixture.test' }));
    expect(JSON.parse((await notification)[0].toString())).toEqual({ type: 'pairing', origin: 'https://fixture.test' });
    expect(received).toEqual([{ path: '/internal/v1/pairings', authorization: 'Bearer test-internal', body: {
      uri, origin: 'https://fixture.test', owner: session.owner, browser_session: session.id,
    } }]);
    upstream.send(JSON.stringify({ type: 'pairing', uri, origin: 'https://fixture.test' }));
    const closed = once(client, 'close');
    client.send(JSON.stringify({ type: 'pairing', uri, origin: 'https://forged.test' }));
    await closed;
    expect(received).toHaveLength(1);
  });
  it('ends the session and destroys the machine on stream failure', async () => {
    const { client, upstream, destroyed } = await setup();
    const closed = once(client, 'close');
    upstream.terminate();
    await closed;
    await expect.poll(() => destroyed).toEqual(['machine']);
  });
  it('refuses excess unacknowledged frames', async () => {
    const { client, upstream, destroyed } = await setup();
    const closed = once(client, 'close');
    upstream.send(frame(1)); upstream.send(frame(2)); upstream.send(frame(3));
    await closed;
    await expect.poll(() => destroyed).toEqual(['machine']);
  });
});
