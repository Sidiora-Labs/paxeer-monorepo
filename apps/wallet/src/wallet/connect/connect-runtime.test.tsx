// @vitest-environment jsdom
import { createServer, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { ethers } from 'ethers';
import type { Hex } from '@sidioralabs/paxeer-wallet';
import { createConnectClient } from '@sidioralabs/paxeer-wallet-core/connect';
import type {
  ConnectProposal as DappProposal,
  ConnectResponse as ConnectAnswer,
  DappRequest,
} from '@sidioralabs/paxeer-wallet-core/connect';
import {
  CONNECT_METHODS,
  createConnectRuntime,
  type ConnectAccount,
  type ConnectApprovalPort,
  type TokenConnectClient,
  type ConnectPrompt,
  type ConnectRuntime,
  type ConnectWallet,
} from './runtime';

const firstSigner = new ethers.Wallet(ethers.id('connect-first-test-account'));
const secondSigner = new ethers.Wallet(ethers.id('connect-second-test-account'));
const first: ConnectAccount = {
  id: 'local:one',
  address: firstSigner.address,
  name: 'First account',
};
const second: ConnectAccount = {
  id: 'local:two',
  address: secondSigner.address,
  name: 'Second account',
};
const target = '0x1111111111111111111111111111111111111111';
const typed = {
  domain: { name: 'Example', chainId: 125 },
  types: { Note: [{ name: 'text', type: 'string' }] },
  primaryType: 'Note',
  message: { text: 'Hello' },
};
const tick = () => new Promise((resolve) => setTimeout(resolve, 5));
async function until(check: () => boolean) {
  for (let attempt = 0; attempt < 600; attempt += 1) {
    if (check()) return;
    await tick();
  }
  throw new Error('Connection did not reach the expected state.');
}

class Broker {
  server!: Server;
  baseUrl = '';
  streams = new Map<string, Set<ServerResponse>>();
  verified: string[] = [];
  pairings: unknown[] = [];
  approvals: unknown[] = [];
  rejections: string[] = [];
  answers = new Map<string, ConnectAnswer>();
  responseAttempts: string[] = [];
  revoked: string[] = [];
  lastEventIds: string[] = [];
  tokenLifetime = 12 * 60 * 60_000;
  failResponseOnce = false;
  failures = new Map<string, number>();
  beforeRevokeReply?: () => Promise<void>;
  private nextEventId = 0;
  sessions = [
    {
      topic: 'topic-one',
      peer: { name: 'Example', url: 'https://example.test' },
      origin: 'https://example.test',
      origin_status: 'unverified',
      risk: [],
      accounts: [`eip155:125:${first.address}`],
      chains: ['eip155:125'],
      methods: [...CONNECT_METHODS],
      created_at: new Date().toISOString(),
      last_used_at: new Date().toISOString(),
      expires_at: new Date(Date.now() + 300_000).toISOString(),
    },
  ];
  async start() {
    this.server = createServer(async (req, res) => {
      let raw = '';
      for await (const chunk of req) raw += chunk;
      const body = raw ? JSON.parse(raw) : {};
      const path = req.url!.replace('/v1/connect', '');
      const address = req.headers.authorization?.replace('Bearer token-', '') ?? '';
      const json = (value: unknown) => {
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify(value));
      };
      const failure = this.failures.get(path);
      if (failure) {
        res.writeHead(failure).end();
        return;
      }
      if (path === '/auth/challenge') {
        const issuedAt = new Date();
        const expires_at = new Date(issuedAt.getTime() + 600_000).toISOString();
        const message = `link.paxportwallet.com wants you to sign in with your Ethereum account:\n${body.address}\n\nConnect wallet\n\nURI: https://link.paxportwallet.com\nVersion: 1\nChain ID: 125\nNonce: nonce0001\nIssued At: ${issuedAt.toISOString()}\nExpiration Time: ${expires_at}`;
        json({ message, nonce: 'nonce0001', expires_at });
      } else if (path === '/auth/verify') {
        const recovered = ethers.verifyMessage(body.message, body.signature);
        this.verified.push(recovered);
        json({
          token: `token-${recovered}`,
          address: recovered,
          expires_at: new Date(Date.now() + this.tokenLifetime).toISOString(),
        });
      } else if (path === '/events') {
        res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
        res.write(': connected\n\n');
        const streams = this.streams.get(address) ?? new Set();
        streams.add(res);
        this.streams.set(address, streams);
        this.lastEventIds.push(String(req.headers['last-event-id'] ?? ''));
        res.on('close', () => streams.delete(res));
      } else if (path === '/pairings') {
        this.pairings.push(body);
        json({ pairing_id: 'pairing-one' });
      } else if (path.startsWith('/proposals/') && path.endsWith('/approve')) {
        this.approvals.push(body);
        json({ session: this.sessions[0] });
      } else if (path.startsWith('/proposals/') && path.endsWith('/reject')) {
        this.rejections.push(path.split('/')[2]);
        res.writeHead(204).end();
      } else if (path.startsWith('/requests/')) {
        const id = path.split('/')[2];
        this.responseAttempts.push(id);
        if (this.answers.has(id)) {
          res.writeHead(409).end();
          return;
        }
        if (this.failResponseOnce) {
          this.failResponseOnce = false;
          res.writeHead(503).end();
          return;
        }
        this.answers.set(id, body);
        res.writeHead(204).end();
      } else if (path.startsWith('/sessions') && req.method === 'DELETE') {
        this.revoked.push(path);
        await this.beforeRevokeReply?.();
        res.writeHead(204).end();
      } else if (path === '/sessions') json({ sessions: this.sessions });
      else res.writeHead(404).end();
    });
    await new Promise<void>((resolve) => this.server.listen(0, '127.0.0.1', resolve));
    this.baseUrl = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }
  emit(address: string, type: string, value: unknown, id = String(++this.nextEventId)) {
    for (const stream of this.streams.get(address) ?? []) {
      stream.write(`id: ${id}\r\nevent: ${type}\r\ndata: ${JSON.stringify(value)}\r\n\r\n`);
    }
  }
  async close() {
    for (const streams of this.streams.values()) for (const stream of streams) stream.end();
    this.server.closeAllConnections();
    await new Promise<void>((resolve) => this.server.close(() => resolve()));
  }
}

let broker: Broker;
let runtime: ConnectRuntime;
let prompts: Array<{
  prompt: ConnectPrompt;
  signal: AbortSignal;
  answer: (value: boolean | readonly string[]) => void;
}>;
let wallet: ConnectWallet;
let approval: ConnectApprovalPort;
let writes: string[];

beforeEach(async () => {
  broker = new Broker();
  await broker.start();
  prompts = [];
  writes = [];
  approval = {
    ask(prompt, signal) {
      return new Promise((resolve) => {
        prompts.push({ prompt, signal, answer: resolve });
        if (signal.aborted) resolve(false);
        else signal.addEventListener('abort', () => resolve(false), { once: true });
      });
    },
    execute: async (_request, action) => action(),
  };
  wallet = {
    accounts: [first, second],
    activeAccount: first,
    status: 'ready',
    chainId: 125,
    signMessage: async (message) => {
      const signer = wallet.activeAccount!.id === first.id ? firstSigner : secondSigner;
      if (!message.includes('wants you to sign in')) writes.push('personal_sign');
      return (await signer.signMessage(message)) as Hex;
    },
    signTypedData: async (data) => {
      writes.push('eth_signTypedData_v4');
      return (await firstSigner.signTypedData(
        data.domain as ethers.TypedDataDomain,
        data.types as Record<string, ethers.TypedDataField[]>,
        data.message
      )) as Hex;
    },
    sendTransaction: async (tx) => {
      writes.push('eth_sendTransaction');
      expect(tx.chainId).toBe(125);
      expect(tx.to).toBe(target);
      return ethers.keccak256(
        await firstSigner.signTransaction({
          to: tx.to,
          value: tx.value,
          chainId: tx.chainId,
          nonce: 0,
          gasLimit: 21000,
          maxFeePerGas: 2,
          maxPriorityFeePerGas: 1,
          type: 2,
        })
      ) as Hex;
    },
  };
  runtime = createConnectRuntime({ baseUrl: broker.baseUrl, approval, target: window });
  runtime.update(wallet);
  runtime.start();
  await until(() => Boolean(broker.streams.get(first.address)?.size));
});
afterEach(async () => {
  runtime.stop();
  await broker.close();
  vi.restoreAllMocks();
});

function request(method = 'personal_sign', changes: Partial<DappRequest> = {}): DappRequest {
  const params: Record<string, readonly unknown[]> = {
    personal_sign: [ethers.hexlify(ethers.toUtf8Bytes('Hello')), first.address],
    eth_sendTransaction: [{ from: first.address, to: target, value: '0x1', chainId: '0x7d' }],
    eth_signTypedData_v4: [first.address, JSON.stringify(typed)],
    wallet_switchEthereumChain: [{ chainId: '0x7d' }],
    eth_accounts: [],
    eth_chainId: [],
  };
  return {
    id: 'request-one',
    topic: 'topic-one',
    method,
    params: params[method] ?? [],
    chain_id: 125,
    origin: 'https://example.test',
    origin_status: 'verified',
    risk: [],
    simulation: { ok: true, gas: '21000' },
    expires_at: new Date(Date.now() + 300_000).toISOString(),
    ...changes,
  };
}
function proposal(changes: Partial<DappProposal> = {}): DappProposal {
  return {
    id: 'proposal-one',
    pairing_id: 'pairing-one',
    chains: ['eip155:125'],
    peer: { name: 'Example', url: 'https://example.test', icons: [] },
    origin: 'https://example.test',
    origin_status: 'attested',
    risk: [],
    methods: [...CONNECT_METHODS],
    events: ['accountsChanged', 'chainChanged'],
    chain_id: 125,
    expires_at: new Date(Date.now() + 300_000).toISOString(),
    ...changes,
  };
}

test('SIWE signs only the active account and retains each held account token across switches and locks', async () => {
  expect(broker.verified).toEqual([first.address]);
  const token = runtime.token(first.id);
  wallet = { ...wallet, activeAccount: second };
  runtime.update(wallet);
  await until(() => Boolean(broker.streams.get(second.address)?.size));
  expect(broker.verified).toEqual([first.address, second.address]);
  expect(runtime.getSnapshot().accounts).toHaveLength(2);
  wallet = { ...wallet, activeAccount: first };
  runtime.update(wallet);
  runtime.update({ ...wallet, status: 'locked' });
  runtime.update(wallet);
  await tick();
  expect(runtime.token(first.id)).toBe(token);
  expect(broker.verified).toHaveLength(2);
  runtime.update({ ...wallet, accounts: [first] });
  expect(runtime.token(second.id)).toBeNull();
});

test.each(CONNECT_METHODS)('%s asks before returning any result or signing', async (method) => {
  broker.emit(first.address, 'request', request(method));
  await until(() => prompts.length === 1);
  expect(broker.answers.size).toBe(0);
  expect(writes).toEqual([]);
  prompts[0].answer(true);
  await until(() => broker.answers.has('request-one'));
  const response = broker.answers.get('request-one')!;
  expect('result' in response).toBe(true);
  if (!('result' in response)) throw new Error('Expected an approved result.');
  if (method === 'personal_sign')
    expect(ethers.verifyMessage('Hello', response.result as string)).toBe(first.address);
  if (method === 'eth_signTypedData_v4')
    expect(
      ethers.verifyTypedData(typed.domain, typed.types, typed.message, response.result as string)
    ).toBe(first.address);
  if (method === 'eth_accounts') expect(response.result).toEqual([first.address]);
  if (method === 'eth_chainId') expect(response.result).toBe('0x7d');
  if (method === 'wallet_switchEthereumChain') expect(response.result).toBeNull();
  if (method === 'eth_sendTransaction') expect(response.result).toMatch(/^0x[0-9a-f]{64}$/);
  expect(writes).toEqual(
    ['personal_sign', 'eth_signTypedData_v4', 'eth_sendTransaction'].includes(method)
      ? [method]
      : []
  );
});

test('proposal shares only the selected authenticated accounts on chain 125', async () => {
  wallet = { ...wallet, activeAccount: second };
  runtime.update(wallet);
  await until(() => Boolean(broker.streams.get(second.address)?.size));
  wallet = { ...wallet, activeAccount: first };
  runtime.update(wallet);
  broker.emit(first.address, 'proposal', proposal());
  await until(() => prompts.length === 1);
  expect(prompts[0].prompt.kind).toBe('proposal');
  expect(broker.approvals).toEqual([]);
  prompts[0].answer([first.id]);
  await until(() => broker.approvals.length === 1);
  expect(broker.approvals[0]).toEqual({
    accounts: [`eip155:125:${first.address}`],
    methods: CONNECT_METHODS,
    events: ['accountsChanged', 'chainChanged'],
  });
  expect(writes).toEqual([]);
});

test.each(['eth_sign', 'eth_signTransaction', 'wallet_sendCalls', 'wallet_addEthereumChain'])(
  'refuses %s with 4200 without a prompt',
  async (method) => {
    broker.emit(first.address, 'request', request(method));
    await until(() => broker.answers.size === 1);
    expect(broker.answers.get('request-one')).toMatchObject({ error: { code: 4200 } });
    expect(prompts).toEqual([]);
    expect(writes).toEqual([]);
  }
);

test('blocklisted proposals and requests never reach the approval host', async () => {
  broker.emit(first.address, 'proposal', proposal({ risk: ['blocklisted'] }));
  broker.emit(first.address, 'request', request('personal_sign', { risk: ['blocklisted'] }));
  await until(() => broker.rejections.length === 1 && broker.answers.size === 1);
  expect(prompts).toEqual([]);
  expect(writes).toEqual([]);
  expect(broker.answers.get('request-one')).toMatchObject({ error: { code: 4001 } });
});

test('unverified origin and risk facts reach the approval unchanged', async () => {
  const value = request('eth_sendTransaction', {
    origin_status: 'unverified',
    risk: ['unlimited_approval', 'simulation_failed'],
    simulation: { ok: false, gas: '0', revert_reason: 'Insufficient funds' },
  });
  broker.emit(first.address, 'request', value);
  await until(() => prompts.length === 1);
  expect(prompts[0].prompt).toMatchObject({ kind: 'request', request: value });
  prompts[0].answer(false);
  await until(() => broker.answers.size === 1);
  expect(writes).toEqual([]);
});

test('the core approval mapping supplies the signing account and transaction chain', async () => {
  const value = request('eth_sendTransaction', {
    params: [{ from: first.address.toLowerCase(), to: target, value: '0x1' }],
  });
  broker.emit(first.address, 'request', value);
  await until(() => prompts.length === 1);
  expect(prompts[0].prompt).toMatchObject({
    kind: 'request',
    request: {
      ...value,
      account: first.address,
      params: [{ from: first.address.toLowerCase(), to: target, value: '0x1', chainId: '0x7d' }],
    },
  });
  expect(writes).toEqual([]);
  prompts[0].answer(true);
  await until(() => broker.answers.has(value.id));
  expect(broker.answers.get(value.id)).toMatchObject({ result: expect.any(String) });
  expect(writes).toEqual(['eth_sendTransaction']);
});

test('the core client refuses a declared account that differs from the signing parameters', async () => {
  broker.emit(first.address, 'request', request('personal_sign', { account: second.address }));
  await until(() => broker.answers.has('request-one'));
  expect(broker.answers.get('request-one')).toMatchObject({ error: { code: 4001 } });
  expect(prompts).toEqual([]);
  expect(writes).toEqual([]);
});

test('a lock and UI cancellation tolerate an already resolved broker refusal', async () => {
  broker.emit(first.address, 'request', request());
  await until(() => prompts.length === 1);
  runtime.lock();
  await until(() => broker.responseAttempts.length === 2);
  await tick();
  expect(broker.answers.get('request-one')).toMatchObject({ error: { code: 4001 } });
  expect(runtime.getSnapshot().error).toBe(false);
  expect(writes).toEqual([]);
});

test.each(['lock', 'switch', 'remove', 'stop'])(
  '%s while pending refuses every request with 4001',
  async (action) => {
    broker.emit(first.address, 'request', request());
    broker.emit(first.address, 'request', request('eth_accounts', { id: 'request-two' }));
    await until(() => prompts.length === 2);
    if (action === 'lock') runtime.update({ ...wallet, status: 'locked' });
    if (action === 'switch') runtime.update({ ...wallet, activeAccount: second });
    if (action === 'remove') runtime.update({ ...wallet, activeAccount: null, accounts: [second] });
    if (action === 'stop') runtime.stop();
    await until(() => broker.answers.size === 2);
    for (const answer of broker.answers.values())
      expect(answer).toMatchObject({ error: { code: 4001 } });
    prompts.forEach((prompt) => prompt.answer(true));
    await tick();
    expect(writes).toEqual([]);
  }
);

test('refuses a request for another account and a request on another chain', async () => {
  broker.emit(
    first.address,
    'request',
    request('personal_sign', { params: ['0x1234', second.address] })
  );
  broker.emit(
    first.address,
    'request',
    request('wallet_switchEthereumChain', { id: 'request-two', params: [{ chainId: '0x1' }] })
  );
  await until(() => broker.answers.size === 2);
  expect(broker.answers.get('request-one')).toMatchObject({ error: { code: 4001 } });
  expect(broker.answers.get('request-two')).toMatchObject({ error: { code: 4200 } });
  expect(prompts).toEqual([]);
  expect(writes).toEqual([]);
});

test.each(['paste', 'scan', 'deeplink'] as const)(
  'paxeer:pairing-uri forwards the %s body to the broker',
  async (source) => {
    const detail = { uri: 'wc:topic@2?relay-protocol=irn&symKey=example', source };
    window.dispatchEvent(new CustomEvent('paxeer:pairing-uri', { detail }));
    await until(() => broker.pairings.length === 1);
    expect(broker.pairings).toEqual([detail]);
  }
);

test('reconnect sends Last-Event-ID and a replay never signs twice', async () => {
  broker.emit(first.address, 'request', request(), '42');
  await until(() => prompts.length === 1);
  prompts[0].answer(true);
  await until(() => broker.answers.size === 1);
  for (const stream of broker.streams.get(first.address)!) stream.end();
  await until(() => broker.lastEventIds.includes('42'));
  broker.emit(first.address, 'request', request(), '42');
  await new Promise((resolve) => setTimeout(resolve, 30));
  expect(prompts).toHaveLength(1);
  expect(writes).toEqual(['personal_sign']);
});

test('lists and revokes sessions for the authenticated account', async () => {
  await runtime.refreshSessions();
  expect(runtime.getSnapshot().accounts[0].sessions[0].topic).toBe('topic-one');
  await runtime.revoke(first.id, 'topic-one');
  await runtime.revokeAll();
  expect(broker.revoked).toEqual(['/sessions/topic-one', '/sessions']);
});

const sessionCancellations = ['session_deleted', 'revoke', 'revokeAccount', 'revokeAll'] as const;
async function cancelSession(action: (typeof sessionCancellations)[number]) {
  if (action === 'session_deleted')
    broker.emit(first.address, 'session_deleted', { id: 'deleted-one', topic: 'topic-one' });
  else if (action === 'revoke') await runtime.revoke(first.id, 'topic-one');
  else if (action === 'revokeAccount') await runtime.revoke(first.id);
  else await runtime.revokeAll();
}

test.each(sessionCancellations)(
  '%s cancels a pending transaction before a stale approval can sign',
  async (action) => {
    broker.emit(first.address, 'request', request('eth_sendTransaction'));
    await until(() => prompts.length === 1);
    expect(writes).toEqual([]);
    await cancelSession(action);
    await until(() => broker.answers.has('request-one'));
    expect(prompts[0].signal.aborted).toBe(true);
    expect(broker.answers.get('request-one')).toMatchObject({ error: { code: 4001 } });
    prompts[0].answer(true);
    await tick();
    expect(writes).toEqual([]);
    expect(runtime.getSnapshot().error).toBe(false);
  }
);

test.each(sessionCancellations)(
  '%s prevents an approved transaction from starting through a delayed execution callback',
  async (action) => {
    let execute: (() => Promise<unknown>) | undefined;
    approval.execute = async (_request, sign) => {
      execute = sign;
      return new Promise(() => {});
    };
    broker.emit(first.address, 'request', request('eth_sendTransaction'));
    await until(() => prompts.length === 1);
    prompts[0].answer(true);
    await until(() => execute !== undefined);
    await cancelSession(action);
    await until(() => broker.answers.has('request-one'));
    await expect(execute!()).rejects.toMatchObject({ code: 4001 });
    expect(broker.answers.get('request-one')).toMatchObject({ error: { code: 4001 } });
    expect(writes).toEqual([]);
  }
);

test('revoking cancels consent before the broker replies', async () => {
  let release!: () => void;
  broker.beforeRevokeReply = () =>
    new Promise<void>((resolve) => {
      release = resolve;
    });
  broker.emit(first.address, 'request', request('eth_sendTransaction'));
  await until(() => prompts.length === 1);
  const revoking = runtime.revoke(first.id, 'topic-one');
  try {
    expect(prompts[0].signal.aborted).toBe(true);
    prompts[0].answer(true);
    await until(() => broker.answers.has('request-one') && Boolean(release));
    expect(broker.answers.get('request-one')).toMatchObject({ error: { code: 4001 } });
    expect(writes).toEqual([]);
  } finally {
    release?.();
    await revoking;
  }
});

test('a failed revoke does not restore withdrawn transaction consent', async () => {
  broker.emit(first.address, 'request', request('eth_sendTransaction'));
  await until(() => prompts.length === 1);
  broker.failures.set('/sessions/topic-one', 503);
  await expect(runtime.revoke(first.id, 'topic-one')).rejects.toMatchObject({ status: 503 });
  prompts[0].answer(true);
  await until(() => broker.answers.has('request-one'));
  expect(prompts[0].signal.aborted).toBe(true);
  expect(broker.answers.get('request-one')).toMatchObject({ error: { code: 4001 } });
  expect(writes).toEqual([]);
});

test.each(['session_deleted', 'revoke'] as const)(
  '%s cancels only the matching session and leaves proposals and other requests pending',
  async (action) => {
    broker.emit(first.address, 'request', request('eth_sendTransaction'));
    broker.emit(
      first.address,
      'request',
      request('personal_sign', { id: 'request-two', topic: 'topic-two' })
    );
    broker.emit(first.address, 'proposal', proposal());
    await until(() => prompts.length === 3);
    await cancelSession(action);
    await until(() => broker.answers.has('request-one'));
    expect(prompts.map(({ signal }) => signal.aborted)).toEqual([true, false, false]);
    expect(broker.answers.has('request-two')).toBe(false);
    expect(broker.rejections).toEqual([]);
    prompts[0].answer(true);
    prompts[1].answer(true);
    prompts[2].answer([first.id]);
    await until(() => broker.answers.has('request-two') && broker.approvals.length === 1);
    expect(broker.answers.get('request-two')).toHaveProperty('result');
    expect(writes).toEqual(['personal_sign']);
  }
);

test('session cancellation for another held account leaves the active approval pending', async () => {
  wallet = { ...wallet, activeAccount: second };
  runtime.update(wallet);
  await until(() => Boolean(broker.streams.get(second.address)?.size));
  wallet = { ...wallet, activeAccount: first };
  runtime.update(wallet);
  broker.emit(first.address, 'request', request('eth_sendTransaction'));
  await until(() => prompts.length === 1);
  broker.emit(second.address, 'session_deleted', { id: 'deleted-one', topic: 'topic-one' });
  await runtime.revoke(second.id, 'topic-one');
  await runtime.revoke(second.id);
  expect(prompts[0].signal.aborted).toBe(false);
  expect(broker.answers.size).toBe(0);
  prompts[0].answer(true);
  await until(() => broker.answers.has('request-one'));
  expect(broker.answers.get('request-one')).toHaveProperty('result');
  expect(writes).toEqual(['eth_sendTransaction']);
});

test('a refused token is removed and explicit refresh signs in again and restores events', async () => {
  await runtime.refreshSessions();
  broker.emit(first.address, 'request', request());
  await until(() => prompts.length === 1);
  broker.failures.set('/sessions', 401);
  await runtime.refreshSessions();
  expect(runtime.token()).toBeNull();
  expect(runtime.getSnapshot()).toMatchObject({ accounts: [], error: true });
  expect(broker.verified).toEqual([first.address]);
  prompts[0].answer(true);
  await tick();
  expect(writes).toEqual([]);
  broker.failures.clear();
  await runtime.refreshSessions();
  await until(() => broker.lastEventIds.length === 2);
  expect(runtime.token()).not.toBeNull();
  expect(runtime.getSnapshot()).toMatchObject({ error: false });
  expect(runtime.getSnapshot().accounts[0].sessions[0].topic).toBe('topic-one');
  expect(broker.verified).toEqual([first.address, first.address]);
  broker.emit(first.address, 'request', request('personal_sign', { id: 'request-two' }));
  await until(() => prompts.length === 2);
  prompts[1].answer(true);
  await until(() => broker.answers.has('request-two'));
  expect(broker.answers.get('request-two')).toMatchObject({ result: expect.any(String) });
  expect(writes).toEqual(['personal_sign']);
});

test('a refused event-stream token is removed and refresh reopens its stream', async () => {
  await runtime.refreshSessions();
  broker.failures.set('/events', 401);
  for (const stream of broker.streams.get(first.address)!) stream.end();
  await until(() => runtime.token() === null);
  expect(runtime.getSnapshot()).toMatchObject({ accounts: [], error: true });
  expect(broker.verified).toEqual([first.address]);
  broker.failures.clear();
  await runtime.refreshSessions();
  await until(() => broker.lastEventIds.length === 2);
  expect(runtime.token()).not.toBeNull();
  expect(broker.verified).toEqual([first.address, first.address]);
});

test('refresh while locked removes a refused token without signing in until unlock', async () => {
  await runtime.refreshSessions();
  runtime.lock();
  broker.failures.set('/sessions', 401);
  await runtime.refreshSessions();
  expect(runtime.token()).toBeNull();
  broker.failures.clear();
  await runtime.refreshSessions();
  expect(runtime.token()).toBeNull();
  expect(broker.verified).toEqual([first.address]);
  runtime.update(wallet);
  await until(() => broker.verified.length === 2 && runtime.token() !== null);
});

test('refresh authenticates only the active account after another held account token is refused', async () => {
  wallet = { ...wallet, activeAccount: second };
  runtime.update(wallet);
  await until(() => Boolean(broker.streams.get(second.address)?.size));
  await runtime.refreshSessions();
  broker.failures.set('/sessions', 401);
  await runtime.refreshSessions(first.id);
  expect(runtime.token(first.id)).toBeNull();
  expect(runtime.token(second.id)).not.toBeNull();
  broker.failures.clear();
  await runtime.refreshSessions(first.id);
  await runtime.refreshSessions();
  expect(runtime.token(first.id)).toBeNull();
  expect(broker.verified).toEqual([first.address, second.address]);
  wallet = { ...wallet, activeAccount: first };
  runtime.update(wallet);
  await until(() => broker.verified.length === 3 && runtime.token(first.id) !== null);
});

test.each(['pair', 'revoke', 'revokeAll'] as const)(
  'a refused token from %s is removed and the refusal reaches the caller',
  async (operation) => {
    await runtime.refreshSessions();
    const path =
      operation === 'pair'
        ? '/pairings'
        : operation === 'revoke'
          ? '/sessions/topic-one'
          : '/sessions';
    broker.failures.set(path, 401);
    const action =
      operation === 'pair'
        ? runtime.pair({ uri: 'wc:topic@2?relay-protocol=irn&symKey=example', source: 'paste' })
        : operation === 'revoke'
          ? runtime.revoke(first.id, 'topic-one')
          : runtime.revokeAll();
    await expect(action).rejects.toMatchObject({ status: 401 });
    expect(runtime.token()).toBeNull();
    expect(runtime.getSnapshot()).toMatchObject({ accounts: [], error: true });
    expect(broker.verified).toEqual([first.address]);
  }
);

test('a refused response token removes the sign-in without repeating the approved signature', async () => {
  await runtime.refreshSessions();
  broker.failures.set('/requests/request-one/respond', 401);
  broker.emit(first.address, 'request', request());
  await until(() => prompts.length === 1);
  prompts[0].answer(true);
  await until(() => runtime.token() === null);
  expect(runtime.getSnapshot()).toMatchObject({ accounts: [], error: true });
  expect(writes).toEqual(['personal_sign']);
  expect(broker.verified).toEqual([first.address]);
});

test('a temporary session-read failure keeps the live token and needs no new signature', async () => {
  await runtime.refreshSessions();
  const token = runtime.token();
  broker.failures.set('/sessions', 503);
  await runtime.refreshSessions();
  expect(runtime.token()).toBe(token);
  expect(runtime.getSnapshot().accounts).toHaveLength(1);
  expect(runtime.getSnapshot().error).toBe(true);
  broker.failures.clear();
  await runtime.refreshSessions();
  expect(runtime.getSnapshot().accounts[0].sessions[0].topic).toBe('topic-one');
  expect(broker.verified).toEqual([first.address]);
});

test('adapts token-based connections and proposal metadata through the core client', async () => {
  runtime.stop();
  let port!: TokenConnectClient;
  runtime = createConnectRuntime({
    baseUrl: broker.baseUrl,
    approval,
    target: window,
    createClient(options) {
      const core = createConnectClient(options);
      const addresses = new Map<string, string>();
      const address = (token: string) => {
        const value = addresses.get(token);
        if (!value) throw new Error('Unknown connection token.');
        return value;
      };
      port = {
        setActiveAccount: core.setActiveAccount,
        authenticate: vi.fn(async (value) => {
          const identity = await core.signIn(value);
          addresses.set(identity.token, identity.address);
          return identity;
        }),
        events: vi.fn((token, listener, signal) =>
          core.subscribe((event) => {
            if (event.type === 'proposal') {
              const { pairing_id, chains, events, peer, ...data } = event.data;
              listener({ type: 'proposal', data: {
                ...data, peer: { name: peer.name, url: peer.url },
              } });
            } else listener(event);
          }, { address: address(token), signal }).done
        ),
        pair: vi.fn((token, pairing) => core.pair(pairing, address(token))),
        approve: vi.fn(async (token, id, selection) => {
          expect(selection.accounts).toEqual([`eip155:125:${address(token)}`]);
          return { session: await core.approve(id, selection, address(token)) };
        }),
        reject: vi.fn((token, id, reason) => core.reject(id, reason, address(token))),
        respond: vi.fn((token, id, answer) => core.respond(id, answer, address(token))),
        sessions: vi.fn(async (token) => ({ sessions: await core.sessions(address(token)) })),
        revoke: vi.fn((token, topic) => topic === undefined
          ? core.revokeAll(address(token)) : core.revoke(topic, address(token))),
      };
      return port;
    },
  });
  runtime.update(wallet);
  runtime.start();
  await until(() => broker.lastEventIds.length === 2);
  await runtime.refreshSessions();
  const token = runtime.token(first.id)!;
  expect(port.sessions).toHaveBeenCalledWith(token);
  expect(runtime.getSnapshot().accounts[0].sessions[0].topic).toBe('topic-one');
  broker.emit(first.address, 'proposal', proposal());
  await until(() => prompts.length === 1);
  expect(prompts[0].prompt).toMatchObject({
    kind: 'proposal', proposal: { peer: { name: 'Example' }, origin_status: 'attested' },
  });
  expect(broker.approvals).toEqual([]);
  prompts[0].answer([first.id]);
  await until(() => broker.approvals.length === 1);
  expect(broker.approvals[0]).toEqual({
    accounts: [`eip155:125:${first.address}`], methods: CONNECT_METHODS, events: [],
  });
  broker.emit(first.address, 'proposal', proposal({ id: 'proposal-two' }));
  await until(() => prompts.length === 2);
  prompts[1].answer(false);
  await until(() => broker.rejections.includes('proposal-two'));
  expect(port.reject).toHaveBeenCalledWith(token, 'proposal-two');
  broker.emit(first.address, 'request', request());
  await until(() => prompts.length === 3);
  expect(writes).toEqual([]);
  prompts[2].answer(true);
  await until(() => broker.answers.has('request-one'));
  expect(port.respond).toHaveBeenCalledWith(token, 'request-one', { result: expect.any(String) });
  broker.emit(first.address, 'request', request('personal_sign', { id: 'request-two' }));
  await until(() => prompts.length === 4);
  runtime.lock();
  await until(() => broker.answers.has('request-two'));
  expect(port.respond).toHaveBeenCalledWith(token, 'request-two', {
    error: { code: 4001, message: 'Request rejected.' },
  });
  expect(writes).toEqual(['personal_sign']);
  runtime.update(wallet);
  expect(port.authenticate).toHaveBeenCalledOnce();
  const pairing = { uri: 'wc:topic@2?relay-protocol=irn&symKey=example', source: 'paste' as const };
  await runtime.pair(pairing);
  expect(port.pair).toHaveBeenCalledWith(token, pairing);
  expect(broker.pairings).toEqual([pairing]);
  await runtime.revoke(first.id, 'topic-one');
  await runtime.revokeAll();
  expect(port.revoke).toHaveBeenCalledWith(token, 'topic-one');
  expect(port.revoke).toHaveBeenCalledWith(token);
  expect(broker.revoked).toEqual(['/sessions/topic-one', '/sessions']);
  const signal = vi.mocked(port.events).mock.calls[0][2];
  expect(signal.aborted).toBe(false);
  runtime.stop();
  expect(signal.aborted).toBe(true);
});

test('a failed response delivery is retried when the stream deduplicates replay without another signature', async () => {
  broker.failResponseOnce = true;
  broker.emit(first.address, 'request', request(), '42');
  await until(() => prompts.length === 1);
  prompts[0].answer(true);
  await until(() => runtime.getSnapshot().error);
  expect(broker.answers.size).toBe(0);
  broker.emit(first.address, 'request', request(), '42');
  await until(() => broker.answers.size === 1);
  expect(prompts).toHaveLength(1);
  expect(writes).toEqual(['personal_sign']);
});

test('lock answers a request even while the signer is waiting for its own confirmation', async () => {
  let release!: (signature: Hex) => void;
  wallet = {
    ...wallet,
    signMessage: () =>
      new Promise<Hex>((resolve) => {
        release = resolve;
      }),
  };
  runtime.update(wallet);
  broker.emit(first.address, 'request', request());
  await until(() => prompts.length === 1);
  prompts[0].answer(true);
  await until(() => Boolean(release));
  runtime.update({ ...wallet, status: 'locked' });
  await until(() => broker.answers.size === 1);
  expect(broker.answers.get('request-one')).toMatchObject({ error: { code: 4001 } });
  release('0x1234');
  await tick();
  expect(broker.answers.get('request-one')).toMatchObject({ error: { code: 4001 } });
});

test('a pairing arriving during sign-in waits for that account token', async () => {
  runtime.stop();
  prompts = [];
  runtime = createConnectRuntime({ baseUrl: broker.baseUrl, approval, target: window });
  runtime.update(wallet);
  runtime.start();
  const detail = { uri: 'wc:topic@2?relay-protocol=irn&symKey=example', source: 'deeplink' };
  window.dispatchEvent(new CustomEvent('paxeer:pairing-uri', { detail }));
  await until(() => broker.pairings.length === 1);
  expect(broker.pairings[0]).toEqual(detail);
});

test('expired tokens are replaced only while their account is active', async () => {
  runtime.stop();
  broker.tokenLifetime = 150;
  runtime = createConnectRuntime({ baseUrl: broker.baseUrl, approval, target: window });
  runtime.update(wallet);
  runtime.start();
  await until(() => broker.verified.length === 2);
  await until(() => runtime.token(first.id) !== null);
  runtime.update({ ...wallet, status: 'locked' });
  await until(() => runtime.token(first.id) === null);
  expect(broker.verified).toHaveLength(2);
  broker.tokenLifetime = 12 * 60 * 60_000;
  runtime.update(wallet);
  await until(() => broker.verified.length === 3 && runtime.token(first.id) !== null);
});

test('connect_runtime_injects_no_provider', async () => {
  const open = vi.spyOn(window, 'open');
  expect(Reflect.get(window, 'ethereum')).toBeUndefined();
  broker.emit(first.address, 'proposal', proposal());
  await until(() => prompts.length === 1);
  prompts[0].answer([first.id]);
  await until(() => broker.approvals.length === 1);
  broker.emit(first.address, 'request', request());
  await until(() => prompts.length === 2);
  prompts[1].answer(true);
  await until(() => broker.answers.size === 1);
  expect(Reflect.get(window, 'ethereum')).toBeUndefined();
  expect(open).not.toHaveBeenCalled();
  expect(document.querySelectorAll('iframe, frame')).toHaveLength(0);
});
