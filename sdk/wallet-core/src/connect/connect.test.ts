import { createServer, type ServerResponse } from 'node:http';
import { randomBytes } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { verifyMessage } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { createSiweMessage, parseSiweMessage } from 'viem/siwe';
import { approvalFacts } from '../approval/index.js';
import {
  CONNECT_METHODS, ConnectError, createConnectClient, followConnectEvents, toApprovalRequest,
  type ConnectClient, type ConnectEvent, type ConnectProposal, type ConnectResponse,
  type ConnectSession, type DappRequest,
} from './index.js';

const alice = privateKeyToAccount(generatePrivateKey());
const bob = privateKeyToAccount(generatePrivateKey());
const peer = { name: 'Local dApp', url: 'https://dapp.example', icons: [] };
const cleanups: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of cleanups.splice(0).reverse()) await close();
});

function requestData(address = alice.address, overrides: Partial<DappRequest> = {}): DappRequest {
  return {
    id: 'request-1', topic: 'topic-1', method: 'personal_sign', params: ['0x6869', address],
    origin: peer.url, origin_status: 'unverified', risk: [], chain_id: 125,
    expires_at: new Date(Date.now() + 300_000).toISOString(), ...overrides,
  };
}

async function broker() {
  const challenges = new Map<string, string>();
  const tokens = new Map<string, string>();
  const proposals = new Map<string, { owner: string; data: ConnectProposal }>();
  const requests = new Map<string, { owner: string; data: DappRequest }>();
  const sessions = new Map<string, { owner: string; data: ConnectSession }>();
  const responses: { id: string; owner: string; body: ConnectResponse }[] = [];
  const rejections: { id: string; owner: string; reason?: string }[] = [];
  const streamHeaders: { owner: string; cursor?: string }[] = [];
  const calls: { method: string; path: string; body: unknown; owner?: string }[] = [];
  const streams = new Map<ServerResponse, string>();
  const history: { owner: string; id: string; event: string; data: { id: string } }[] = [];
  let sequence = 9007199254740992n;
  let count = 0;
  let transformChallenge = (challenge: { message: string; nonce: string; expires_at: string }) => challenge;
  let transformIdentity = (identity: { token: string; address: string; expires_at: string }) => identity;
  let eventStatus = 200;
  const frame = (entry: typeof history[number]) => `id: ${entry.id}\nevent: ${entry.event}\ndata: ${JSON.stringify(entry.data)}\n\n`;
  const emit = (owner: string, event: string, data: { id: string }) => {
    const entry = { owner, event, data, id: String(++sequence) };
    history.push(entry);
    for (const [stream, account] of streams) if (owner === account) stream.write(frame(entry));
    return entry.id;
  };
  const proposal = (owner: string) => {
    const data: ConnectProposal = {
      id: `proposal-${++count}`, pairing_id: `pairing-${count}`, peer,
      origin: peer.url, origin_status: 'attested', risk: [], chain_id: 125,
      chains: ['eip155:125'], methods: [...CONNECT_METHODS], events: ['accountsChanged', 'chainChanged'],
      expires_at: new Date(Date.now() + 300_000).toISOString(),
    };
    proposals.set(data.id, { owner, data });
    emit(owner, 'proposal', data);
    return data;
  };
  const sendRequest = (owner: string, data = requestData(owner as typeof alice.address)) => {
    requests.set(data.id, { owner, data });
    return emit(owner, 'request', data);
  };
  const server = createServer((incoming, outgoing) => {
    void (async () => {
      const path = incoming.url!;
      const method = incoming.method!;
      const parts: Buffer[] = [];
      for await (const part of incoming) parts.push(Buffer.from(part));
      const body = parts.length ? JSON.parse(Buffer.concat(parts).toString()) : undefined;
      const owner = tokens.get(incoming.headers.authorization?.replace(/^Bearer /, '') ?? '');
      calls.push({ path, method, body, owner });
      const json = (status: number, data?: unknown) => {
        outgoing.writeHead(status, { 'Content-Type': 'application/json' });
        outgoing.end(data === undefined ? undefined : JSON.stringify(data));
      };
      if (path === '/v1/connect/auth/challenge') {
        const nonce = randomBytes(16).toString('hex');
        const issuedAt = new Date();
        const expirationTime = new Date(issuedAt.getTime() + 600_000);
        const message = createSiweMessage({
          address: body.address, domain: 'link.paxportwallet.com', uri: 'https://link.paxportwallet.com',
          version: '1', chainId: 125, nonce, issuedAt, expirationTime,
          statement: 'Sign in to your wallet connections.',
        });
        challenges.set(message, body.address);
        json(200, transformChallenge({ message, nonce, expires_at: expirationTime.toISOString() }));
        return;
      }
      if (path === '/v1/connect/auth/verify') {
        const address = challenges.get(body.message);
        if (!address || !await verifyMessage({ address: address as `0x${string}`, message: body.message, signature: body.signature })) {
          json(401, { error: 'invalid_signature' }); return;
        }
        challenges.delete(body.message);
        const token = randomBytes(24).toString('hex');
        tokens.set(token, address);
        json(200, transformIdentity({ token, address, expires_at: new Date(Date.now() + 43_200_000).toISOString() }));
        return;
      }
      if (!owner) { json(401, { error: 'unauthorized' }); return; }
      if (path === '/v1/connect/events') {
        streamHeaders.push({ owner, cursor: incoming.headers['last-event-id'] as string | undefined });
        if (eventStatus !== 200) { json(eventStatus, { error: 'unavailable' }); return; }
        outgoing.writeHead(200, { 'Content-Type': 'text/event-stream' });
        outgoing.write(': connected\n\n');
        streams.set(outgoing, owner);
        outgoing.once('close', () => streams.delete(outgoing));
        const cursor = BigInt(incoming.headers['last-event-id'] as string ?? '0');
        for (const entry of history) {
          if (entry.owner !== owner) continue;
          const pending = entry.event === 'proposal' ? proposals.has(entry.data.id) :
            entry.event === 'request' ? requests.has(entry.data.id) : false;
          if ((entry.event === 'proposal' || entry.event === 'request') && !pending) continue;
          if (pending || BigInt(entry.id) > cursor) outgoing.write(frame(entry));
        }
        return;
      }
      if (path === '/v1/connect/pairings' && method === 'POST') {
        const item = proposal(owner);
        json(200, { pairing_id: item.pairing_id }); return;
      }
      const match = /^\/v1\/connect\/(proposals|requests)\/([^/]+)\/(approve|reject|respond)$/.exec(path);
      if (match) {
        const id = decodeURIComponent(match[2]!);
        if (match[3] === 'respond') {
          const item = requests.get(id);
          if (!item || item.owner !== owner) { json(409); return; }
          responses.push({ id, owner, body });
          requests.delete(id);
          json(204); return;
        }
        const item = proposals.get(id);
        if (!item || item.owner !== owner) { json(404); return; }
        proposals.delete(id);
        if (match[3] === 'reject') {
          rejections.push({ id, owner, reason: body.reason }); json(204); return;
        }
        if (body.accounts[0] !== `eip155:125:${owner}`) { json(403); return; }
        const session: ConnectSession = {
          topic: `topic-${++count}`, peer, origin: item.data.origin, origin_status: item.data.origin_status,
          ...body, chains: ['eip155:125'], created_at: new Date().toISOString(),
          last_used_at: new Date().toISOString(), expires_at: new Date(Date.now() + 86_400_000).toISOString(),
        };
        sessions.set(session.topic, { owner, data: session });
        emit(owner, 'session_updated', { ...session, id: session.topic });
        json(200, { session }); return;
      }
      if (path === '/v1/connect/sessions' && method === 'GET') {
        json(200, { sessions: [...sessions.values()].filter(item => item.owner === owner).map(item => item.data) }); return;
      }
      if (path.startsWith('/v1/connect/sessions') && method === 'DELETE') {
        const topic = path.slice('/v1/connect/sessions/'.length);
        for (const [id, session] of sessions) {
          if (session.owner === owner && (!topic || topic === id)) {
            sessions.delete(id);
            emit(owner, 'session_deleted', { id, topic: id } as { id: string });
          }
        }
        json(204); return;
      }
      json(404, { error: 'not_found' });
    })().catch(() => {
      outgoing.writeHead(500);
      outgoing.end();
    });
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('The local broker did not start.');
  cleanups.push(async () => {
    for (const stream of streams.keys()) stream.end();
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  });
  return {
    baseUrl: `http://127.0.0.1:${address.port}`, calls, responses, rejections, streamHeaders,
    proposal, sendRequest, emit,
    challenge: (transform: typeof transformChallenge) => { transformChallenge = transform; },
    identity: (transform: typeof transformIdentity) => { transformIdentity = transform; },
    eventStatus: (status: number) => { eventStatus = status; },
    disconnect: () => {
      for (const stream of streams.keys()) stream.end();
      streams.clear();
    },
    streamCount: () => streams.size,
  };
}

async function harness() {
  const service = await broker();
  const signIn = vi.fn(async ({ address, message }: { address: string; message: string }) => {
    const signer = [alice, bob].find(account => account.address === address);
    if (!signer) throw new Error('Unknown signing account.');
    return signer.signMessage({ message });
  });
  let time = Date.now();
  const client = createConnectClient({ baseUrl: service.baseUrl, fetch, signIn, now: () => Math.max(time, Date.now()) });
  cleanups.push(() => client.close());
  await client.setActiveAccount(alice.address);
  await client.signIn();
  return { service, client, signIn, advance: (milliseconds: number) => { time = Math.max(time, Date.now()) + milliseconds; } };
}

function subscribe(client: ConnectClient, address = alice.address) {
  const events: ConnectEvent[] = [];
  const errors: unknown[] = [];
  const stream = client.subscribe(event => { events.push(event); }, { address, reconnectDelayMs: 10, onError: error => errors.push(error) });
  return { events, errors, stream };
}
const until = (assertion: () => void) => vi.waitFor(assertion, { timeout: 3000, interval: 10 });

describe('connection client', () => {
  it('signs the broker SIWE message with each active account and keeps sign-ins isolated', async () => {
    const { client, service, signIn, advance } = await harness();
    const first = client.token();
    const proof = signIn.mock.calls[0]![0];
    expect(parseSiweMessage(proof.message)).toMatchObject({ address: alice.address, chainId: 125, domain: 'link.paxportwallet.com' });
    await client.signIn();
    expect(signIn).toHaveBeenCalledTimes(1);
    await expect(client.signIn(bob.address)).rejects.toMatchObject({ code: 4001 });
    await client.setActiveAccount(bob.address);
    await client.signIn();
    expect(signIn.mock.calls[1]![0].address).toBe(bob.address);
    expect(client.token()).not.toBe(first);
    expect(client.token(alice.address)).toBe(first);
    expect(client.signedInAccounts()).toEqual([alice.address, bob.address]);
    await client.sessions(alice.address);
    await client.sessions(bob.address);
    expect(service.calls.slice(-2).map(call => call.owner)).toEqual([alice.address, bob.address]);
    expect(service.calls.filter(call => call.path.endsWith('/verify'))).toHaveLength(2);
    advance(43_200_001);
    expect(client.signedInAccounts()).toEqual([]);
    expect(() => client.token()).toThrow(ConnectError);
  });

  it('pairs, approves, rejects, responds, lists and revokes through C11 routes', async () => {
    const { client, service, signIn } = await harness();
    const { events, errors } = subscribe(client);
    const pairing = await client.pair({ uri: 'wc:local-pairing@2', source: 'scan' });
    await until(() => expect(events.some(event => event.type === 'proposal')).toBe(true));
    const proposal = events.find(event => event.type === 'proposal')!;
    expect(proposal.type).toBe('proposal');
    expect(proposal.data).toMatchObject({ pairing_id: pairing.pairing_id, origin_status: 'attested' });
    const session = await client.approve(proposal.data.id, { methods: ['personal_sign'], events: ['accountsChanged'] });
    expect(session.accounts).toEqual([`eip155:125:${alice.address}`]);
    expect(await client.sessions()).toEqual([session]);
    const second = service.proposal(alice.address);
    await until(() => expect(events.filter(event => event.type === 'proposal')).toHaveLength(2));
    await client.reject(second.id, 'Connection declined.');
    expect(service.rejections).toEqual([{ id: second.id, owner: alice.address, reason: 'Connection declined.' }]);
    service.sendRequest(alice.address, requestData(alice.address, { topic: session.topic }));
    await until(() => expect(events.some(event => event.type === 'request')).toBe(true));
    expect(service.responses).toEqual([]);
    expect(signIn).toHaveBeenCalledTimes(1);
    await client.respond('request-1', { result: '0x1234' });
    service.sendRequest(alice.address, requestData(alice.address, { id: 'declined', topic: session.topic }));
    await until(() => expect(events.filter(event => event.type === 'request')).toHaveLength(2));
    await client.respond('declined', { error: { code: 4001, message: 'User rejected the request.' } });
    expect(service.responses.map(item => item.body)).toEqual([
      { result: '0x1234' }, { error: { code: 4001, message: 'User rejected the request.' } },
    ]);
    await client.revoke(session.topic);
    expect(await client.sessions()).toEqual([]);
    const third = service.proposal(alice.address);
    await until(() => expect(events.filter(event => event.type === 'proposal')).toHaveLength(3));
    await client.approve(third.id, { methods: ['eth_accounts'], events: [] });
    await client.revokeAll();
    expect(await client.sessions()).toEqual([]);
    await until(() => expect(events.filter(event => event.type === 'session_deleted')).toHaveLength(2));
    expect(errors).toEqual([]);
    expect(service.calls.find(call => call.path.endsWith('/pairings'))?.body).toEqual({ uri: 'wc:local-pairing@2', source: 'scan' });
    expect(service.calls.filter(call => call.method === 'DELETE').every(call => call.body === undefined)).toBe(true);
  });

  it('reconnects with replay, deduplicates pending events and preserves large cursors', async () => {
    const { client, service } = await harness();
    const { events, stream } = subscribe(client);
    const proposal = service.proposal(alice.address);
    await until(() => expect(events).toHaveLength(1));
    const cursor = stream.lastEventId!;
    expect(BigInt(cursor)).toBeGreaterThan(BigInt(Number.MAX_SAFE_INTEGER));
    service.disconnect();
    const requestCursor = service.sendRequest(alice.address);
    await until(() => expect(service.streamHeaders.length).toBeGreaterThanOrEqual(2));
    await until(() => expect(events).toHaveLength(2));
    expect(service.streamHeaders[1]?.cursor).toBe(cursor);
    expect(events.map(event => event.data.id)).toEqual([proposal.id, 'request-1']);
    expect(stream.lastEventId).toBe(requestCursor);
    stream.close();
    await stream.done;
    const replay: ConnectEvent[] = [];
    const restarted = client.subscribe(event => { replay.push(event); }, { lastEventId: requestCursor });
    await until(() => expect(replay).toHaveLength(2));
    expect(replay.map(event => event.data.id)).toEqual([proposal.id, 'request-1']);
    expect(restarted.lastEventId).toBe(requestCursor);
    restarted.close();
    await restarted.done;
  });

  it('keeps proposals and requests with the same ID independent', async () => {
    const { client, service } = await harness();
    const { events } = subscribe(client);
    const proposal = service.proposal(alice.address);
    service.sendRequest(alice.address, requestData(alice.address, { id: proposal.id }));
    await until(() => expect(events).toHaveLength(2));
    const session = await client.approve(proposal.id, { methods: ['personal_sign'], events: [] });
    expect(session.accounts).toEqual([`eip155:125:${alice.address}`]);
    await client.respond(proposal.id, { result: '0x1234' });
    expect(service.responses).toEqual([
      { id: proposal.id, owner: alice.address, body: { result: '0x1234' } },
    ]);
  });

  it.each(['proposal', 'request'] as const)('expires only the matching %s when IDs collide', async type => {
    const { client, service } = await harness();
    const { events } = subscribe(client);
    const proposal = service.proposal(alice.address);
    const request = requestData(alice.address, { id: proposal.id });
    service.sendRequest(alice.address, request);
    await until(() => expect(events).toHaveLength(2));
    service.emit(alice.address, 'expired', {
      id: proposal.id, ...(type === 'request' ? { topic: request.topic } : {}),
    });
    await until(() => expect(events).toHaveLength(3));
    if (type === 'proposal') {
      await expect(client.approve(proposal.id, { methods: ['personal_sign'], events: [] })).rejects.toMatchObject({ code: 4001 });
      await client.respond(request.id, { result: '0x1234' });
      expect(service.responses).toHaveLength(1);
    } else {
      await expect(client.respond(request.id, { result: '0x1234' })).rejects.toMatchObject({ code: 4001 });
      const session = await client.approve(proposal.id, { methods: ['personal_sign'], events: [] });
      expect(session.accounts).toEqual([`eip155:125:${alice.address}`]);
    }
  });

  it('refuses events for inactive accounts and requests naming a different signing account', async () => {
    const { client, service, signIn } = await harness();
    const aliceStream = subscribe(client);
    await client.setActiveAccount(bob.address);
    await client.signIn();
    const bobStream = subscribe(client, bob.address);
    service.sendRequest(alice.address, requestData(alice.address, { id: 'inactive' }));
    service.sendRequest(bob.address, requestData(alice.address, { id: 'wrong-signer' }));
    const proposal = service.proposal(alice.address);
    await until(() => expect(service.responses).toHaveLength(2));
    await until(() => expect(service.rejections).toHaveLength(1));
    expect(service.responses).toEqual(expect.arrayContaining([
      { id: 'inactive', owner: alice.address, body: { error: { code: 4001, message: 'This account is not active.' } } },
      { id: 'wrong-signer', owner: bob.address, body: { error: { code: 4001, message: 'This account is not active.' } } },
    ]));
    expect(service.rejections[0]?.id).toBe(proposal.id);
    expect(aliceStream.events).toEqual([]);
    expect(bobStream.events).toEqual([]);
    expect(signIn).toHaveBeenCalledTimes(2);
  });

  it('rejects pending requests on account switch or lock and never accepts their late results', async () => {
    const { client, service } = await harness();
    const { events } = subscribe(client);
    service.sendRequest(alice.address);
    await until(() => expect(events).toHaveLength(1));
    await client.setActiveAccount(bob.address);
    await expect(client.respond('request-1', { result: 'late' }, alice.address)).rejects.toMatchObject({ code: 4001 });
    await client.setActiveAccount(alice.address);
    await expect(client.respond('request-1', { result: 'late' })).rejects.toMatchObject({ code: 4001 });
    service.sendRequest(alice.address, requestData(alice.address, { id: 'on-lock' }));
    await until(() => expect(events).toHaveLength(2));
    await client.setActiveAccount(null);
    expect(service.responses.map(item => item.body)).toEqual([
      { error: { code: 4001, message: 'The active account changed.' } },
      { error: { code: 4001, message: 'The active account changed.' } },
    ]);
  });

  it('refuses unsupported and blocked requests before notifying the approval listener', async () => {
    const { client, service } = await harness();
    const { events } = subscribe(client);
    service.sendRequest(alice.address, requestData(alice.address, { id: 'unsupported', method: 'eth_sign' }));
    service.sendRequest(alice.address, requestData(alice.address, { id: 'blocked', risk: ['blocklisted'] }));
    await until(() => expect(service.responses).toHaveLength(2));
    expect(service.responses.map(item => item.body)).toEqual([
      { error: { code: 4200, message: 'Unsupported method or chain.' } },
      { error: { code: 4001, message: 'This dApp origin is blocked.' } },
    ]);
    expect(events).toEqual([]);
  });

  it('expires pending approvals and cleans them up on broker expiration events', async () => {
    const { client, service, advance } = await harness();
    const { events } = subscribe(client);
    service.sendRequest(alice.address);
    await until(() => expect(events).toHaveLength(1));
    advance(300_001);
    await expect(client.respond('request-1', { result: 'late' })).rejects.toMatchObject({ code: 4001 });
    service.emit(alice.address, 'expired', { id: 'request-1', ...{ topic: 'topic-1' } });
    await until(() => expect(events).toHaveLength(2));
    expect(events[1]?.type).toBe('expired');
    expect(service.responses).toEqual([]);
  });

  it('stops reconnecting on authentication refusal without prompting the signer again', async () => {
    const { client, service, signIn } = await harness();
    service.eventStatus(401);
    const { stream, errors } = subscribe(client);
    await expect(stream.done).rejects.toMatchObject({ code: 401 });
    expect(service.streamHeaders).toHaveLength(1);
    expect(errors).toHaveLength(1);
    expect(signIn).toHaveBeenCalledTimes(1);
    expect(client.signedInAccounts()).toEqual([]);
  });
});

describe('SIWE signer boundary', () => {
  it.each(['domain', 'address', 'chain', 'nonce', 'expiry'] as const)('rejects an invalid %s before invoking the signer', async field => {
    const service = await broker();
    service.challenge(challenge => ({
      ...challenge,
      message: field === 'domain' ? challenge.message.replace('link.paxportwallet.com wants', 'other.example wants') :
        field === 'address' ? challenge.message.replace(alice.address, bob.address) :
          field === 'chain' ? challenge.message.replace('Chain ID: 125', 'Chain ID: 1') : challenge.message,
      nonce: field === 'nonce' ? 'differentnonce' : challenge.nonce,
      expires_at: field === 'expiry' ? new Date(0).toISOString() : challenge.expires_at,
    }));
    const signer = vi.fn(async () => '0x1234');
    const client = createConnectClient({ baseUrl: service.baseUrl, fetch, signIn: signer });
    cleanups.push(() => client.close());
    await client.setActiveAccount(alice.address);
    await expect(client.signIn()).rejects.toMatchObject({ code: 4001 });
    expect(signer).not.toHaveBeenCalled();
    expect(service.calls.some(call => call.path.endsWith('/verify'))).toBe(false);
  });

  it('discards a signature if the active account changes while the signer is open', async () => {
    const service = await broker();
    let finish!: (signature: string) => void;
    const signer = vi.fn(() => new Promise<string>(resolve => { finish = resolve; }));
    const client = createConnectClient({ baseUrl: service.baseUrl, fetch, signIn: signer });
    cleanups.push(() => client.close());
    await client.setActiveAccount(alice.address);
    const signing = client.signIn();
    const rejected = expect(signing).rejects.toMatchObject({ code: 4001 });
    await until(() => expect(signer).toHaveBeenCalledOnce());
    await client.setActiveAccount(bob.address);
    finish('0x1234');
    await rejected;
    expect(client.signedInAccounts()).toEqual([]);
    expect(service.calls.some(call => call.path.endsWith('/verify'))).toBe(false);
  });

  it('rejects a token response for a different account', async () => {
    const service = await broker();
    service.identity(identity => ({ ...identity, address: bob.address }));
    const client = createConnectClient({ baseUrl: service.baseUrl, fetch, signIn: ({ message }) => alice.signMessage({ message }) });
    cleanups.push(() => client.close());
    await client.setActiveAccount(alice.address);
    await expect(client.signIn()).rejects.toMatchObject({ code: 401 });
    expect(client.signedInAccounts()).toEqual([]);
  });
});

describe('approval conversion', () => {
  it.each(['object', 'JSON text'] as const)('converts %s typed-data from the broker through the shared approval parser', async format => {
    const { client, service } = await harness();
    const { events, errors } = subscribe(client);
    const payload = {
      domain: { name: 'Local dApp', version: '1', chainId: 125, verifyingContract: bob.address },
      types: { Message: [{ name: 'contents', type: 'string' }] },
      primaryType: 'Message', message: { contents: 'Hello' },
    };
    const typedData = format === 'object' ? payload : JSON.stringify(payload, null, 2);
    const source = requestData(alice.address, {
      method: 'eth_signTypedData_v4', params: [alice.address, typedData],
      origin_status: 'verified', risk: ['permit'],
    });
    service.sendRequest(alice.address, source);
    await until(() => expect(events).toHaveLength(1));
    const event = events[0]!;
    expect(event.type).toBe('request');
    if (event.type !== 'request') throw new Error('Expected a dApp request.');
    const original = structuredClone(event.data);
    const approval = toApprovalRequest(event.data);
    expect(approvalFacts(approval)).toEqual({ kind: 'typed-data', account: alice.address, payload });
    expect(approval).toMatchObject({
      origin: source.origin, origin_status: source.origin_status, risk: source.risk, account: alice.address,
    });
    expect(approval.params[1]).toBe(format === 'object' ? JSON.stringify(payload) : typedData);
    expect(approval.params).not.toBe(event.data.params);
    expect(event.data).toEqual(original);
    expect(source.params).toEqual([alice.address, typedData]);
    expect(errors).toEqual([]);
    expect(service.responses).toEqual([]);
  });

  it.each(['verified', 'attested', 'unverified'] as const)('preserves %s origin, risk, account and simulation without mutating the request', origin_status => {
    const source = requestData(alice.address, {
      method: 'eth_sendTransaction', params: [{ from: alice.address, to: bob.address, value: '0x1' }],
      origin_status, risk: ['unlimited_approval', 'simulation_failed'],
      simulation: { ok: false, gas: '21000', revert_reason: 'Allowance refused.' },
    });
    const approval = toApprovalRequest(source);
    expect(approval).toMatchObject({ ...source, params: [{ from: alice.address, to: bob.address, value: '0x1', chainId: '0x7d' }], account: alice.address });
    expect(approval.params).not.toBe(source.params);
    expect(approval.risk).not.toBe(source.risk);
    expect(approval.simulation).not.toBe(source.simulation);
    expect(source.params).toEqual([{ from: alice.address, to: bob.address, value: '0x1' }]);
  });

  it('converts message, typed data, account, chain and chain-switch requests', () => {
    for (const [method, params] of [
      ['personal_sign', ['0x6869', alice.address]],
      ['eth_signTypedData_v4', [alice.address, JSON.stringify({ domain: {}, types: {}, message: {} })]],
      ['eth_accounts', []], ['eth_chainId', []], ['wallet_switchEthereumChain', [{ chainId: '0x7d' }]],
    ] as const) {
      expect(toApprovalRequest(requestData(alice.address, { method, params }))).toMatchObject({ method, params });
    }
  });

  it('refuses missing simulation, mismatched account, blocked origins and unsupported chains or methods', () => {
    const invalid: Partial<DappRequest>[] = [
      { method: 'eth_sendTransaction', params: [{ from: alice.address }] },
      { account: bob.address }, { risk: ['blocklisted'] }, { chain_id: 1 }, { method: 'eth_signTransaction' },
      { method: 'wallet_switchEthereumChain', params: [{ chainId: '0x1' }] },
    ];
    for (const fields of invalid) expect(() => toApprovalRequest(requestData(alice.address, fields))).toThrow(ConnectError);
  });
});

describe('fetch event reader', () => {
  it('handles fragmented UTF-8, CRLF, comments, multiple data lines and cancellation', async () => {
    const content = ': heartbeat\r\nretry: 10\r\nid: 5\r\nevent: request\r\ndata: {"id":"one",\r\ndata: "name":"\u00e9"}\r\n\r\n';
    const bytes = new TextEncoder().encode(content);
    const cancel = vi.fn();
    const fetcher = vi.fn(async () => new Response(new ReadableStream<Uint8Array>({
      start(controller) { for (const byte of bytes) controller.enqueue(new Uint8Array([byte])); },
      cancel,
    }), { headers: { 'Content-Type': 'text/event-stream' } }));
    const events: unknown[] = [];
    const controller = new AbortController();
    const stream = followConnectEvents({
      url: 'https://broker.example/events', fetch: fetcher, token: () => 'local-token', signal: controller.signal,
      onEvent: event => { events.push(event); controller.abort(); },
    });
    await stream.done;
    expect(events).toEqual([{ id: '5', event: 'request', data: { id: 'one', name: '\u00e9' } }]);
    expect(cancel).toHaveBeenCalledOnce();
    expect(fetcher).toHaveBeenCalledOnce();
    expect(stream.lastEventId).toBe('5');
  });

  it('retries a transient HTTP failure and does not acknowledge incomplete frames', async () => {
    const controller = new AbortController();
    const fetcher = vi.fn()
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValueOnce(new Response('id: 1\nevent: request\ndata: {"id":"partial"}', { headers: { 'Content-Type': 'text/event-stream' } }))
      .mockResolvedValueOnce(new Response('id: 2\nevent: expired\ndata: {"id":"done"}\n\n', { headers: { 'Content-Type': 'text/event-stream' } }));
    const events: unknown[] = [];
    const errors: unknown[] = [];
    const stream = followConnectEvents({
      url: 'https://broker.example/events', fetch: fetcher, token: () => 'local-token', reconnectDelayMs: 1,
      signal: controller.signal, onError: error => errors.push(error),
      onEvent: event => { events.push(event); controller.abort(); },
    });
    await stream.done;
    expect(fetcher).toHaveBeenCalledTimes(3);
    expect(errors).toHaveLength(1);
    expect(events).toEqual([{ id: '2', event: 'expired', data: { id: 'done' } }]);
    expect(fetcher.mock.calls[2]![1].headers).not.toHaveProperty('Last-Event-ID');
  });
});
