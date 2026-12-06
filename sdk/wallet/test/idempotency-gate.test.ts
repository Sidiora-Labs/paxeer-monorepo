import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createGatewayProvider, GatewayProviderError } from '../src/gateway-provider.js';
import { PaxeerProvider } from '../src/provider.js';
import { GatewayRefusalError, NonceUsedError } from '../src/errors.js';

const address = `0x${'12'.repeat(20)}`;
const hash = `0x${'ab'.repeat(32)}`;
const tx = { from: address, to: address, value: '0x1' };
const request = { method: 'eth_sendTransaction', params: [tx] };
const capabilities = ['idempotency-key', 'send-outcome'];

type Seen = {
  path: string;
  method: string;
  key?: string;
  bearer?: string;
  body: unknown;
};
class TestGateway {
  server!: Server;
  url = '';
  seen: Seen[] = [];
  healthStatus = 200;
  health: unknown;
  sendStatus = 200;
  sendBody: unknown;
  healthAction?: () => void;

  constructor(readonly modern: boolean) {
    this.reset();
  }

  reset() {
    this.seen = [];
    this.healthStatus = 200;
    this.health = this.modern ? { ok: true, capabilities } : { ok: true };
    this.sendStatus = 200;
    this.sendBody = { tx_hash: hash, address, chain_id: 125 };
    this.healthAction = undefined;
  }

  async start() {
    this.server = createServer(async (req, res) => {
      let raw = '';
      for await (const chunk of req) raw += chunk;
      const path = req.url!;
      this.seen.push({
        path,
        method: req.method!,
        body: raw ? JSON.parse(raw) : undefined,
        key: req.headers['idempotency-key'] as string | undefined,
        bearer: req.headers.authorization,
      });
      let status = 200;
      let body: unknown;
      if (path === '/healthz') {
        this.healthAction?.();
        status = this.healthStatus;
        body = this.health;
      } else if (path === '/v1/wallet/me') {
        body = {
          wallet: { address, chain_id: 125, binding_state: 'bound' },
          chain: { id: 125, rpc_url: `${this.url}/rpc`, explorer_url: null },
        };
      } else if (path === '/v1/wallet/send') {
        status = this.sendStatus;
        body = this.sendBody;
      } else {
        status = 404;
        body = { error: 'not_found' };
      }
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(body));
    });
    await new Promise<void>((resolve) => this.server.listen(0, '127.0.0.1', resolve));
    this.url = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }

  async close() {
    this.server.closeAllConnections();
    await new Promise<void>((resolve, reject) =>
      this.server.close((error) => (error ? reject(error) : resolve())),
    );
  }

  paths() {
    return this.seen.map(({ path }) => path);
  }
  sends() {
    return this.seen.filter(({ path }) => path === '/v1/wallet/send');
  }
}

const modern = new TestGateway(true);
const deployed = new TestGateway(false);
beforeAll(async () => {
  await Promise.all([modern.start(), deployed.start()]);
});
afterAll(async () => {
  await Promise.all([modern.close(), deployed.close()]);
});
beforeEach(() => {
  modern.reset();
  deployed.reset();
});

async function connected(gateway: TestGateway, base = false) {
  const wallet = base
    ? new PaxeerProvider({
        gatewayUrl: gateway.url,
        rpcUrl: `${gateway.url}/rpc`,
        token: () => 'test-session',
      })
    : createGatewayProvider({
        gatewayUrl: gateway.url,
        chainId: 125,
        getAccessToken: async () => 'test-session',
        confirm: () => true,
      });
  expect(await wallet.request({ method: 'eth_requestAccounts' })).toEqual([address]);
  expect(gateway.paths().at(-1)).toBe('/v1/wallet/me');
  return wallet;
}

describe.each([false, true])('capabilities with base provider = %s', (base) => {
  it.each([modern, deployed])(
    'discovers once per provider and gates send headers (modern = $modern)',
    async (gateway) => {
      const wallet = await connected(gateway, base);
      expect(gateway.paths()).toEqual(['/v1/wallet/me']);
      for (let i = 0; i < 2; i++) expect(await wallet.request(request)).toBe(hash);
      expect(gateway.paths()).toEqual([
        '/v1/wallet/me',
        '/healthz',
        '/v1/wallet/send',
        '/v1/wallet/send',
      ]);
      const sends = gateway.sends();
      expect(sends.map(({ body }) => body)).toEqual([
        { tx: { chainId: 125, to: address, value: '1' } },
        { tx: { chainId: 125, to: address, value: '1' } },
      ]);
      expect(gateway.seen.every(({ bearer }) => bearer === 'Bearer test-session')).toBe(
        true,
      );
      if (gateway.modern) {
        sends.forEach(({ key }) => expect(key).toMatch(/^[A-Za-z0-9._:-]{1,128}$/));
        expect(sends[0]!.key).not.toBe(sends[1]!.key);
      } else sends.forEach(({ key }) => expect(key).toBeUndefined());
      await (await connected(gateway, base)).request(request);
      expect(gateway.paths().filter((path) => path === '/healthz')).toHaveLength(2);
    },
  );

  it('does not discover capabilities for locally invalid sends', async () => {
    const wallet = await connected(modern, base);
    for (const invalid of [
      { to: 'invalid' },
      { value: '-1' },
      { from: `0x${'34'.repeat(20)}` },
      { chainId: 1 },
    ]) {
      await expect(
        wallet.request({ ...request, params: [invalid] }),
      ).rejects.toBeInstanceOf(Error);
    }
    expect(modern.paths()).toEqual(['/v1/wallet/me']);
  });

  it('shares discovery across concurrent sends', async () => {
    const wallet = await connected(modern, base);
    expect(
      await Promise.all([
        wallet.request(request),
        wallet.request({ ...request, params: [{ ...tx, value: '0x2' }] }),
      ]),
    ).toEqual([hash, hash]);
    expect(modern.paths().filter((path) => path === '/healthz')).toHaveLength(1);
    expect(modern.sends()).toHaveLength(2);
  });

  it('refreshes capabilities after a send refusal and preserves its key', async () => {
    const wallet = await connected(modern, base);
    modern.sendStatus = 503;
    modern.sendBody = { error: 'POLICY_UNAVAILABLE' };
    await expect(wallet.request(request)).rejects.toMatchObject({
      status: 503,
      retryable: true,
    });
    const first = modern.sends()[0]!.key;
    await expect(wallet.request(request)).rejects.toMatchObject({ status: 503 });
    expect(modern.sends()[1]!.key).toBe(first);
    modern.health = { ok: true };
    await expect(wallet.request(request)).rejects.toMatchObject({ status: 503 });
    expect(modern.sends()[2]!.key).toBeUndefined();
    expect(modern.paths().filter((path) => path === '/healthz')).toHaveLength(3);
  });

  it.each([503, 404])(
    'fails closed on health HTTP %s and retries discovery next send',
    async (status) => {
      const wallet = await connected(modern, base);
      modern.healthStatus = status;
      expect(await wallet.request(request)).toBe(hash);
      expect(modern.sends()[0]!.key).toBeUndefined();
      modern.healthStatus = 200;
      expect(await wallet.request(request)).toBe(hash);
      expect(modern.sends()[1]!.key).toMatch(/^[A-Za-z0-9._:-]{1,128}$/);
      expect(modern.paths().filter((path) => path === '/healthz')).toHaveLength(2);
    },
  );
});

it('rechecks the signing session after health discovery', async () => {
  let token = 'first-session';
  const wallet = createGatewayProvider({
    gatewayUrl: modern.url,
    chainId: 125,
    getAccessToken: async () => token,
    confirm: () => true,
  });
  await wallet.request({ method: 'eth_requestAccounts' });
  modern.healthAction = () => {
    token = 'second-session';
  };
  await expect(wallet.request(request)).rejects.toMatchObject({ code: 4100 });
  expect(modern.paths()).toEqual(['/v1/wallet/me', '/healthz']);
});

it.each([
  { listed: ['idempotency-key'], key: true, outcome: false },
  { listed: ['send-outcome'], key: false, outcome: true },
  { listed: ['Idempotency-Key', 'SEND-OUTCOME'], key: false, outcome: false },
  { listed: [], key: false, outcome: false },
])('gates each capability independently: $listed', async ({ listed, key, outcome }) => {
  modern.health = { capabilities: listed };
  modern.sendStatus = 202;
  modern.sendBody = {
    error: 'outcome_unknown',
    tx_hash: hash,
    must_not_resubmit: true,
    outcome_url: `/v1/wallet/send/${hash}`,
  };
  const result = await (await connected(modern)).request(request);
  expect(Boolean(modern.sends()[0]!.key)).toBe(key);
  expect(result).toEqual({
    status: 'pending',
    code: 'outcome_unknown',
    retryable: false,
    must_not_resubmit: true,
    tx_hash: hash,
    ...(outcome ? { outcome_url: `/v1/wallet/send/${hash}` } : {}),
  });
});

describe.each([modern, deployed])('C2 with modern = $modern', (gateway) => {
  const refusals: [string, string, number, boolean][] = [
    ['unauthorized', 'unauthorized', 401, true],
    ...['TX_VALUE_CAP', 'DAILY_VALUE_CAP', 'RATE_LIMIT', 'WALLET_DISABLED'].map(
      (code): [string, string, number, boolean] => [code, code, 403, false],
    ),
    ['POLICY_UNAVAILABLE', 'POLICY_UNAVAILABLE', 503, true],
    ['rate_limited', 'rate_limited', 429, true],
    ['nonce_gap', 'nonce_gap', 409, false],
    ['nonce_used', 'nonce_below_latest', 409, false],
    ['nonce_gap_pending', 'nonce_conflict', 409, false],
    ['nonce_gap_pending', 'nonce_unresolved', 503, false],
    ['send_in_progress', 'nonce_outstanding', 409, false],
    ['send_in_progress', 'send_in_progress', 409, false],
    ['insufficient_funds', 'insufficient_funds', 422, false],
    ['simulation_failed', 'simulation_failed', 422, false],
    ['send_failed', 'send_rejected', 422, false],
    ['sign_failed', 'sign_failed', 503, true],
  ];
  describe.each([false, true])('base provider = %s', (base) => {
    it.each(refusals)('maps %s / %s (%s)', async (code, legacy, status, retryable) => {
      const wallet = await connected(gateway, base);
      gateway.sendStatus = status;
      gateway.sendBody = {
        error: gateway.modern ? code : legacy,
        ...(gateway.modern ? { legacy_code: legacy } : {}),
        message: 'Private diagnostic',
        expected_nonce: 12,
        supplied_nonce: 13,
        scope: 'account',
        retry_after_seconds: 10,
        ...(code === 'sign_failed' ? { replication_pending: true } : {}),
      };
      const failure = wallet.request(request);
      await expect(failure).rejects.toBeInstanceOf(
        base ? GatewayRefusalError : GatewayProviderError,
      );
      await expect(failure).rejects.toMatchObject({
        [base ? 'reason' : 'code']: code,
        status,
        retryable,
      });
      if (base)
        await expect(failure).rejects.toHaveProperty('message', 'Private diagnostic');
      else await expect(failure).rejects.not.toThrow('Private diagnostic');
      if (base && code === 'nonce_used')
        await expect(failure).rejects.toBeInstanceOf(NonceUsedError);
      expect(gateway.sends()).toHaveLength(1);
    });
  });

  it.each(['outcome_unknown', 'sequencer_receipt_unavailable', 'held'])(
    'maps 202 %s and retains it without resubmitting',
    async (code) => {
      gateway.sendStatus = 202;
      gateway.sendBody = {
        ...(code === 'held' ? { status: code } : { error: code }),
        tx_hash: hash,
        nonce: 12,
        address,
        chain_id: 125,
        retry: 'poll_receipt',
        must_not_resubmit: true,
        outcome_url: `/v1/wallet/send/${hash}`,
      };
      const wallet = await connected(gateway);
      const answers = await Promise.all([
        wallet.request(request),
        wallet.request(request),
      ]);
      wallet.disconnect();
      await wallet.request({ method: 'eth_requestAccounts' });
      answers.push(await wallet.request(request));
      for (const answer of answers)
        expect(answer).toEqual({
          status: 'pending',
          code,
          retryable: false,
          must_not_resubmit: true,
          tx_hash: hash,
          ...(gateway.modern ? { outcome_url: `/v1/wallet/send/${hash}` } : {}),
        });
      expect(gateway.sends()).toHaveLength(1);
      expect(gateway.paths().filter((path) => path === '/healthz')).toHaveLength(1);
      expect(gateway.sends()[0]!.key === undefined).toBe(!gateway.modern);
    },
  );
});

it.each([false, true])(
  'uses a recognized legacy_code when error is unknown (base = %s)',
  async (base) => {
    const wallet = await connected(modern, base);
    modern.sendStatus = 409;
    modern.sendBody = {
      error: 'unknown_code',
      legacy_code: 'nonce_below_latest',
      expected_nonce: 12,
    };
    await expect(wallet.request(request)).rejects.toMatchObject({
      [base ? 'reason' : 'code']: 'nonce_used',
      status: 409,
      retryable: false,
    });
    modern.sendBody = {
      error: 'unknown_code',
      legacy_code: 'also_unknown',
      message: 'Private diagnostic',
    };
    await expect(wallet.request(request)).rejects.toMatchObject({
      [base ? 'reason' : 'code']: 'gateway_error',
      status: 409,
      retryable: false,
      message: 'The wallet service refused this request.',
    });
  },
);

it.each([false, true])(
  'preserves the revert reason from the earlier detail (base = %s)',
  async (base) => {
    const wallet = await connected(deployed, base);
    deployed.sendStatus = 422;
    deployed.sendBody = { error: 'send_rejected', detail: 'Transfer exceeds balance' };
    await expect(wallet.request(request)).rejects.toMatchObject({
      [base ? 'reason' : 'code']: 'send_failed',
      retryable: false,
      message: 'Transfer exceeds balance',
    });
  },
);

it.each(['client', 'account'])(
  'retains the %s rate limit and retry delay',
  async (scope) => {
    const wallet = await connected(modern);
    modern.sendStatus = 429;
    modern.sendBody = {
      error: 'rate_limited',
      scope,
      retry_after_seconds: 30,
      limit_per_minute: 10,
    };
    await expect(wallet.request(request)).rejects.toMatchObject({
      code: 'rate_limited',
      status: 429,
      retryable: true,
      scope,
      retry_after_seconds: 30,
      message: 'Wait a moment before trying again.',
    });
  },
);

it.each([null, 'invalid', { capabilities: 'idempotency-key' }])(
  'retries malformed health responses: %j',
  async (health) => {
    const wallet = await connected(modern);
    modern.health = health;
    expect(await wallet.request(request)).toBe(hash);
    expect(modern.sends()[0]!.key).toBeUndefined();
    modern.health = { capabilities };
    expect(await wallet.request(request)).toBe(hash);
    expect(modern.sends()[1]!.key).toBeDefined();
    expect(modern.paths().filter((path) => path === '/healthz')).toHaveLength(2);
  },
);

it.each(['health', 'send'])(
  'refreshes discovery after a %s transport failure',
  async (failure) => {
    let healthReads = 0;
    let sendAttempts = 0;
    const wallet = createGatewayProvider({
      gatewayUrl: modern.url,
      chainId: 125,
      getAccessToken: async () => 'test-session',
      confirm: () => true,
      fetch: async (input, init) => {
        const path = new URL(String(input)).pathname;
        if (path === '/healthz' && ++healthReads === 1 && failure === 'health')
          throw new TypeError('Connection closed');
        if (path === '/v1/wallet/send' && ++sendAttempts === 1 && failure === 'send')
          throw new TypeError('Connection closed');
        return fetch(input, init);
      },
    });
    await wallet.request({ method: 'eth_requestAccounts' });
    if (failure === 'send')
      await expect(wallet.request(request)).rejects.toMatchObject({ code: 4900 });
    else {
      expect(await wallet.request(request)).toBe(hash);
      expect(modern.sends()[0]!.key).toBeUndefined();
    }
    expect(await wallet.request(request)).toBe(hash);
    expect(healthReads).toBe(2);
    expect(modern.sends().at(-1)!.key).toBeDefined();
  },
);

it.each([modern, deployed])(
  'base provider keeps the pending hash without resubmitting (modern = $modern)',
  async (gateway) => {
    gateway.sendStatus = 202;
    gateway.sendBody = {
      error: 'outcome_unknown',
      tx_hash: hash,
      nonce: 12,
      address,
      chain_id: 125,
      retry: 'poll_receipt',
      must_not_resubmit: true,
    };
    const wallet = await connected(gateway, true);
    expect(await wallet.request(request)).toBe(hash);
    wallet.disconnect();
    await wallet.request({ method: 'eth_requestAccounts' });
    expect(await wallet.request(request)).toBe(hash);
    expect(gateway.sends()).toHaveLength(1);
  },
);
