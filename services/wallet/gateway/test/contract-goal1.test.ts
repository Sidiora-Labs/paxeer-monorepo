import Fastify, { type FastifyInstance } from 'fastify';
import type { Pool, PoolClient } from 'pg';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { keccak256, parseTransaction, type Hex } from 'viem';
import type { RecoveryEntry } from '../src/routes/approvalRecovery.js';
import type { NonceLease, NonceStore } from '../src/nonce/store.js';
import type { RpcPool } from '../src/rpc/pool.js';
import type { ProvisionDeps } from '../src/provision/state.js';

const ports = vi.hoisted(() => ({
  query: vi.fn(),
  connect: vi.fn(),
  verify: vi.fn(),
  loadWallet: vi.fn(),
  findWallet: vi.fn(),
  provisionWallet: vi.fn(),
  signer: vi.fn(),
  evaluate: vi.fn(),
  consume: vi.fn(),
  audit: vi.fn(),
  provision: vi.fn(),
  rpc: {} as Record<string, unknown>,
  nonces: {} as Record<string, unknown>,
}));

vi.mock('../src/db/pool.js', () => ({
  getPool: () => ({ query: ports.query, connect: ports.connect }),
  query: ports.query,
  closePool: vi.fn(),
  withTransaction: async (work: (client: unknown) => unknown) =>
    work(await ports.connect()),
  withSigningSession: async (work: (client: unknown) => unknown) =>
    work(await ports.connect()),
}));
vi.mock('../src/db/migrate.js', () => ({ runMigrations: vi.fn() }));
vi.mock('../src/auth/jwt.js', () => ({ verifyAccessToken: ports.verify }));
vi.mock('../src/db/wallets.js', async (original) => ({
  ...(await original<typeof import('../src/db/wallets.js')>()),
  loadWalletForSigning: ports.loadWallet,
  findWalletByUserId: ports.findWallet,
  provisionWalletForUser: ports.provisionWallet,
  getMigrationAwareSigningAccountForRow: ports.signer,
  defaultWalletAttestors: () => null,
  archivedWalletGuard: async () => null,
  findArchivedWallet: async () => null,
  logSignature: vi.fn(),
}));
vi.mock('../src/policy/index.js', async (original) => ({
  ...(await original<typeof import('../src/policy/index.js')>()),
  evaluate: ports.evaluate,
}));
vi.mock('../src/db/signatureAccounting.js', async (original) => ({
  ...(await original<typeof import('../src/db/signatureAccounting.js')>()),
  releaseSendSignatureReservations: vi.fn(),
}));
vi.mock('../src/audit.js', async (original) => ({
  ...(await original<typeof import('../src/audit.js')>()),
  recordSigningAudit: ports.audit,
  RateLimiter: class {
    consume = ports.consume;
  },
}));
vi.mock('../src/rpc/pool.js', async (original) => ({
  ...(await original<typeof import('../src/rpc/pool.js')>()),
  sharedRpcPool: () => ports.rpc,
}));
vi.mock('../src/nonce/store.js', async (original) => ({
  ...(await original<typeof import('../src/nonce/store.js')>()),
  sharedNonceStore: () => ports.nonces,
}));
vi.mock('../src/provision/bind.js', async (original) => ({
  ...(await original<typeof import('../src/provision/bind.js')>()),
  attestorDaemonFromConfig: () => null,
  readKernelAvailability: async () => ({ available: false }),
}));
vi.mock('../src/provision/state.js', async (original) => ({
  ...(await original<typeof import('../src/provision/state.js')>()),
  provisionAccount: ports.provision,
  produceIdentityBinding: async () => null,
}));
vi.mock('../src/env.js', async (original) => {
  const actual = await original<typeof import('../src/env.js')>();
  return {
    ...actual,
    env: {
      ...actual.env,
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
      HYPERPAXEER_CHAIN_ID: 125,
      CORS_ORIGINS: ['https://evoswap.app', 'https://paxportwallet.com'],
      WALLET_IDENTITY_BINDING_TENANT: undefined,
      GATEWAY_ADMIN_TOKEN: undefined,
      AGENT_JWT_SECRET: undefined,
    },
  };
});

// Only C1 routes run here; unrelated lanes have their own integration suites.
vi.mock('../src/routes/evmApprovals.js', () => ({ evmApprovalRoutes: async () => {} }));
vi.mock('../src/routes/readiness.js', () => ({ readinessRoutes: async () => {} }));
vi.mock('../src/routes/agentAuth.js', () => ({ agentAuthRoutes: async () => {} }));
vi.mock('../src/routes/agent.js', () => ({ agentRoutes: async () => {} }));
vi.mock('../src/routes/agents.js', () => ({ agentsRoutes: async () => {} }));
vi.mock('../src/routes/agentActions.js', () => ({ agentActionRoutes: async () => {} }));
vi.mock('../src/routes/agentPrecompiles.js', () => ({
  agentPrecompileRoutes: async () => {},
}));
vi.mock('../src/routes/owner.js', () => ({ ownerRoutes: async () => {} }));
vi.mock('../src/routes/admin.js', () => ({ adminRoutes: async () => {} }));
vi.mock('../src/routes/wallet.js', async (original) => ({
  ...(await original<typeof import('../src/routes/wallet.js')>()),
  walletSponsorRoutes: async () => {},
}));

import { buildApp } from '../src/index.js';
import { walletRoutes } from '../src/routes/wallet.js';
import { env } from '../src/env.js';
import { CustodyAuthorityError } from '../src/agent/authority.js';
import { RateLimitedError } from '../src/audit.js';
import {
  NonceGapError,
  NonceBelowLatestError,
  NonceOutstandingError,
  NonceSigningBusyError,
  NonceUnresolvedError,
} from '../src/nonce/store.js';
import {
  RpcResponseError,
  TransactionRejectedError,
  TransactionHeldError,
  NonceConflictError,
  BroadcastOutcomeUnknownError,
} from '../src/rpc/pool.js';
import { ProvisionError, ProvisionRefusedError } from '../src/provision/state.js';
import { AttestorUnavailable } from '../src/provision/bind.js';

const account = privateKeyToAccount(generatePrivateKey());
const subject = '11111111-1111-4111-8111-111111111111';
const wallet = {
  id: '22222222-2222-4222-8222-222222222222',
  address: account.address,
  chain_id: 125,
  kind: 'standard',
  created_at: '2026-01-01T00:00:00.000Z',
  last_used_at: null,
};
const unified = { did: null, main_account_id: null, binding_state: 'unbound' };
const tx = { to: '0x0000000000000000000000000000000000000001', value: '0' };
const typedData = {
  domain: { name: 'Wallet', chainId: 125 },
  types: { Note: [{ name: 'text', type: 'string' }] },
  primaryType: 'Note',
  message: { text: 'Hello' },
};
const headers = { authorization: 'Bearer contract-session' };
const signatureRows = new Map<string, { subject: string; requestHash: string; raw: Hex }>();
const recoveryRows = new Map<string, RecoveryEntry>();
const apps: FastifyInstance[] = [];
let app: FastifyInstance;
let signTransaction: ReturnType<typeof vi.fn>;
let lease: NonceLease;
let lock: ReturnType<typeof vi.fn>;
let broadcast: ReturnType<typeof vi.fn>;
let simulate: ReturnType<typeof vi.fn>;
let receipt: ReturnType<typeof vi.fn>;

// A storage port retains the real recovery writer's records across app rebuilds.
async function query(sql: string, values: unknown[] = []) {
  const statement = sql.replace(/\s+/g, ' ').trim();
  let rows: unknown[] = [];
  if (statement.includes("to_regclass('wallet_approval_recovery')")) {
    rows = [{ store: 'wallet_approval_recovery' }];
  } else if (statement.startsWith('insert into wallet_approval_recovery')) {
    const [domain, id, binding, phase, evidence] = values as string[];
    recoveryRows.set(id!, {
      domain: domain as RecoveryEntry['domain'],
      approval_id: id!,
      binding: binding!,
      phase: phase as RecoveryEntry['phase'],
      evidence: JSON.parse(evidence!),
      signed_at: new Date(),
    });
    rows = [{ approval_id: id }];
  } else if (
    statement.startsWith('select * from wallet_approval_recovery where domain=$1')
  ) {
    const row = recoveryRows.get(String(values[1]));
    if (row && row.domain === values[0]) rows = [structuredClone(row)];
  } else if (statement.startsWith('select r.* from wallet_approval_recovery')) {
    rows = [...recoveryRows.values()]
      .filter((row) => {
        const signature = signatureRows.get(row.approval_id);
        return statement.includes('s.request_hash=$2')
          ? signature?.subject === values[0] && signature.requestHash === values[1]
          : row.binding === values[0] && signature?.subject === values[1];
      })
      .map((row) => structuredClone(row));
  } else if (statement.startsWith('select signature_id::text')) {
    const entry = [...signatureRows].find(([, row]) => keccak256(row.raw) === values[1]);
    rows = entry ? [{ signature_id: entry[0], approval_id: entry[0] }] : [];
  } else if (statement.startsWith('select did, main_account_id, binding_state')) {
    rows = [unified];
  } else if (statement.startsWith('update wallet_signatures set tx_hash=')) {
    return { rows: [], rowCount: signatureRows.has(String(values[0])) ? 1 : 0 };
  } else if (
    statement !== 'select 1' &&
    !['BEGIN', 'COMMIT', 'ROLLBACK'].includes(statement) &&
    !statement.startsWith('select pg_advisory_xact_lock') &&
    !statement.startsWith('select pg_advisory_lock') &&
    !statement.startsWith('select pg_advisory_unlock') &&
    !statement.startsWith('select a.id,a.principal from wallet_lx_approvals') &&
    !statement.startsWith('delete from nonce_outstanding')
  ) {
    throw new Error(`Unexpected contract storage operation: ${statement}`);
  }
  return { rows, rowCount: rows.length };
}

async function newApp() {
  const instance = await buildApp();
  apps.push(instance);
  await instance.ready();
  return instance;
}

beforeEach(async () => {
  vi.clearAllMocks();
  signatureRows.clear();
  recoveryRows.clear();
  env.WALLET_IDENTITY_BINDING_TENANT = undefined;
  ports.query.mockImplementation(query);
  ports.connect.mockResolvedValue({ query: ports.query, release: vi.fn() });
  ports.verify.mockImplementation(async (token: string) => {
    if (token !== 'contract-session') throw new Error('invalid session');
    return { sub: subject, aud: 'authenticated', exp: 2_000_000_000 };
  });
  ports.loadWallet.mockResolvedValue({
    row: { ...wallet, encrypted_private_key: Buffer.alloc(0), is_disabled: false },
    migratedAt: null,
    attestorKeyId: null,
  });
  ports.findWallet.mockResolvedValue(wallet);
  ports.provisionWallet.mockResolvedValue({ wallet });
  ports.evaluate.mockResolvedValue({ allow: true });
  ports.consume.mockResolvedValue(undefined);
  ports.audit.mockResolvedValue(undefined);
  ports.provision.mockReset();
  signTransaction = vi.fn(account.signTransaction);
  ports.signer.mockImplementation(async (_row, _auth, _attestors, _client, context) => ({
    address: account.address,
    path: 'envelope',
    lastAttestorResult: () => null,
    signMessage: account.signMessage,
    signTypedData: account.signTypedData,
    async signTransaction(transaction: Parameters<typeof account.signTransaction>[0]) {
      const raw = await signTransaction(transaction);
      signatureRows.set(String(signatureRows.size + 1), {
        subject,
        requestHash: context.requestHash,
        raw,
      });
      return raw;
    },
  }));
  lease = {
    address: account.address,
    next: vi.fn(async () => 7),
    peek: vi.fn(async () => 7),
    release: vi.fn(),
    track: vi.fn(),
    checkClientNonce: vi.fn(),
    reserveClientNonce: vi.fn(),
  };
  lock = vi.fn(
    async (_client: PoolClient, _address: string, work: (lease: NonceLease) => unknown) =>
      work(lease)
  );
  ports.nonces.withSigningLock = lock;
  simulate = vi.fn(async () => undefined);
  broadcast = vi.fn(async (raw: Hex) => ({ hash: keccak256(raw), member: null }));
  receipt = vi.fn(async () => ({ rung: 'sequenced' }));
  Object.assign(ports.rpc, {
    simulate,
    simulationLogMessage: (message: string) => message,
    sendRawTransactionVia: broadcast,
    sequencerReceiptAfterBroadcast: receipt,
    sequencerReceipt: vi.fn(async () => null),
    prepareGas: vi.fn(async () => ({
      gas: 21000n,
      maxFeePerGas: 2n,
      maxPriorityFeePerGas: 1n,
    })),
  });
  app = await newApp();
});

afterEach(async () => {
  await Promise.all(apps.splice(0).map((instance) => instance.close()));
});

function post(route: string, payload: unknown = { tx }, extraHeaders = {}) {
  return app.inject({
    method: 'POST',
    url: `/v1/wallet/${route}`,
    headers: { ...headers, ...extraHeaders },
    payload,
  });
}

function expectRefusal(
  response: Awaited<ReturnType<typeof post>>,
  status: number,
  error: string
) {
  expect(response.statusCode, response.body).toBe(status);
  expect(response.json()).toMatchObject({ error, request_id: expect.any(String) });
  expect(response.json()).not.toHaveProperty('code');
  expect(response.headers['x-request-id']).toBeUndefined();
}

const routes = [
  ['POST', '/v1/wallet/provision'],
  ['GET', '/v1/wallet/me'],
  ['POST', '/v1/wallet/send'],
  ['GET', `/v1/wallet/send/0x${'a'.repeat(64)}`],
  ['POST', '/v1/wallet/sign'],
  ['POST', '/v1/wallet/sign-message'],
  ['POST', '/v1/wallet/sign-typed-data'],
] as const;

describe('C1: registered human routes and schemas', () => {
  it('advertises capabilities and preserves the health fields', async () => {
    const response = await app.inject('/healthz');
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      ok: true,
      service: 'paxeer-wallet-api',
      version: '0.1.0',
      chain_id: 125,
      capabilities: ['idempotency-key', 'send-outcome', 'transfer-idempotency-key'],
    });
    expect(response.headers['x-served-by']).toBe('paxeer-wallet-gateway');
  });

  it.each(routes)(
    '%s %s requires a bearer before processing the body',
    async (method, url) => {
      for (const authorization of [undefined, 'Bearer ', 'Bearer rejected']) {
        const response = await app.inject({
          method,
          url,
          headers: authorization ? { authorization } : {},
        });
        expect(response.statusCode).toBe(401);
        expect(response.json().error).toEqual(expect.any(String));
      }
      expect(signTransaction).not.toHaveBeenCalled();
      expect(broadcast).not.toHaveBeenCalled();
    }
  );

  it.each([
    ['provision', { unknown: true }],
    ['provision', { stage: 'other' }],
    ['provision', { funding: 'sponsored' }],
    ['send', {}],
    ['sign', {}],
    ['send', { tx, unknown: true }],
    ['sign', { tx: { ...tx, unknown: true } }],
    ['send', { tx: { value: 1 } }],
    ['sign', { tx: { nonce: 1.5 } }],
    ['sign', { tx: { chainId: -1 } }],
    ['send', { tx: { to: 'invalid' } }],
    ['sign-message', { message: '' }],
    ['sign-message', { message: 'x'.repeat(10001) }],
    ['sign-message', { message: 'Hello', unknown: true }],
    ['sign-typed-data', { typedData: { types: {}, primaryType: 'Note', message: {} } }],
    ['sign-typed-data', { typedData, unknown: true }],
  ])('validates %s body %j', async (route, payload) => {
    const response = await post(route as string, payload);
    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({
      error: 'invalid_body',
      issues: expect.any(Array),
    });
    expect(ports.loadWallet).not.toHaveBeenCalled();
  });

  it.each(['', 'has space', 'has/slash', 'x'.repeat(129)])(
    'rejects invalid Idempotency-Key %j',
    async (key) => {
      const response = await post('send', { tx }, { 'idempotency-key': key });
      expect(response.statusCode).toBe(400);
      expect(response.json().error).toBe('invalid_body');
      expect(signTransaction).not.toHaveBeenCalled();
    }
  );

  it.each(['a', 'ABCxyz019._:-', 'x'.repeat(128)])(
    'accepts Idempotency-Key %s',
    async (key) => {
      const response = await post('send', { tx }, { 'idempotency-key': key });
      expect(response.statusCode, response.body).toBe(200);
      expect(response.json()).toEqual({
        tx_hash: keccak256(signatureRows.get('1')!.raw),
        address: wallet.address,
        chain_id: 125,
        receipt: { rung: 'sequenced' },
        rung: 'sequenced',
      });
      expect(response.headers['x-request-id']).toEqual(expect.any(String));
    }
  );

  it('signs the transaction schema and returns its nonce and broadcast deadline', async () => {
    const response = await post('sign', {
      tx: {
        ...tx,
        data: '0x',
        gas: '21000',
        maxFeePerGas: '2',
        maxPriorityFeePerGas: '1',
        nonce: 7,
        chainId: 125,
      },
    });
    expect(response.statusCode, response.body).toBe(200);
    expect(response.json()).toEqual({
      signed_tx: expect.stringMatching(/^0x/),
      address: wallet.address,
      chain_id: 125,
      nonce: 7,
      broadcast_deadline: expect.any(String),
    });
    expect(parseTransaction(response.json().signed_tx)).toMatchObject({
      nonce: 7,
      chainId: 125,
    });
    expect(Date.parse(response.json().broadcast_deadline)).toBeGreaterThan(Date.now());
    expect(lease.reserveClientNonce).toHaveBeenCalledWith(7);
    expect(broadcast).not.toHaveBeenCalled();
    expect(response.headers['x-request-id']).toEqual(expect.any(String));
  });

  it.each(['Hello', 'x'.repeat(10000)])(
    'signs EIP-191 text within the length bounds',
    async (message) => {
      const response = await post('sign-message', { message });
      expect(response.statusCode, response.body).toBe(200);
      expect(response.json()).toEqual({
        signature: await account.signMessage({ message }),
        address: wallet.address,
      });
      expect(response.headers['x-request-id']).toEqual(expect.any(String));
    }
  );

  it.each(['typedData', 'typed_data'])(
    'accepts the %s typed-data envelope',
    async (name) => {
      const response = await post('sign-typed-data', { [name]: typedData });
      expect(response.statusCode, response.body).toBe(200);
      expect(response.json()).toEqual({
        signature: await account.signTypedData(typedData),
        address: wallet.address,
      });
      expect(response.headers['x-request-id']).toEqual(expect.any(String));
    }
  );

  it('serves the wallet and chain on me and refuses an absent wallet', async () => {
    const response = await app.inject({ url: '/v1/wallet/me', headers });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      identityBinding: null,
      capsContext: null,
      wallet: {
        id: wallet.id,
        address: wallet.address,
        chain_id: 125,
        created_at: wallet.created_at,
        last_used_at: null,
        ...unified,
      },
      chain: {
        id: 125,
        rpc_url: env.HYPERPAXEER_RPC_URL,
        explorer_url: env.HYPERPAXEER_EXPLORER_URL ?? null,
      },
      kernel: { available: false },
    });
    ports.findWallet.mockResolvedValueOnce(null);
    const missing = await app.inject({ url: '/v1/wallet/me', headers });
    expect(missing.statusCode).toBe(404);
    expect(missing.json().error).toBe('no_wallet');
  });

  it('returns the standard wallet without provisioning dependencies, including identity stage', async () => {
    for (const payload of [
      undefined,
      {},
      { stage: 'wallet' },
      { stage: 'identity' },
      { funding: 'self' },
    ]) {
      const response = await app.inject({
        method: 'POST',
        url: '/v1/wallet/provision',
        headers,
        payload,
      });
      expect(response.statusCode, response.body).toBe(200);
      expect(response.json()).toEqual({ wallet, identityBinding: null });
      expect(response.headers['cache-control']).toBe('no-store');
    }
  });

  it('refuses identity provisioning when the tenant is set but attestors are absent', async () => {
    env.WALLET_IDENTITY_BINDING_TENANT = 'contract-tenant';
    const response = await post('provision', { stage: 'identity' });
    expect(response.statusCode).toBe(503);
    expect(response.json()).toMatchObject({
      error: 'attestors_unconfigured',
      message: expect.any(String),
    });
  });
});

async function configuredProvisionApp() {
  const instance = Fastify();
  apps.push(instance);
  await instance.register(walletRoutes, {
    provision: {
      pool: { query: ports.query, connect: ports.connect } as unknown as Pool,
      rpc: ports.rpc as unknown as RpcPool,
      nonces: ports.nonces as unknown as NonceStore,
      attestors: {} as ProvisionDeps['attestors'],
      station: null,
      chainId: 125,
      gasCapWei: 0n,
      receiptTimeoutMs: 100,
      receiptPollMs: 1,
    },
  });
  return instance;
}

describe('C1: configured provisioning responses', () => {
  it('adds the optional identity columns when provisioning dependencies are configured', async () => {
    const instance = await configuredProvisionApp();
    const response = await instance.inject({
      method: 'POST',
      url: '/v1/wallet/provision',
      headers,
      payload: {},
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      wallet: { ...wallet, ...unified },
      identityBinding: null,
    });
  });

  it.each([
    [
      new ProvisionError('wallet_key_missing', 503, 'wallet key is missing'),
      503,
      'wallet_key_missing',
    ],
    [new ProvisionRefusedError('binding refused', null), 409, 'binding_refused'],
    [new AttestorUnavailable('attestor unavailable'), 503, 'attestor_unavailable'],
    [new Error('provisioning failed'), 500, 'wallet_provision_failed'],
  ] as const)('maps provisioning failure to %i %s', async (error, status, code) => {
    ports.provision.mockRejectedValueOnce(error);
    const instance = await configuredProvisionApp();
    const response = await instance.inject({
      method: 'POST',
      url: '/v1/wallet/provision',
      headers,
      payload: { stage: 'identity', funding: 'self' },
    });
    expect(response.statusCode, response.body).toBe(status);
    expect(response.json().error).toBe(code);
  });
});

describe('C2: refusals before signing', () => {
  it.each([
    ['TX_VALUE_CAP', 403],
    ['DAILY_VALUE_CAP', 403],
    ['RATE_LIMIT', 403],
    ['WALLET_DISABLED', 403],
    ['POLICY_UNAVAILABLE', 503],
  ] as const)('maps policy %s to %i', async (code, status) => {
    ports.evaluate.mockResolvedValue({
      allow: false,
      code,
      message: 'Signing policy refused this request.',
    });
    for (const [route, payload] of [
      ['send', { tx }],
      ['sign', { tx }],
      ['sign-message', { message: 'Hello' }],
      ['sign-typed-data', { typedData }],
    ] as const) {
      const response = await post(route, payload);
      expectRefusal(response, status, code);
      expect(response.json().message).toBe('Signing policy refused this request.');
    }
    expect(signTransaction).not.toHaveBeenCalled();
  });

  it.each(['client', 'account'] as const)(
    'returns the %s limiter fields and retry header',
    async (scope) => {
      ports.consume.mockImplementation(async (current) => {
        if (current === scope) throw new RateLimitedError(scope, 20, 12);
      });
      const response = await post('send');
      expectRefusal(response, 429, 'rate_limited');
      expect(response.json()).toEqual({
        error: 'rate_limited',
        scope,
        limit_per_minute: 20,
        retry_after_seconds: 12,
        message: expect.any(String),
        request_id: expect.any(String),
      });
      expect(response.headers['retry-after']).toBe('12');
      expect(signTransaction).not.toHaveBeenCalled();
    }
  );

  it.each([
    [
      new NonceGapError(9, 7),
      'nonce_gap',
      undefined,
      { expected_nonce: 7, supplied_nonce: 9 },
    ],
    [
      new NonceBelowLatestError(6, 7),
      'nonce_used',
      'nonce_below_latest',
      { expected_nonce: 7 },
    ],
    [new NonceOutstandingError(7), 'send_in_progress', 'nonce_outstanding', {}],
    [new NonceSigningBusyError(), 'send_in_progress', undefined, {}],
    [new NonceUnresolvedError(7, [1], 3), 'nonce_gap_pending', 'nonce_unresolved', {}],
  ] as const)('maps send nonce refusal %s to %s', async (error, code, legacy, fields) => {
    lock.mockRejectedValueOnce(error);
    const response = await post('send');
    expectRefusal(response, 409, code);
    expect(response.json()).toEqual({
      error: code,
      message: expect.any(String),
      request_id: expect.any(String),
      ...(legacy ? { legacy_code: legacy } : {}),
      ...fields,
    });
    expect(signTransaction).not.toHaveBeenCalled();
    expect(broadcast).not.toHaveBeenCalled();
  });

  it.each([
    [new NonceGapError(9, 7), 409, 'nonce_gap', { expected_nonce: 7, supplied_nonce: 9 }],
    [new NonceBelowLatestError(6, 7), 409, 'nonce_below_latest', { nonce: 6, latest: 7 }],
    [new NonceOutstandingError(7), 409, 'nonce_outstanding', { nonce: 7 }],
    [new NonceSigningBusyError(), 409, 'send_in_progress', {}],
    [
      new NonceUnresolvedError(7, [1], 3),
      503,
      'nonce_unresolved',
      { nonce: 7, unreachable: [1], members: 3 },
    ],
  ] as const)(
    'maps sign nonce refusal %s to %i %s',
    async (error, status, code, fields) => {
      lock.mockRejectedValueOnce(error);
      const response = await post('sign');
      expectRefusal(response, status, code);
      expect(response.json()).toEqual({
        error: code,
        ...fields,
        request_id: expect.any(String),
      });
      expect(signTransaction).not.toHaveBeenCalled();
    }
  );

  it.each([
    ['execution reverted', 'simulation_failed'],
    ['insufficient funds', 'insufficient_funds'],
  ])('maps simulation failure %s to the send closed set', async (message, code) => {
    simulate.mockRejectedValue(new RpcResponseError(-32000, message, null));
    const sent = await post('send');
    expectRefusal(sent, 422, code!);
    expect(sent.json().message).toEqual(expect.any(String));
    expectRefusal(await post('sign'), 422, 'simulation_failed');
    expect(signTransaction).not.toHaveBeenCalled();
  });

  it('reports pending custody replication without signing', async () => {
    ports.signer.mockRejectedValueOnce(
      new CustodyAuthorityError('authority is replicating')
    );
    const response = await post('sign');
    expectRefusal(response, 503, 'custody_authority_unavailable');
    expect(response.json().replication_pending).toBe(true);
    expect(signTransaction).not.toHaveBeenCalled();
  });

  it('refuses a disabled wallet before reaching the signer', async () => {
    ports.loadWallet.mockResolvedValueOnce({
      row: { ...wallet, is_disabled: true, disabled_reason: 'Wallet disabled.' },
    });
    const response = await post('send');
    expectRefusal(response, 403, 'WALLET_DISABLED');
    expect(response.json().message).toBe('Wallet disabled.');
    expect(signTransaction).not.toHaveBeenCalled();
  });

  it.each(['send', 'sign'])('refuses %s when there is no wallet', async (route) => {
    ports.loadWallet.mockResolvedValueOnce(null);
    expectRefusal(await post(route), 404, 'no_wallet');
    expect(signTransaction).not.toHaveBeenCalled();
  });

  it('keeps unexpected send failures in the closed refusal set', async () => {
    lock.mockRejectedValueOnce(new Error('reservation unavailable'));
    const response = await post('send');
    expectRefusal(response, 500, 'send_failed');
    expect(response.json()).toEqual({
      error: 'send_failed',
      message: expect.any(String),
      request_id: expect.any(String),
    });
  });
});

describe('C2: broadcast outcomes and durable request replay', () => {
  it.each(['unknown', 'rpc failure', 'held', 'receipt unavailable'] as const)(
    'pins the 202 %s body and request header',
    async (kind) => {
      if (kind === 'receipt unavailable')
        receipt.mockRejectedValueOnce(new Error('receipt unavailable'));
      else
        broadcast.mockImplementationOnce(async (raw: Hex) => {
          if (kind === 'unknown')
            throw new BroadcastOutcomeUnknownError(
              -32000,
              'outcome unknown',
              null,
              keccak256(raw),
              7,
              0,
              3
            );
          if (kind === 'held')
            throw new TransactionHeldError(
              -32000,
              'held',
              null,
              keccak256(raw),
              7,
              'member-0'
            );
          throw new Error('RPC unavailable after signing');
        });
      const response = await post('send');
      const hash = keccak256(signatureRows.get('1')!.raw);
      expect(response.statusCode, response.body).toBe(202);
      expect(response.json()).toMatchObject({
        ...(kind === 'held'
          ? { status: 'held' }
          : {
              error:
                kind === 'receipt unavailable'
                  ? 'sequencer_receipt_unavailable'
                  : 'outcome_unknown',
            }),
        tx_hash: hash,
        retry: 'poll_receipt',
        poll: 'eth_getTransactionReceipt',
        must_not_resubmit: true,
        ...(kind === 'receipt unavailable'
          ? { address: wallet.address, chain_id: 125, rung: 'submitted' }
          : { nonce: 7, outcome_url: `/v1/wallet/send/${hash}` }),
      });
      expect(response.json()).not.toHaveProperty('code');
      expect(response.json()).not.toHaveProperty('request_id');
      expect(response.headers['x-request-id']).toEqual(expect.any(String));
      expect(signTransaction).toHaveBeenCalledTimes(1);
      expect(broadcast).toHaveBeenCalledTimes(1);
    }
  );

  it('maps broadcast nonce conflicts with only the request header', async () => {
    broadcast.mockRejectedValueOnce(new NonceConflictError(-32000, 'nonce conflict', null));
    const response = await post('send');
    expect(response.statusCode).toBe(409);
    expect(response.json()).toEqual({
      error: 'nonce_gap_pending',
      legacy_code: 'nonce_conflict',
      message: expect.any(String),
    });
    expect(response.headers['x-request-id']).toEqual(expect.any(String));
  });

  it.each([
    ['transaction rejected', 'send_failed'],
    ['insufficient funds', 'insufficient_funds'],
  ])(
    'maps broadcast rejection %s to 422 %s with the contract request id placement',
    async (message, code) => {
      broadcast.mockRejectedValueOnce(new TransactionRejectedError(-32000, message, null));
      const response = await post('send');
      expect(response.statusCode, response.body).toBe(422);
      expect(response.json()).toEqual({
        error: code,
        legacy_code: 'send_rejected',
        message: expect.any(String),
        ...(code === 'send_failed' ? { request_id: response.headers['x-request-id'] } : {}),
      });
      expect(response.headers['x-request-id']).toEqual(expect.any(String));
    }
  );

  it('never signs or broadcasts again for the same key, including after an app restart', async () => {
    const key = { 'idempotency-key': 'transfer:7' };
    const first = await post('send', { tx }, key);
    expect(first.statusCode, first.body).toBe(200);
    const hash = first.json().tx_hash;
    const pending = {
      error: 'outcome_unknown',
      tx_hash: hash,
      nonce: 7,
      outcome_url: `/v1/wallet/send/${hash}`,
      retry: 'poll_receipt',
      poll: 'eth_getTransactionReceipt',
      must_not_resubmit: true,
      address: wallet.address,
      chain_id: 125,
    };
    const repeat = await post('send', { tx }, key);
    expect(repeat.statusCode).toBe(202);
    expect(repeat.json()).toEqual(pending);
    await app.close();
    app = await newApp();
    const restarted = await post('send', { tx }, key);
    expect(restarted.statusCode, restarted.body).toBe(202);
    expect(restarted.json()).toEqual(pending);
    expect(restarted.headers['x-request-id']).toEqual(expect.any(String));
    expect(signTransaction).toHaveBeenCalledTimes(1);
    expect(broadcast).toHaveBeenCalledTimes(1);
    const outcome = await app.inject({ url: pending.outcome_url, headers });
    expect(outcome.statusCode).toBe(200);
    expect(outcome.json()).toEqual({
      status: 'pending',
      tx_hash: hash,
      nonce: 7,
      nonce_free: false,
    });
  });

  it.each([
    ['signed', 'pending', false],
    ['settled', 'mined', false],
    ['replaced', 'replaced', false],
    ['absent', 'not_found_final', true],
  ] as const)('serves the %s persisted outcome', async (phase, status, nonceFree) => {
    const sent = await post('send');
    expect(sent.statusCode, sent.body).toBe(200);
    recoveryRows.get('1')!.phase = phase;
    const response = await app.inject({
      url: `/v1/wallet/send/${sent.json().tx_hash}`,
      headers,
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      status,
      tx_hash: sent.json().tx_hash,
      nonce: 7,
      nonce_free: nonceFree,
    });
  });

  it.each([
    ['invalid', 400],
    [`0x${'a'.repeat(64)}`, 404],
  ] as const)('refuses outcome lookup %s with %i send_failed', async (hash, status) => {
    const response = await app.inject({ url: `/v1/wallet/send/${hash}`, headers });
    expect(response.statusCode).toBe(status);
    expect(response.json()).toEqual({ error: 'send_failed', message: expect.any(String) });
  });
});
