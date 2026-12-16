import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { privateKeyToAccount } from 'viem/accounts';
import { toHex } from 'viem';
import {
  createGatewayProvider,
  createOwnerClient,
  GATEWAY_CODES,
  GatewayProviderError,
} from '../src/gateway-provider.js';

const account = privateKeyToAccount(`0x${'01'.repeat(32)}`);
const hash = `0x${'ab'.repeat(32)}`;
const tx = { from: account.address, to: account.address, value: '0x2a' };
const typedData = {
  domain: { name: 'Wallet', version: '1', chainId: 125 },
  types: { Note: [{ name: 'text', type: 'string' }] },
  primaryType: 'Note',
  message: { text: 'Approve this note' },
} as const;
let server: Server;
let base: string;
let sendStatus = 200;
let sendBody: unknown;
let chainId = 125;
let meStatus = 200;
let capabilities: string[];
let healthStatus = 200;
let signingRefusal: { status: number; body: unknown } | undefined;
let token: string | null;
const requests: {
  path: string;
  method: string;
  key?: string;
  bearer?: string;
  body: any;
}[] = [];

beforeAll(async () => {
  server = createServer(async (req, res) => {
    let text = '';
    for await (const chunk of req) text += chunk;
    const body = text ? JSON.parse(text) : undefined;
    const path = req.url!;
    requests.push({
      path,
      method: req.method!,
      body,
      key: req.headers['idempotency-key'] as string | undefined,
      bearer: req.headers.authorization,
    });
    let status = 200;
    let answer: unknown;
    if (path === '/healthz') {
      status = healthStatus;
      answer = { ok: true, capabilities };
    } else if (path === '/v1/wallet/me') {
      status = meStatus;
      answer =
        status === 401
          ? { error: 'unauthorized' }
          : status === 404
            ? { error: 'no_wallet' }
            : {
                wallet: {
                  address: account.address,
                  chain_id: chainId,
                  binding_state: 'bound',
                },
                chain: {
                  id: chainId,
                  rpc_url: `${base}/rpc`,
                  explorer_url: null,
                },
              };
    } else if (path === '/v1/wallet/provision') {
      answer = {
        wallet: {
          address: account.address,
          chain_id: chainId,
          binding_state: 'bound',
        },
      };
      meStatus = 200;
    } else if (path === '/v1/wallet/send') {
      status = sendStatus;
      answer = sendBody;
    } else if (signingRefusal && path.startsWith('/v1/wallet/sign-')) {
      status = signingRefusal.status;
      answer = signingRefusal.body;
    } else if (path === '/v1/wallet/sign-message') {
      answer = {
        address: account.address,
        signature: await account.signMessage({ message: body.message }),
      };
    } else if (path === '/v1/wallet/sign-typed-data') {
      answer = {
        address: account.address,
        signature: await account.signTypedData(body.typedData),
      };
    } else if (path === '/rpc') {
      answer = { jsonrpc: '2.0', id: body.id, result: '0x2a' };
    } else if (path === '/v1/agents') {
      answer = { agents: [] };
    } else {
      status = 404;
      answer = { error: 'not_found' };
    }
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(answer));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  server.closeAllConnections();
  await new Promise<void>((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve())),
  );
});

beforeEach(() => {
  requests.length = 0;
  sendStatus = 200;
  sendBody = { tx_hash: hash, address: account.address, chain_id: 125 };
  meStatus = 200;
  chainId = 125;
  capabilities = ['idempotency-key', 'send-outcome'];
  healthStatus = 200;
  signingRefusal = undefined;
  token = 'local-session';
});

function provider(
  confirm: Parameters<typeof createGatewayProvider>[0]['confirm'] = () => true,
) {
  return createGatewayProvider({
    gatewayUrl: base,
    chainId: 125,
    getAccessToken: async () => token,
    confirm,
  });
}

async function connected(confirm?: Parameters<typeof provider>[0]) {
  const wallet = provider(confirm);
  expect(await wallet.request({ method: 'eth_requestAccounts' })).toEqual([
    account.address,
  ]);
  return wallet;
}

describe('gateway provider', () => {
  it.each([
    { ...tx, to: 'invalid' },
    { ...tx, value: '-1' },
    { ...tx, chainId: 1 },
  ])(
    'does not discover capabilities or send an invalid transaction: %j',
    async (invalid) => {
      const wallet = await connected();
      await expect(
        wallet.request({ method: 'eth_sendTransaction', params: [invalid] }),
      ).rejects.toThrow();
      expect(requests.map((request) => request.path)).toEqual(['/v1/wallet/me']);
    },
  );

  it.each([
    {
      method: 'personal_sign',
      params: [toHex('Hello'), account.address],
      path: '/v1/wallet/sign-message',
    },
    {
      method: 'eth_signTypedData_v4',
      params: [account.address, JSON.stringify(typedData)],
      path: '/v1/wallet/sign-typed-data',
    },
    { method: 'eth_sendTransaction', params: [tx], path: '/v1/wallet/send' },
  ])(
    'preserves custody replication refusals for $method without retrying',
    async ({ method, params, path }) => {
      const wallet = await connected();
      signingRefusal = {
        status: 503,
        body: { error: 'custody_authority_unavailable', replication_pending: true },
      };
      sendStatus = signingRefusal.status;
      sendBody = signingRefusal.body;
      const failure = wallet.request({ method, params });
      await expect(failure).rejects.toBeInstanceOf(GatewayProviderError);
      await expect(failure).rejects.toMatchObject({
        code: 'custody_authority_unavailable',
        status: 503,
        retryable: true,
        replication_pending: true,
        message: 'The wallet service could not complete this request.',
      });
      await expect(failure).rejects.not.toHaveProperty('body');
      expect(GATEWAY_CODES).toContain('custody_authority_unavailable');
      expect(requests.filter((request) => request.path === path)).toHaveLength(1);
    },
  );

  it('discovers the account and RPC, confirms and signs through the supplied session', async () => {
    const confirmations: string[] = [];
    const wallet = await connected(({ method }) => {
      confirmations.push(method);
      return true;
    });
    expect(await wallet.request({ method: 'eth_accounts' })).toEqual([account.address]);
    expect(await wallet.request({ method: 'eth_chainId' })).toBe('0x7d');
    expect(
      await wallet.request({
        method: 'eth_getBalance',
        params: [account.address, 'latest'],
      }),
    ).toBe('0x2a');
    expect(
      await wallet.request({
        method: 'personal_sign',
        params: [toHex('Hello'), account.address],
      }),
    ).toBe(await account.signMessage({ message: 'Hello' }));
    expect(
      await wallet.request({
        method: 'eth_signTypedData_v4',
        params: [account.address, JSON.stringify(typedData)],
      }),
    ).toBe(await account.signTypedData(typedData));
    for (let i = 0; i < 2; i++)
      expect(await wallet.request({ method: 'eth_sendTransaction', params: [tx] })).toBe(
        hash,
      );
    const sends = requests.filter((request) => request.path.endsWith('/send'));
    expect(sends).toHaveLength(2);
    expect(sends[0]!.body).toEqual({
      tx: { chainId: 125, to: account.address, value: '42' },
    });
    for (const send of sends) expect(send.key).toMatch(/^[A-Za-z0-9._:-]{1,128}$/);
    expect(sends[0]!.key).not.toBe(sends[1]!.key);
    expect(
      requests
        .filter((r) => r.path !== '/rpc')
        .every((r) => r.bearer === 'Bearer local-session'),
    ).toBe(true);
    expect(requests.find((r) => r.path === '/rpc')!.bearer).toBeUndefined();
    expect(confirmations).toEqual([
      'personal_sign',
      'eth_signTypedData_v4',
      'eth_sendTransaction',
      'eth_sendTransaction',
    ]);
  });

  it('discovers the RPC for a read before requesting accounts explicitly', async () => {
    expect(await provider().request({ method: 'eth_blockNumber' })).toBe('0x2a');
    expect(requests.map((r) => r.path)).toEqual(['/v1/wallet/me', '/rpc']);
  });

  it('supports an injected fetch and owner operations with a fresh token getter', async () => {
    const urls: string[] = [];
    const wallet = createGatewayProvider({
      gatewayUrl: base,
      chainId: 125,
      getAccessToken: async () => token,
      confirm: () => true,
      fetch: async (input, init) => {
        urls.push(String(input));
        return fetch(input, init);
      },
    });
    await wallet.request({ method: 'eth_requestAccounts' });
    expect(urls).toEqual([`${base}/v1/wallet/me`]);
    const owner = createOwnerClient({
      gatewayUrl: base,
      getAccessToken: async () => token,
    });
    expect(await owner.list()).toEqual({ agents: [] });
    token = 'renewed-local-session';
    expect(await owner.list()).toEqual({ agents: [] });
    expect(requests.at(-1)!.bearer).toBe('Bearer renewed-local-session');
  });

  it('refuses a different chain, cancelled confirmation and a changed signing session', async () => {
    chainId = 1;
    await expect(
      provider().request({ method: 'eth_requestAccounts' }),
    ).rejects.toMatchObject({ code: 4901 });
    chainId = 125;
    const cancelled = await connected(() => false);
    await expect(
      cancelled.request({ method: 'eth_sendTransaction', params: [tx] }),
    ).rejects.toMatchObject({ code: 4001 });
    const changed = await connected(() => {
      token = 'another-session';
      return true;
    });
    await expect(
      changed.request({ method: 'eth_sendTransaction', params: [tx] }),
    ).rejects.toMatchObject({ code: 4100 });
    expect(requests.filter((r) => r.path.endsWith('/send'))).toHaveLength(0);
    expect(requests.filter((r) => r.path === '/healthz')).toHaveLength(0);
  });

  it('reports absent and rejected bearer tokens without retrying', async () => {
    token = null;
    await expect(
      provider().request({ method: 'eth_requestAccounts' }),
    ).rejects.toMatchObject({
      code: 'unauthorized',
      status: 401,
      retryable: true,
    });
    expect(requests).toHaveLength(0);
    token = 'rejected-local-session';
    meStatus = 401;
    await expect(
      provider().request({ method: 'eth_requestAccounts' }),
    ).rejects.toBeInstanceOf(GatewayProviderError);
    expect(requests).toHaveLength(1);
  });

  const refusals = [
    ...['TX_VALUE_CAP', 'DAILY_VALUE_CAP', 'RATE_LIMIT', 'WALLET_DISABLED'].map(
      (code) => [code, 403, false],
    ),
    ...[
      'nonce_conflict',
      'nonce_gap',
      'nonce_gap_pending',
      'nonce_below_latest',
      'nonce_outstanding',
      'nonce_used',
      'nonce_unresolved',
      'send_in_progress',
    ].map((code) => [code, 409, false]),
    ...['simulation_failed', 'send_rejected', 'insufficient_funds'].map((code) => [
      code,
      422,
      false,
    ]),
    ...['rate_limited', 'rate_limited_client', 'rate_limited_account'].map((code) => [
      code,
      429,
      true,
    ]),
    ...[
      'send_failed',
      'broadcast_failed',
      'sign_failed',
      'rpc_unavailable',
      'policy_unavailable',
      'POLICY_UNAVAILABLE',
    ].map((code) => [code, 503, true]),
    ...[
      'sequencer_receipt_unavailable',
      'outcome_unknown',
      'broadcast_outcome_unknown',
      'signing_unknown',
      'held',
    ].map((code) => [code, 503, false]),
  ] as [string, number, boolean][];

  it.each(refusals)(
    'maps %s into a typed refusal with the actual HTTP status',
    async (code, status, retryable) => {
      const wallet = await connected();
      sendStatus = status;
      sendBody = {
        error: code,
        message: 'Do not expose an arbitrary gateway message.',
      };
      const failure = wallet.request({
        method: 'eth_sendTransaction',
        params: [tx],
      });
      await expect(failure).rejects.toBeInstanceOf(GatewayProviderError);
      const mapped =
        {
          nonce_conflict: 'nonce_gap_pending',
          nonce_unresolved: 'nonce_gap_pending',
          nonce_below_latest: 'nonce_used',
          nonce_outstanding: 'send_in_progress',
          send_rejected: 'send_failed',
          policy_unavailable: 'POLICY_UNAVAILABLE',
        }[code] ?? code;
      await expect(failure).rejects.toMatchObject({ code: mapped, status, retryable });
      await expect(failure).rejects.not.toThrow('arbitrary gateway message');
      expect(requests.filter((r) => r.path.endsWith('/send'))).toHaveLength(1);
    },
  );

  it('preserves revert reasons and safely maps unknown codes', async () => {
    const wallet = await connected();
    sendStatus = 400;
    sendBody = {
      code: 'simulation_failed',
      revert_reason: 'Insufficient balance',
    };
    await expect(
      wallet.request({ method: 'eth_sendTransaction', params: [tx] }),
    ).rejects.toThrow('Insufficient balance');
    sendBody = {
      code: 'new_code',
      message: 'Private diagnostic',
      body: 'Private body',
    };
    const failure = wallet.request({
      method: 'eth_sendTransaction',
      params: [tx],
    });
    await expect(failure).rejects.toMatchObject({
      code: 'gateway_error',
      status: 400,
      retryable: false,
      message: 'The wallet service refused this request.',
    });
    await expect(failure).rejects.not.toHaveProperty('body');
  });

  it('reuses the key on an explicitly retried refusal', async () => {
    const wallet = await connected();
    sendStatus = 503;
    sendBody = { code: 'send_failed' };
    for (let i = 0; i < 2; i++)
      await expect(
        wallet.request({ method: 'eth_sendTransaction', params: [tx] }),
      ).rejects.toMatchObject({ code: 'send_failed' });
    const sends = requests.filter((r) => r.path.endsWith('/send'));
    expect(sends).toHaveLength(2);
    expect(sends[0]!.key).toBe(sends[1]!.key);
  });

  it.each([
    'sequencer_receipt_unavailable',
    'outcome_unknown',
    'broadcast_outcome_unknown',
    'signing_unknown',
    'held',
  ])(
    'returns %s as pending and never resends it, including concurrent callers',
    async (code) => {
      const wallet = await connected();
      sendStatus = 202;
      sendBody = {
        ...(code === 'held' ? { status: code } : { error: code }),
        must_not_resubmit: true,
        tx_hash: hash,
        outcome_url: '/v1/wallet/send/outcome',
      };
      const request = { method: 'eth_sendTransaction', params: [tx] };
      const answers = await Promise.all([
        wallet.request(request),
        wallet.request(request),
      ]);
      answers.push(await wallet.request(request));
      for (const answer of answers)
        expect(answer).toEqual({
          status: 'pending',
          code,
          retryable: false,
          must_not_resubmit: true,
          tx_hash: hash,
          outcome_url: '/v1/wallet/send/outcome',
        });
      expect(requests.filter((r) => r.path.endsWith('/send'))).toHaveLength(1);
    },
  );

  it('accepts a minimal 202 without requiring a hash or polling the RPC', async () => {
    const wallet = await connected();
    sendStatus = 202;
    sendBody = { error: 'sequencer_receipt_unavailable' };
    expect(
      await wallet.request({
        method: 'paxeer_sendTransactionReceipted',
        params: [tx],
      }),
    ).toEqual({
      status: 'pending',
      code: 'sequencer_receipt_unavailable',
      retryable: false,
      must_not_resubmit: true,
    });
    expect(requests.map((r) => r.path)).toEqual([
      '/v1/wallet/me',
      '/healthz',
      '/v1/wallet/send',
    ]);
  });

  it.each(['refresh', 'disconnect', 'invalidate'])(
    'retains a pending send across %s',
    async (change) => {
      const wallet = await connected();
      sendStatus = 202;
      sendBody = { code: 'outcome_unknown', must_not_resubmit: true };
      const request = { method: 'eth_sendTransaction', params: [tx] };
      const pending = await wallet.request(request);
      if (change === 'refresh') token = 'renewed-local-session';
      if (change === 'disconnect') wallet.disconnect();
      if (change === 'invalidate') wallet.invalidateCapsSession();
      await wallet.request({ method: 'eth_requestAccounts' });
      expect(await wallet.request(request)).toEqual(pending);
      expect(requests.filter((r) => r.path.endsWith('/send'))).toHaveLength(1);
    },
  );

  it('never resubmits an explicit must-not-resubmit answer outside HTTP 202', async () => {
    const wallet = await connected();
    sendStatus = 503;
    sendBody = { code: 'outcome_unknown', must_not_resubmit: true };
    const request = { method: 'eth_sendTransaction', params: [tx] };
    for (let i = 0; i < 2; i++) {
      expect(await wallet.request(request)).toMatchObject({
        status: 'pending',
        must_not_resubmit: true,
      });
    }
    expect(requests.filter((r) => r.path.endsWith('/send'))).toHaveLength(1);
  });

  it('rejects a provisioned wallet on a different chain before exposing an account', async () => {
    meStatus = 404;
    chainId = 1;
    const wallet = provider();
    await expect(wallet.request({ method: 'eth_requestAccounts' })).rejects.toMatchObject(
      { code: 4901 },
    );
    expect(await wallet.request({ method: 'eth_accounts' })).toEqual([]);
    expect(await wallet.request({ method: 'eth_chainId' })).toBe('0x7d');
  });

  it('discovers the RPC on the first read after provisioning', async () => {
    meStatus = 404;
    expect(await provider().request({ method: 'eth_blockNumber' })).toBe('0x2a');
    expect(requests.map((r) => r.path)).toEqual([
      '/v1/wallet/me',
      '/v1/wallet/provision',
      '/v1/wallet/me',
      '/rpc',
    ]);
  });
});
