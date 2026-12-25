import {
  authenticatedReceipt,
  receiptRecording,
  receiptWireKeys,
} from './support/receipt-recordings.js';
import { readdirSync, readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it, test } from 'vitest';
import {
  keccak256,
  recoverAddress,
  recoverMessageAddress,
  recoverTypedDataAddress,
  toHex,
} from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { SendTxBody, SendTxHeaders } from '../../../services/wallet/gateway/src/schemas/tx.js';
import {
  SIDIORA_DECIMALS,
  sponsoredBatchDigest as agentBatchDigest,
  type SponsoredBatch,
} from '@sidioralabs/layerx-sdk';
import {
  assertSendTxResponse,
  BindingRefusedError,
  ChainDisconnectedError,
  DisconnectedError,
  GatewayRefusalError,
  GasStationError,
  InvalidParamsError,
  PaxeerProvider,
  ProviderRpcError,
  RpcResponseError,
  UnauthorizedError,
  UnsupportedMethodError,
  UserRejectedRequestError,
  WalletInterface,
  WalletProvisionUnavailableError,
  constructionDigest,
  gasStation,
  toWireConstruction,
  type BindingMarkerStore,
  type Eip1193Provider,
  type Hex,
  type ProviderEvent,
  type ProviderListener,
  type RequestArguments,
  type SequencerReceiptAnswer,
  type SponsoredBatchConstruction,
  type Eip7702AuthorizationConstruction,
  type TypedDataPayload,
} from '../src/index.js';

type Fixture = {
  scenario: string;
  method: string;
  path?: string;
  kind?: string;
  status: number;
  body: unknown;
  request?: unknown;
  outcomes?: { scenario: string; status: number; body: unknown }[];
};

type Seen = {
  method: string;
  path: string;
  scenario: string;
  authorization?: string;
  body: unknown;
};

type Constructions = {
  address: Hex;
  sponsoredBatch: SponsoredBatchConstruction;
  sponsoredBatchDigest: Hex;
  eip7702Authorization: Eip7702AuthorizationConstruction;
  eip7702AuthorizationDigest: Hex;
  typedData: TypedDataPayload;
  message: string;
  transaction: {
    to: Hex;
    value: string;
    data: Hex;
    gas: string;
    maxFeePerGas: string;
    maxPriorityFeePerGas: string;
    nonce: number;
    chainId: number;
  };
  custody: Hex;
};

const TOKEN = 'synthetic-access-token';
const fixtureDir = fileURLToPath(new URL('./fixtures/gateway/', import.meta.url));
const fixtures: Fixture[] = readdirSync(fixtureDir)
  .filter((name) => name.endsWith('.json') && name !== 'constructions.json')
  .map((name) => JSON.parse(readFileSync(`${fixtureDir}${name}`, 'utf8')) as Fixture)
  .flatMap((fixture) => [
    fixture,
    ...(fixture.outcomes ?? []).map((outcome) => ({ ...fixture, ...outcome })),
  ]);
const vectors = JSON.parse(
  readFileSync(`${fixtureDir}constructions.json`, 'utf8')
) as Constructions;
const fixtureKey = keccak256(toHex('paxeer-wallet-sdk-fixture'));
const sequencerFixtures = JSON.parse(
  readFileSync(new URL('./fixtures/sequencer-receipt.json', import.meta.url), 'utf8')
) as Record<'submitted' | 'receipted' | 'committed', SequencerReceiptAnswer>;
const sequencerReceipted = sequencerFixtures.receipted;

const seen: Seen[] = [];
const sendKeys: string[] = [];
let server: Server;
let base: string;
let closedBase: string;
let rejectSession = false;

function bodyOf(name: string): Record<string, unknown> {
  const fixture = JSON.parse(readFileSync(`${fixtureDir}${name}.json`, 'utf8')) as Fixture;
  return fixture.body as Record<string, unknown>;
}

async function readBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  const text = Buffer.concat(chunks).toString('utf8');
  return text.length > 0 ? JSON.parse(text) : undefined;
}

function send(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
}

async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const url = req.url ?? '/';
  const [, scenario = '', ...rest] = url.split('/');
  const path = `/${rest.join('/')}`;
  const body = await readBody(req);
  if (path === '/v1/wallet/send') {
    const headers = SendTxHeaders.parse(req.headers);
    expect(headers['idempotency-key']).toBeDefined();
    sendKeys.push(headers['idempotency-key']!);
  }
  seen.push({
    method: req.method ?? '',
    path,
    scenario,
    authorization: req.headers.authorization,
    body,
  });
  if (path === '/healthz')
    return send(res, 200, { ok: true, capabilities: ['idempotency-key', 'send-outcome'] });
  if (scenario === 'sequencer' && path === '/rpc') {
    const rpc = body as { method: string; id: number; params: unknown[] };
    if (rpc.method === 'px_getReceiptKeys')
      return send(res, 200, {
        jsonrpc: '2.0',
        id: rpc.id,
        result: receiptWireKeys(sequencerReceipted),
      });
    if (rpc.method === 'eth_getRawTransactionByHash' && rpc.params[0] === sequencerReceipted.txHash)
      return send(res, 200, {
        jsonrpc: '2.0',
        id: rpc.id,
        result: receiptRecording(sequencerReceipted).rawTransaction,
      });
    if (
      rpc.method !== 'pax_sequencerReceipt' ||
      rpc.params.length !== 1 ||
      rpc.params[0] !== sequencerFixtures.submitted.txHash
    ) {
      return send(res, 200, {
        jsonrpc: '2.0',
        id: rpc.id,
        error: { code: -32602, message: 'invalid receipt request' },
      });
    }
    const reads = seen.filter(
      (request) =>
        request.scenario === 'sequencer' &&
        request.path === '/rpc' &&
        (request.body as { method: string }).method === 'pax_sequencerReceipt'
    ).length;
    return send(res, 200, {
      jsonrpc: '2.0',
      id: rpc.id,
      result: reads === 1 ? sequencerFixtures.submitted : sequencerReceipted,
    });
  }
  if (scenario === 'rpc') {
    const rpc = body as { method: string; id: number };
    if (rpc.method === 'px_getReceiptKeys' || rpc.method === 'eth_getRawTransactionByHash') {
      const active = (
        fixtures.find((fixture) => fixture.method === 'pax_sequencerReceipt')?.body as {
          result?: SequencerReceiptAnswer;
        }
      )?.result;
      if (active)
        return send(res, 200, {
          jsonrpc: '2.0',
          id: rpc.id,
          result:
            rpc.method === 'px_getReceiptKeys'
              ? receiptWireKeys(active)
              : receiptRecording(active).rawTransaction,
        });
    }
    const fixture = fixtures.find((f) => f.scenario === 'rpc' && f.method === rpc.method);
    if (!fixture)
      return send(res, 200, {
        jsonrpc: '2.0',
        id: rpc.id,
        error: { code: -32601, message: 'no fixture' },
      });
    return send(res, fixture.status, { ...(fixture.body as object), id: rpc.id });
  }
  if (req.headers.authorization !== `Bearer ${TOKEN}`) {
    return send(res, 401, { error: 'unauthorized', detail: 'invalid token' });
  }
  if (rejectSession) {
    const refusal = fixtures.find((fixture) => fixture.scenario === 'expired')!;
    return send(res, refusal.status, refusal.body);
  }
  if (path === '/v1/wallet/send' && !SendTxBody.safeParse(body).success)
    return send(res, 400, { error: 'invalid_body' });
  const kind = (body as { construction?: { kind?: string } } | undefined)?.construction?.kind;
  const matches = (s: string) =>
    fixtures.find(
      (f) =>
        f.scenario === s &&
        f.method === req.method &&
        f.path === path &&
        (f.kind === undefined || f.kind === kind)
    );
  const fixture = matches(scenario) ?? matches('default');
  if (!fixture) return send(res, 404, { error: 'not_found' });
  if (scenario === 'sequencer' && path === '/v1/wallet/send') {
    return send(res, fixture.status, {
      ...(fixture.body as object),
      tx_hash: sequencerFixtures.submitted.txHash,
    });
  }
  send(res, fixture.status, fixture.body);
}

beforeAll(async () => {
  server = createServer((req, res) => {
    void handle(req, res);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const closed = createServer();
  await new Promise<void>((resolve) => closed.listen(0, '127.0.0.1', resolve));
  closedBase = `http://127.0.0.1:${(closed.address() as AddressInfo).port}`;
  await new Promise<void>((resolve) => closed.close(() => resolve()));
});

afterAll(async () => {
  await new Promise<void>((resolve, reject) =>
    server.close((err) => (err ? reject(err) : resolve()))
  );
});

function provider(
  scenario = 'default',
  options: {
    token?: string | null;
    confirm?: (r: { method: string }) => boolean;
    rpc?: string;
  } = {}
): PaxeerProvider {
  const token = options.token === undefined ? TOKEN : options.token;
  return new PaxeerProvider({
    gatewayUrl: `${base}/${scenario}/`,
    rpcUrl: options.rpc ?? `${base}/rpc`,
    token: async () => token,
    confirm: options.confirm,
  });
}

async function connected(scenario = 'default'): Promise<PaxeerProvider> {
  const p = provider(scenario);
  await p.request({ method: 'eth_requestAccounts' });
  return p;
}

function record(p: PaxeerProvider): { event: ProviderEvent; payload: unknown }[] {
  const events: { event: ProviderEvent; payload: unknown }[] = [];
  for (const event of [
    'connect',
    'disconnect',
    'accountsChanged',
    'chainChanged',
  ] as ProviderEvent[]) {
    p.on(event, (payload) => events.push({ event, payload }));
  }
  return events;
}

async function failure(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => {
      throw new Error('expected the request to fail');
    },
    (error: unknown) => error
  );
}

class LocalKeyProvider implements Eip1193Provider {
  private readonly account = privateKeyToAccount(fixtureKey);
  private readonly listeners = new Map<ProviderEvent, Set<ProviderListener>>();

  on(event: ProviderEvent, listener: ProviderListener): this {
    const set = this.listeners.get(event) ?? new Set<ProviderListener>();
    set.add(listener);
    this.listeners.set(event, set);
    return this;
  }

  removeListener(event: ProviderEvent, listener: ProviderListener): this {
    this.listeners.get(event)?.delete(listener);
    return this;
  }

  emit(event: ProviderEvent, payload: unknown): void {
    for (const listener of this.listeners.get(event) ?? []) listener(payload);
  }

  async request(args: RequestArguments): Promise<unknown> {
    const params = (args.params ?? []) as unknown[];
    switch (args.method) {
      case 'eth_requestAccounts':
      case 'eth_accounts':
        return [this.account.address];
      case 'eth_chainId':
        return '0x7d';
      case 'personal_sign':
        return this.account.signMessage({ message: { raw: params[0] as Hex } });
      case 'eth_signTypedData_v4':
        return this.account.signTypedData(
          JSON.parse(params[1] as string) as Parameters<typeof this.account.signTypedData>[0]
        );
      case 'eth_sendTransaction': {
        const tx = params[0] as Record<string, Hex>;
        const signed = await this.account.signTransaction({
          type: 'eip1559',
          to: tx.to,
          value: BigInt(tx.value ?? '0x0'),
          data: tx.data ?? '0x',
          gas: BigInt(tx.gas!),
          maxFeePerGas: BigInt(tx.maxFeePerGas!),
          maxPriorityFeePerGas: BigInt(tx.maxPriorityFeePerGas!),
          nonce: Number(BigInt(tx.nonce!)),
          chainId: Number(BigInt(tx.chainId!)),
        });
        return keccak256(signed);
      }
      default:
        throw new UnsupportedMethodError(args.method);
    }
  }
}

async function provider_refuses_the_retired_custody_methods() {
  const confirmations: string[] = [];
  const signedIn = provider('default', {
    confirm: ({ method }) => {
      confirmations.push(method);
      return false;
    },
  });
  await signedIn.request({ method: 'eth_requestAccounts' });
  const before = seen.length;
  for (const p of [provider('default', { token: null }), provider(), signedIn]) {
    for (const method of [
      'paxeer_prepareCustody',
      'paxeer_custodyStatus',
      'paxeer_restoreCustody',
      'paxeer_recoverCustody',
      'paxeer_signCustody',
    ]) {
      for (const params of [[], [{ custody: vectors.custody }]]) {
        const err = await failure(p.request({ method, params }));
        expect(err).toBeInstanceOf(UnsupportedMethodError);
        expect(err).toMatchObject({ code: 4200, method });
      }
    }
  }
  expect(confirmations).toEqual([]);
  expect(seen).toHaveLength(before);
}

test('provider_refuses_the_retired_custody_methods', provider_refuses_the_retired_custody_methods);

async function provider_paxeer_signCustody_is_refused_before_any_request() {
  const p = await connected();
  const before = seen.length;
  for (const params of [[{ custody: vectors.custody }], [vectors.custody], ['0x']]) {
    const err = await failure(p.request({ method: 'paxeer_signCustody', params }));
    expect(err).toBeInstanceOf(UnsupportedMethodError);
    expect(err).toMatchObject({ code: 4200, method: 'paxeer_signCustody' });
    expect(seen).toHaveLength(before);
  }
}

async function provider_paxeer_prepareCustody_is_refused_before_any_rpc_read() {
  const p = await connected();
  const data =
    '0x84abac9500000000000000000000000021f7b20a555199fa73a238b1a91fd0f549068fee000000000000000000000000000000000000000000000000000000000016e360e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1' as Hex;
  const call = {
    account: vectors.address,
    chainId: 125,
    to: '0x0000000000000000000000000000000000001013',
    value: '0',
    data,
  };
  const before = seen.length;
  const err = await failure(p.request({ method: 'paxeer_prepareCustody', params: [call] }));
  expect(err).toBeInstanceOf(UnsupportedMethodError);
  expect(err).toMatchObject({ code: 4200, method: 'paxeer_prepareCustody' });
  expect(seen.slice(before).filter((r) => r.scenario === 'rpc')).toEqual([]);
  expect(seen).toHaveLength(before);
}

describe('PaxeerProvider', () => {
  it('provider_fixtures_are_signed_by_the_recorded_wallet', async () => {
    expect(privateKeyToAccount(fixtureKey).address).toBe(vectors.address);
    expect((bodyOf('wallet-me').wallet as { address: string }).address).toBe(vectors.address);
  });

  it('provider_rejects_a_configuration_missing_a_field', () => {
    const cfg = { gatewayUrl: base, rpcUrl: `${base}/rpc`, token: () => TOKEN };
    expect(() => new PaxeerProvider({ ...cfg, gatewayUrl: '' })).toThrow('gatewayUrl required');
    expect(() => new PaxeerProvider({ ...cfg, rpcUrl: '' })).toThrow('rpcUrl required');
    expect(
      () => new PaxeerProvider({ ...cfg, token: undefined as unknown as () => string })
    ).toThrow('token supplier required');
  });

  it('provider_eth_chainId_answers_0x7d_without_a_session', async () => {
    const before = seen.length;
    const p = provider('default', { token: null });
    expect(await p.request({ method: 'eth_chainId' })).toBe('0x7d');
    expect(await p.request({ method: 'net_version' })).toBe('125');
    expect(await p.request({ method: 'eth_accounts' })).toEqual([]);
    expect(seen.length).toBe(before);
  });

  it('provider_eth_requestAccounts_reads_the_wallet_and_emits_connect_and_accountsChanged', async () => {
    const p = provider();
    const events = record(p);
    const accounts = await p.request({ method: 'eth_requestAccounts' });
    expect(accounts).toEqual([vectors.address]);
    expect(await p.request({ method: 'eth_accounts' })).toEqual([vectors.address]);
    expect(p.isConnected()).toBe(true);
    expect(events).toEqual([
      { event: 'connect', payload: { chainId: '0x7d' } },
      { event: 'accountsChanged', payload: [vectors.address] },
    ]);
    const last = seen[seen.length - 1]!;
    expect(last).toMatchObject({
      method: 'GET',
      path: '/v1/wallet/me',
      authorization: `Bearer ${TOKEN}`,
    });
    await p.request({ method: 'eth_requestAccounts' });
    expect(events.length).toBe(2);
  });

  it('provider_eth_requestAccounts_provisions_a_wallet_when_none_exists', async () => {
    const before = seen.length;
    const p = provider('unprovisioned');
    expect(await p.request({ method: 'eth_requestAccounts' })).toEqual([vectors.address]);
    expect(seen.slice(before).map((s) => `${s.method} ${s.path}`)).toEqual([
      'GET /v1/wallet/me',
      'POST /v1/wallet/provision',
    ]);
  });

  it('provider_refuses_a_gateway_call_without_a_session_token', async () => {
    const before = seen.length;
    const err = await failure(
      provider('default', { token: null }).request({ method: 'eth_requestAccounts' })
    );
    expect(err).toBeInstanceOf(UnauthorizedError);
    expect(err).toMatchObject({ code: 4100, reason: 'no_token' });
    expect(seen.length).toBe(before);
  });

  it('provider_maps_an_expired_token_to_a_typed_gateway_refusal', async () => {
    const err = await failure(provider('expired').request({ method: 'eth_requestAccounts' }));
    expect(err).toBeInstanceOf(GatewayRefusalError);
    expect(err).toMatchObject({
      code: 4100,
      reason: 'unauthorized',
      status: 401,
      message: '"exp" claim timestamp check failed',
    });
  });

  it('provider_drops_accounts_when_the_gateway_rejects_the_session', async () => {
    let token: string | null = TOKEN;
    const p = new PaxeerProvider({
      gatewayUrl: `${base}/default`,
      rpcUrl: `${base}/rpc`,
      token: () => token,
    });
    await p.request({ method: 'eth_requestAccounts' });
    const events = record(p);
    rejectSession = true;
    let err: unknown;
    try {
      err = await failure(
        p.request({ method: 'personal_sign', params: [vectors.message, vectors.address] })
      );
    } finally {
      rejectSession = false;
    }
    expect(err).toMatchObject({ code: 4100, reason: 'unauthorized', status: 401 });
    expect(events).toEqual([{ event: 'accountsChanged', payload: [] }]);
    expect(await p.request({ method: 'eth_accounts' })).toEqual([]);
  });

  it('provider_signing_before_connect_is_unauthorized', async () => {
    const err = await failure(
      provider().request({ method: 'personal_sign', params: [vectors.message, vectors.address] })
    );
    expect(err).toBeInstanceOf(UnauthorizedError);
    expect(err).toMatchObject({ code: 4100, reason: 'not_connected' });
  });

  it('provider_eth_sendTransaction_forwards_decimal_fields_and_returns_the_hash', async () => {
    const p = await connected();
    const t = vectors.transaction;
    const hash = await p.request({
      method: 'eth_sendTransaction',
      params: [
        {
          from: vectors.address,
          to: t.to,
          value: toHex(BigInt(t.value)),
          data: t.data,
          gas: toHex(BigInt(t.gas)),
          maxFeePerGas: toHex(BigInt(t.maxFeePerGas)),
          maxPriorityFeePerGas: toHex(BigInt(t.maxPriorityFeePerGas)),
          nonce: toHex(t.nonce),
          chainId: '0x7d',
        },
      ],
    });
    expect(hash).toBe(bodyOf('wallet-send').tx_hash);
    const last = seen[seen.length - 1]!;
    expect(last.path).toBe('/v1/wallet/send');
    expect(last.body).toEqual({ tx: { ...t } });
  });

  it('provider_eth_sendTransaction_refuses_a_foreign_sender_and_a_foreign_chain', async () => {
    const p = await connected();
    const before = seen.length;
    const foreign = await failure(
      p.request({
        method: 'eth_sendTransaction',
        params: [
          { from: '0x3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c', to: vectors.transaction.to },
        ],
      })
    );
    expect(foreign).toMatchObject({ code: 4100, reason: 'account_mismatch' });
    const chain = await failure(
      p.request({
        method: 'eth_sendTransaction',
        params: [{ to: vectors.transaction.to, chainId: '0x1' }],
      })
    );
    expect(chain).toBeInstanceOf(ChainDisconnectedError);
    expect(chain).toMatchObject({ code: 4901, requestedChainId: 1, connectedChainId: 125 });
    const bad = await failure(
      p.request({ method: 'eth_sendTransaction', params: [{ to: '0x12' }] })
    );
    expect(bad).toBeInstanceOf(InvalidParamsError);
    expect(bad).toMatchObject({ code: -32602, field: 'to' });
    expect(seen.length).toBe(before);
  });

  it('provider_surfaces_a_policy_refusal_with_its_gateway_reason', async () => {
    const p = await connected('capped');
    const err = await failure(
      p.request({
        method: 'eth_sendTransaction',
        params: [{ to: vectors.transaction.to, value: '0x38d7ea4c68000' }],
      })
    );
    expect(err).toBeInstanceOf(GatewayRefusalError);
    expect(err).toMatchObject({ code: 4100, reason: 'TX_VALUE_CAP', status: 403 });
    expect((err as GatewayRefusalError).body).toEqual(bodyOf('refusal-tx-value-cap'));
  });

  it('provider_eth_signTypedData_v4_forwards_the_typed_data_and_returns_its_signature', async () => {
    const p = await connected();
    const signature = (await p.request({
      method: 'eth_signTypedData_v4',
      params: [vectors.address, JSON.stringify(vectors.typedData)],
    })) as Hex;
    expect(signature).toBe(bodyOf('wallet-sign-typed-data').signature);
    expect(seen[seen.length - 1]!.body).toEqual({ typedData: vectors.typedData });
    const recovered = await recoverTypedDataAddress({
      ...(vectors.typedData as Parameters<typeof recoverTypedDataAddress>[0]),
      signature,
    });
    expect(recovered).toBe(vectors.address);
    const wrongChain = {
      ...vectors.typedData,
      domain: { ...vectors.typedData.domain, chainId: 1 },
    };
    const err = await failure(
      p.request({ method: 'eth_signTypedData_v4', params: [vectors.address, wrongChain] })
    );
    expect(err).toMatchObject({ code: 4901 });
    const malformed = await failure(
      p.request({ method: 'eth_signTypedData_v4', params: [vectors.address, '{not json'] })
    );
    expect(malformed).toMatchObject({ code: -32602, field: 'typedData' });
  });

  it('provider_personal_sign_accepts_text_and_utf8_hex', async () => {
    const p = await connected();
    const hex = toHex(vectors.message);
    const fromHex = (await p.request({
      method: 'personal_sign',
      params: [hex, vectors.address],
    })) as Hex;
    expect(seen[seen.length - 1]!.body).toEqual({ message: vectors.message });
    const fromText = await p.request({
      method: 'personal_sign',
      params: [vectors.message, vectors.address],
    });
    expect(fromText).toBe(fromHex);
    expect(fromHex).toBe(bodyOf('wallet-sign-message').signature);
    expect(await recoverMessageAddress({ message: vectors.message, signature: fromHex })).toBe(
      vectors.address
    );
    const binary = await failure(
      p.request({ method: 'personal_sign', params: ['0xff', vectors.address] })
    );
    expect(binary).toMatchObject({ code: -32602, field: 'message' });
  });

  it('provider_eth_sign_refuses_an_arbitrary_digest', async () => {
    const p = await connected();
    const before = seen.length;
    const digest = keccak256(toHex('arbitrary bytes'));
    const bare = await failure(
      p.request({ method: 'eth_sign', params: [vectors.address, digest] })
    );
    expect(bare).toBeInstanceOf(InvalidParamsError);
    expect(bare).toMatchObject({ code: -32602, field: 'params' });
    const mismatched = await failure(
      p.request({ method: 'eth_sign', params: [vectors.address, digest, vectors.sponsoredBatch] })
    );
    expect(mismatched).toMatchObject({ code: 4100, reason: 'digest_mismatch' });
    const unknown = await failure(
      p.request({
        method: 'eth_sign',
        params: [vectors.address, digest, { kind: 'raw_digest', digest }],
      })
    );
    expect(unknown).toMatchObject({ code: 4100, reason: 'unknown_construction' });
    const tampered = {
      ...vectors.sponsoredBatch,
      quote: { ...vectors.sponsoredBatch.quote, tokenAmount: '400000' },
    };
    const tamperedErr = await failure(
      p.request({
        method: 'eth_sign',
        params: [vectors.address, vectors.sponsoredBatchDigest, tampered],
      })
    );
    expect(tamperedErr).toMatchObject({ code: 4100, reason: 'digest_mismatch' });
    const otherAccount = {
      ...vectors.sponsoredBatch,
      account: '0x3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c',
    };
    const otherErr = await failure(
      p.request({
        method: 'eth_sign',
        params: [vectors.address, vectors.sponsoredBatchDigest, otherAccount],
      })
    );
    expect(otherErr).toMatchObject({ code: 4100, reason: 'account_mismatch' });
    expect(seen.length).toBe(before);
  });

  it('provider_eth_sign_accepts_a_correct_sponsored_batch_and_forwards_its_fields', async () => {
    const p = await connected();
    expect(constructionDigest(toWireConstruction(vectors.sponsoredBatch))).toBe(
      vectors.sponsoredBatchDigest
    );
    const signature = (await p.request({
      method: 'eth_sign',
      params: [vectors.address, vectors.sponsoredBatchDigest, vectors.sponsoredBatch],
    })) as Hex;
    expect(signature).toBe(bodyOf('wallet-sign-digest-sponsored-batch').signature);
    const forwarded = seen[seen.length - 1]!;
    expect(forwarded.path).toBe('/v1/wallet/sign-digest');
    expect(forwarded.body).toEqual({ construction: vectors.sponsoredBatch });
    expect(JSON.stringify(forwarded.body)).not.toContain(vectors.sponsoredBatchDigest.slice(2));
    expect(await recoverAddress({ hash: vectors.sponsoredBatchDigest, signature })).toBe(
      vectors.address
    );
  });

  it('provider_eth_sign_accepts_a_correct_eip7702_authorisation', async () => {
    const p = await connected();
    const auth = vectors.eip7702Authorization;
    const signature = (await p.request({
      method: 'eth_sign',
      params: [
        vectors.address,
        vectors.eip7702AuthorizationDigest,
        { ...auth, nonce: '0x4', chainId: 125 },
      ],
    })) as Hex;
    expect(signature).toBe(bodyOf('wallet-sign-digest-eip7702').signature);
    expect(seen[seen.length - 1]!.body).toEqual({ construction: auth });
    expect(await recoverAddress({ hash: vectors.eip7702AuthorizationDigest, signature })).toBe(
      vectors.address
    );
    const zero = toWireConstruction({ ...auth, nonce: 0 });
    expect(zero.nonce).toBe('0');
    expect(constructionDigest(zero)).not.toBe(vectors.eip7702AuthorizationDigest);
    const foreignChain = await failure(
      p.request({
        method: 'eth_sign',
        params: [vectors.address, vectors.eip7702AuthorizationDigest, { ...auth, chainId: '1' }],
      })
    );
    expect(foreignChain).toMatchObject({ code: 4901 });
  });

  it(
    provider_paxeer_signCustody_is_refused_before_any_request.name,
    provider_paxeer_signCustody_is_refused_before_any_request
  );

  it('provider_refuses_unsupported_signing_methods_with_4200', async () => {
    const p = await connected();
    for (const method of [
      'eth_signTypedData',
      'eth_signTypedData_v3',
      'eth_signTransaction',
      'wallet_addEthereumChain',
    ]) {
      const err = await failure(p.request({ method, params: [] }));
      expect(err).toBeInstanceOf(UnsupportedMethodError);
      expect(err).toMatchObject({ code: 4200, method });
    }
  });

  it('provider_wallet_switchEthereumChain_accepts_only_the_connected_chain', async () => {
    const p = await connected();
    expect(
      await p.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: '0x7d' }] })
    ).toBeNull();
    const err = await failure(
      p.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: '0x1' }] })
    );
    expect(err).toMatchObject({ code: 4901, requestedChainId: 1 });
  });

  it(
    provider_paxeer_prepareCustody_is_refused_before_any_rpc_read.name,
    provider_paxeer_prepareCustody_is_refused_before_any_rpc_read
  );

  it('provider_proxies_every_other_method_as_a_read_to_the_rpc_base', async () => {
    const p = provider('default', { token: null });
    expect(await p.request({ method: 'eth_blockNumber' })).toBe('0x1a2b3c4');
    const last = seen[seen.length - 1]!;
    expect(last).toMatchObject({ scenario: 'rpc', authorization: undefined });
    expect(last.body).toMatchObject({ jsonrpc: '2.0', method: 'eth_blockNumber', params: [] });
    const err = await failure(p.request({ method: 'eth_unknownMethod', params: [] }));
    expect(err).toBeInstanceOf(RpcResponseError);
    expect(err).toMatchObject({
      code: -32601,
      message: 'the method eth_unknownMethod does not exist/is not available',
    });
  });

  it('provider_reports_4900_when_the_rpc_base_is_unreachable', async () => {
    const p = provider('default', { rpc: `${closedBase}/rpc` });
    const err = await failure(p.request({ method: 'eth_blockNumber' }));
    expect(err).toBeInstanceOf(DisconnectedError);
    expect(err).toMatchObject({ code: 4900 });
  });

  it('provider_confirm_hook_rejection_is_4001_and_sends_nothing', async () => {
    const asked: string[] = [];
    const p = provider('default', {
      confirm: (r) => {
        asked.push(r.method);
        return false;
      },
    });
    await p.request({ method: 'eth_requestAccounts' });
    const before = seen.length;
    const err = await failure(
      p.request({ method: 'personal_sign', params: [vectors.message, vectors.address] })
    );
    expect(err).toBeInstanceOf(UserRejectedRequestError);
    expect(err).toMatchObject({ code: 4001 });
    expect(asked).toEqual(['personal_sign']);
    expect(seen.length).toBe(before);
  });

  it('provider_disconnect_clears_accounts_and_emits_events', async () => {
    const p = await connected();
    const events = record(p);
    let removed = 0;
    const counter = () => {
      removed += 1;
    };
    p.on('disconnect', counter);
    p.removeListener('disconnect', counter);
    p.disconnect();
    expect(p.isConnected()).toBe(false);
    expect(events.map((e) => e.event)).toEqual(['accountsChanged', 'disconnect']);
    expect(events[0]!.payload).toEqual([]);
    expect(events[1]!.payload).toBeInstanceOf(DisconnectedError);
    expect((events[1]!.payload as ProviderRpcError).code).toBe(4900);
    expect(removed).toBe(0);
  });

  it('provider_emits_chainChanged_when_the_gateway_reports_another_chain', async () => {
    const p = new PaxeerProvider({
      gatewayUrl: `${base}/default`,
      rpcUrl: `${base}/rpc`,
      token: () => TOKEN,
      chainId: 1,
    });
    const events = record(p);
    await p.request({ method: 'eth_requestAccounts' });
    expect(events.map((e) => e.event)).toEqual(['connect', 'chainChanged', 'accountsChanged']);
    expect(events[1]!.payload).toBe('0x7d');
    expect(await p.request({ method: 'eth_chainId' })).toBe('0x7d');
  });

  it('provider_rejects_a_request_without_a_method', async () => {
    const err = await failure(provider().request({ method: '' }));
    expect(err).toMatchObject({ code: -32602, field: 'method' });
  });
});

describe('PaxeerProvider binding completion at sign-in', () => {
  const calls: { scenario: string; method: string; path: string; authorization?: string }[] = [];
  const provisionObservers = new Map<string, () => void>();
  const walletAddresses = new Map<string, Hex>();
  let bindingServer: Server;
  let bindingBase: string;
  const boundDid = `did:layerx:${'ab'.repeat(32)}`;

  function walletBody(bindingState: string, address = vectors.address): Record<string, unknown> {
    const me = bodyOf('wallet-me');
    return {
      ...me,
      wallet: {
        ...(me.wallet as Record<string, unknown>),
        address,
        did: null,
        main_account_id: null,
        binding_state: bindingState,
      },
    };
  }

  beforeAll(async () => {
    bindingServer = createServer((req, res) => {
      void (async () => {
        const [, scenario = '', ...rest] = (req.url ?? '/').split('/');
        const path = `/${rest.join('/')}`;
        await readBody(req);
        calls.push({
          scenario,
          method: req.method ?? '',
          path,
          authorization: req.headers.authorization,
        });
        if (req.headers.authorization !== `Bearer ${TOKEN}`)
          return send(res, 401, { error: 'unauthorized' });
        const [state, outcome, detail] = scenario.split('-');
        const address = walletAddresses.get(scenario) ?? vectors.address;
        const steps = calls.filter((c) => c.scenario === scenario && c.method === 'POST').length;
        if (req.method === 'GET' && path === '/v1/wallet/me') {
          if (state === 'absent') return send(res, 404, { error: 'no_wallet' });
          if (outcome === 'readerror') return send(res, 500, { error: 'wallet_read_failed' });
          return send(
            res,
            200,
            walletBody(outcome === 'retained' && steps > 0 ? 'pending' : state!, address)
          );
        }
        if (req.method === 'POST' && path === '/v1/wallet/provision') {
          provisionObservers.get(scenario)?.();
          if (
            outcome === 'unreachable' ||
            (outcome === 'retry' && detail === 'unreachable' && steps === 1)
          ) {
            req.socket.destroy();
            return;
          }
          if (outcome === 'retry' && detail === 'unavailable' && steps === 1)
            return send(res, 503, { error: 'attestor_unavailable' });
          if (outcome === 'unavailable') {
            return send(res, 503, detail === 'missing' ? {} : { error: detail });
          }
          if (outcome === 'session') return send(res, 503, { error: 'attestor_unavailable' });
          if (outcome === 'client') return send(res, Number(detail), { error: 'unauthorized' });
          if (
            outcome === 'renew' &&
            calls.filter((c) => c.scenario === scenario && c.method === 'POST').length === 1
          ) {
            return send(res, 503, { error: 'attestor_unavailable' });
          }
          if (outcome === 'refused') {
            return send(res, 409, {
              error: 'binding_refused',
              message: 'address is already bound to a different DID',
              bound_did: boundDid,
            });
          }
          return send(res, 200, {
            wallet: {
              ...(walletBody(
                outcome === 'retained' || outcome === 'retry'
                  ? 'pending'
                  : outcome === 'renew'
                    ? detail!
                    : 'bound',
                address
              ).wallet as Record<string, unknown>),
              kind: 'standard',
            },
            provisioning: { state: 'active', awaiting: null },
          });
        }
        send(res, 404, { error: 'not_found' });
      })();
    });
    await new Promise<void>((resolve) => bindingServer.listen(0, '127.0.0.1', resolve));
    bindingBase = `http://127.0.0.1:${(bindingServer.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) =>
      bindingServer.close((err) => (err ? reject(err) : resolve()))
    );
  });

  function bindingProvider(
    scenario: string,
    token: () => Promise<string> = async () => TOKEN,
    bindingMarkerStore?: BindingMarkerStore
  ): PaxeerProvider {
    return new PaxeerProvider({
      gatewayUrl: `${bindingBase}/${scenario}`,
      rpcUrl: `${base}/rpc`,
      token,
      bindingMarkerStore,
    });
  }

  function callsFor(scenario: string): string[] {
    return calls.filter((c) => c.scenario === scenario).map((c) => `${c.method} ${c.path}`);
  }

  function markerStore(): BindingMarkerStore & { keys: Set<string> } {
    const keys = new Set<string>();
    return {
      keys,
      has: (key) => keys.has(key),
      set: (key) => {
        keys.add(key);
      },
    };
  }

  async function provider_eth_requestAccounts_sends_the_binding_step_once_in_a_browser_session_for_a_wallet_that_stays_unbound() {
    for (const state of ['pending', 'unbound']) {
      const scenario = `${state}-retained-once`;
      const markers = markerStore();
      const firstPage = bindingProvider(scenario, undefined, markers);
      const nextPage = bindingProvider(scenario, undefined, markers);
      for (const p of [firstPage, firstPage, nextPage]) {
        expect(await p.request({ method: 'eth_requestAccounts' })).toEqual([vectors.address]);
        expect(p.isConnected()).toBe(true);
        expect(p.bindingStatus()).toEqual({ state: 'pending', code: null, retriable: false });
        p.disconnect();
      }
      expect(callsFor(scenario)).toEqual([
        'GET /v1/wallet/me',
        'POST /v1/wallet/provision',
        'GET /v1/wallet/me',
        'GET /v1/wallet/me',
      ]);
      expect([...markers.keys]).toEqual([
        JSON.stringify([`${bindingBase}/${scenario}`, vectors.address.toLowerCase()]),
      ]);
    }
  }
  test(
    provider_eth_requestAccounts_sends_the_binding_step_once_in_a_browser_session_for_a_wallet_that_stays_unbound.name,
    provider_eth_requestAccounts_sends_the_binding_step_once_in_a_browser_session_for_a_wallet_that_stays_unbound
  );

  async function provider_eth_requestAccounts_sends_the_binding_step_again_after_a_step_that_failed() {
    for (const outcome of ['unavailable', 'unreachable']) {
      const scenario = `pending-retry-${outcome}`;
      const markers = markerStore();
      const p = bindingProvider(scenario, undefined, markers);
      expect(await p.request({ method: 'eth_requestAccounts' })).toEqual([vectors.address]);
      expect(p.bindingStatus()).toEqual({
        state: 'pending',
        code: outcome === 'unavailable' ? 'attestor_unavailable' : 'unreachable',
        retriable: true,
      });
      expect(markers.keys.size).toBe(0);
      for (let request = 0; request < 2; request += 1) {
        expect(await p.request({ method: 'eth_requestAccounts' })).toEqual([vectors.address]);
        expect(p.bindingStatus()).toEqual({ state: 'pending', code: null, retriable: false });
      }
      expect(markers.keys.size).toBe(1);
      expect(callsFor(scenario)).toEqual([
        'GET /v1/wallet/me',
        'POST /v1/wallet/provision',
        'GET /v1/wallet/me',
        'POST /v1/wallet/provision',
        'GET /v1/wallet/me',
      ]);
    }
  }
  test(
    provider_eth_requestAccounts_sends_the_binding_step_again_after_a_step_that_failed.name,
    provider_eth_requestAccounts_sends_the_binding_step_again_after_a_step_that_failed
  );

  async function provider_eth_requestAccounts_posts_the_creation_call_only_where_the_read_says_that_there_is_no_wallet() {
    const markers = markerStore();
    const existing = 'unbound-retained-marked';
    markers.set(JSON.stringify([`${bindingBase}/${existing}`, vectors.address.toLowerCase()]));
    const p = bindingProvider(existing, undefined, markers);
    expect(await p.request({ method: 'eth_requestAccounts' })).toEqual([vectors.address]);
    expect(p.bindingStatus()).toEqual({ state: 'unbound', code: null, retriable: false });
    expect(callsFor(existing)).toEqual(['GET /v1/wallet/me']);

    const absent = 'absent-created';
    markers.set(JSON.stringify([`${bindingBase}/${absent}`, vectors.address.toLowerCase()]));
    const created = bindingProvider(absent, undefined, markers);
    expect(await created.request({ method: 'eth_requestAccounts' })).toEqual([vectors.address]);
    expect(created.isConnected()).toBe(true);
    expect(callsFor(absent)).toEqual(['GET /v1/wallet/me', 'POST /v1/wallet/provision']);

    const readError = 'pending-readerror';
    const failed = bindingProvider(readError, undefined, markers);
    const error = await failure(failed.request({ method: 'eth_requestAccounts' }));
    expect(error).toBeInstanceOf(GatewayRefusalError);
    expect(error).toMatchObject({ status: 500 });
    expect(failed.isConnected()).toBe(false);
    expect(callsFor(readError)).toEqual(['GET /v1/wallet/me']);
    expect(markers.keys.size).toBe(2);
  }
  test(
    provider_eth_requestAccounts_posts_the_creation_call_only_where_the_read_says_that_there_is_no_wallet.name,
    provider_eth_requestAccounts_posts_the_creation_call_only_where_the_read_says_that_there_is_no_wallet
  );

  async function provider_eth_requestAccounts_sends_no_step_for_a_bound_wallet() {
    const scenario = 'bound-marker';
    const markers = markerStore();
    const p = bindingProvider(scenario, undefined, markers);
    expect(await p.request({ method: 'eth_requestAccounts' })).toEqual([vectors.address]);
    expect(p.bindingStatus()).toEqual({ state: 'bound', code: null, retriable: false });
    expect(callsFor(scenario)).toEqual(['GET /v1/wallet/me']);
    expect(markers.keys.size).toBe(0);
  }
  test(
    provider_eth_requestAccounts_sends_no_step_for_a_bound_wallet.name,
    provider_eth_requestAccounts_sends_no_step_for_a_bound_wallet
  );

  async function provider_binding_marker_is_held_for_one_gateway_and_one_wallet() {
    const markers = markerStore();
    const scenario = 'pending-retained-scoped';
    const otherGateway = 'pending-retained-other';
    const otherAddress = vectors.eip7702Authorization.address;
    expect(otherAddress.toLowerCase()).not.toBe(vectors.address.toLowerCase());
    const first = bindingProvider(scenario, undefined, markers);
    expect(await first.request({ method: 'eth_requestAccounts' })).toEqual([vectors.address]);
    const anotherGateway = bindingProvider(otherGateway, undefined, markers);
    expect(await anotherGateway.request({ method: 'eth_requestAccounts' })).toEqual([
      vectors.address,
    ]);

    const lowerAddress = vectors.address.toLowerCase() as Hex;
    walletAddresses.set(scenario, lowerAddress);
    const sameWallet = new PaxeerProvider({
      gatewayUrl: `${bindingBase}/${scenario}/`,
      rpcUrl: `${base}/rpc`,
      token: () => TOKEN,
      bindingMarkerStore: markers,
    });
    expect(await sameWallet.request({ method: 'eth_requestAccounts' })).toEqual([lowerAddress]);
    expect(sameWallet.bindingStatus()).toEqual({ state: 'pending', code: null, retriable: false });
    walletAddresses.set(scenario, otherAddress);
    const anotherWallet = bindingProvider(scenario, undefined, markers);
    expect(await anotherWallet.request({ method: 'eth_requestAccounts' })).toEqual([otherAddress]);
    expect(anotherWallet.bindingStatus()).toEqual({
      state: 'pending',
      code: null,
      retriable: false,
    });
    expect(callsFor(scenario)).toEqual([
      'GET /v1/wallet/me',
      'POST /v1/wallet/provision',
      'GET /v1/wallet/me',
      'GET /v1/wallet/me',
      'POST /v1/wallet/provision',
    ]);
    expect(callsFor(otherGateway)).toEqual(['GET /v1/wallet/me', 'POST /v1/wallet/provision']);
    expect([...markers.keys].sort()).toEqual(
      [
        JSON.stringify([`${bindingBase}/${scenario}`, vectors.address.toLowerCase()]),
        JSON.stringify([`${bindingBase}/${otherGateway}`, vectors.address.toLowerCase()]),
        JSON.stringify([`${bindingBase}/${scenario}`, otherAddress.toLowerCase()]),
      ].sort()
    );

    for (const operation of ['has', 'set']) {
      const throwingScenario = `pending-retained-throws_${operation}`;
      const throwingMarkers: BindingMarkerStore = {
        has: () => {
          if (operation === 'has') throw new Error('marker storage unavailable');
          return false;
        },
        set: () => {
          throw new Error('marker storage unavailable');
        },
      };
      const p = bindingProvider(throwingScenario, undefined, throwingMarkers);
      for (let request = 0; request < 2; request += 1) {
        expect(await p.request({ method: 'eth_requestAccounts' })).toEqual([vectors.address]);
        expect(p.isConnected()).toBe(true);
        expect(p.bindingStatus()).toEqual({ state: 'pending', code: null, retriable: false });
      }
      expect(callsFor(throwingScenario)).toEqual([
        'GET /v1/wallet/me',
        'POST /v1/wallet/provision',
        'GET /v1/wallet/me',
      ]);
    }
  }
  test(
    provider_binding_marker_is_held_for_one_gateway_and_one_wallet.name,
    provider_binding_marker_is_held_for_one_gateway_and_one_wallet
  );

  async function provider_eth_requestAccounts_connects_an_existing_wallet_when_the_binding_step_answers_503() {
    for (const state of ['unbound', 'pending']) {
      for (const [code, retriable] of [
        ['gas_station_unconfigured', false],
        ['provision_in_progress', true],
        ['custody_inventory_pending', true],
        ['gas_station_unavailable', true],
        ['attestor_unavailable', true],
        ['custody_authority_unavailable', true],
        ['attestors_unconfigured', false],
        ['other_service_error', false],
      ] as const) {
        const scenario = `${state}-unavailable-${code}`;
        const p = bindingProvider(scenario);
        const events = record(p);
        const before = callsFor(scenario).length;
        expect(p.bindingStatus()).toEqual({ state: null, code: null, retriable: false });
        expect(callsFor(scenario)).toHaveLength(before);
        expect(await p.request({ method: 'eth_requestAccounts' })).toEqual([vectors.address]);
        expect(p.isConnected()).toBe(true);
        expect(await p.request({ method: 'eth_accounts' })).toEqual([vectors.address]);
        expect(events).toEqual([
          { event: 'connect', payload: { chainId: '0x7d' } },
          { event: 'accountsChanged', payload: [vectors.address] },
        ]);
        expect(p.bindingStatus()).toEqual({ state, code, retriable });
        const snapshot = p.bindingStatus();
        snapshot.code = 'changed';
        expect(p.bindingStatus()).toEqual({ state, code, retriable });
        expect(callsFor(scenario).slice(before)).toEqual([
          'GET /v1/wallet/me',
          'POST /v1/wallet/provision',
        ]);
        p.disconnect();
        expect(p.bindingStatus()).toEqual({ state: null, code: null, retriable: false });
      }
    }
  }
  test(
    provider_eth_requestAccounts_connects_an_existing_wallet_when_the_binding_step_answers_503.name,
    provider_eth_requestAccounts_connects_an_existing_wallet_when_the_binding_step_answers_503
  );

  async function provider_eth_requestAccounts_connects_an_existing_wallet_when_the_gateway_cannot_be_reached_for_the_binding_step() {
    for (const state of ['unbound', 'pending']) {
      const scenario = `${state}-unreachable`;
      const p = bindingProvider(scenario);
      const events = record(p);
      expect(await p.request({ method: 'eth_requestAccounts' })).toEqual([vectors.address]);
      expect(p.isConnected()).toBe(true);
      expect(await p.request({ method: 'eth_accounts' })).toEqual([vectors.address]);
      expect(events.map((event) => event.event)).toEqual(['connect', 'accountsChanged']);
      expect(p.bindingStatus()).toEqual({ state, code: 'unreachable', retriable: true });
      expect(callsFor(scenario)).toEqual(['GET /v1/wallet/me', 'POST /v1/wallet/provision']);
    }
  }
  test(
    provider_eth_requestAccounts_connects_an_existing_wallet_when_the_gateway_cannot_be_reached_for_the_binding_step.name,
    provider_eth_requestAccounts_connects_an_existing_wallet_when_the_gateway_cannot_be_reached_for_the_binding_step
  );

  async function provider_bindingStatus_is_renewed_by_the_next_requestAccounts() {
    for (const state of ['bound', 'pending']) {
      const scenario = `unbound-renew-${state}`;
      const p = bindingProvider(scenario);
      const events = record(p);
      expect(await p.request({ method: 'eth_requestAccounts' })).toEqual([vectors.address]);
      expect(p.bindingStatus()).toEqual({
        state: 'unbound',
        code: 'attestor_unavailable',
        retriable: true,
      });
      expect(await p.request({ method: 'eth_requestAccounts' })).toEqual([vectors.address]);
      expect(p.bindingStatus()).toEqual({ state, code: null, retriable: false });
      expect(callsFor(scenario)).toEqual([
        'GET /v1/wallet/me',
        'POST /v1/wallet/provision',
        'GET /v1/wallet/me',
        'POST /v1/wallet/provision',
      ]);
      expect(events.map((event) => event.event)).toEqual(['connect', 'accountsChanged']);
    }
  }
  test(
    provider_bindingStatus_is_renewed_by_the_next_requestAccounts.name,
    provider_bindingStatus_is_renewed_by_the_next_requestAccounts
  );

  async function provider_eth_requestAccounts_throws_a_typed_error_when_no_wallet_exists_and_provision_is_refused_by_the_service() {
    for (const [gatewayCode, retriable] of [
      ['gas_station_unconfigured', false],
      ['attestor_unavailable', true],
      ['gas_station_unavailable', true],
      ['attestors_unconfigured', false],
      ['provision_in_progress', true],
      ['custody_inventory_pending', true],
      ['custody_authority_unavailable', true],
      ['other_service_error', false],
      ['', false],
    ] as const) {
      const scenario = `absent-unavailable-${gatewayCode || 'missing'}`;
      const p = bindingProvider(scenario);
      const events = record(p);
      const err = await failure(p.request({ method: 'eth_requestAccounts' }));
      expect(err).toBeInstanceOf(WalletProvisionUnavailableError);
      expect(err).toBeInstanceOf(ProviderRpcError);
      expect(err).toMatchObject({
        name: 'WalletProvisionUnavailableError',
        code: new DisconnectedError().code,
        gatewayCode,
        status: 503,
        retriable,
        data: { gatewayCode, status: 503, retriable },
      });
      expect(p.isConnected()).toBe(false);
      expect(await p.request({ method: 'eth_accounts' })).toEqual([]);
      expect(events).toEqual([]);
      expect(p.bindingStatus()).toEqual({ state: null, code: null, retriable: false });
      expect(callsFor(scenario)).toEqual(['GET /v1/wallet/me', 'POST /v1/wallet/provision']);
    }
  }
  test(
    provider_eth_requestAccounts_throws_a_typed_error_when_no_wallet_exists_and_provision_is_refused_by_the_service.name,
    provider_eth_requestAccounts_throws_a_typed_error_when_no_wallet_exists_and_provision_is_refused_by_the_service
  );

  async function provider_eth_requestAccounts_keeps_client_errors_of_the_binding_step_as_errors() {
    for (const state of ['unbound', 'pending']) {
      for (const status of [400, 401, 403, 404, 409, 422, 429]) {
        const scenario = `${state}-client-${status}`;
        const p = bindingProvider(scenario);
        const events = record(p);
        const err = await failure(p.request({ method: 'eth_requestAccounts' }));
        expect(err).toBeInstanceOf(GatewayRefusalError);
        expect(err).toMatchObject({ status });
        expect(p.isConnected()).toBe(false);
        expect(await p.request({ method: 'eth_accounts' })).toEqual([]);
        expect(events).toEqual([]);
        expect(callsFor(scenario)).toEqual(['GET /v1/wallet/me', 'POST /v1/wallet/provision']);
      }
    }
  }
  test(
    provider_eth_requestAccounts_keeps_client_errors_of_the_binding_step_as_errors.name,
    provider_eth_requestAccounts_keeps_client_errors_of_the_binding_step_as_errors
  );

  async function provider_binding_failure_preserves_session_change_and_disconnect_checks() {
    for (const change of ['token', 'disconnect']) {
      const scenario = `unbound-session-${change}`;
      let token = TOKEN;
      const p = bindingProvider(scenario, async () => token);
      const events = record(p);
      provisionObservers.set(scenario, () => {
        if (change === 'token') token = `${TOKEN}-renewed`;
        else p.disconnect();
      });
      try {
        const err = await failure(p.request({ method: 'eth_requestAccounts' }));
        expect(err).toBeInstanceOf(UnauthorizedError);
        expect(err).toMatchObject({ reason: 'session_changed', code: 4100 });
        expect(p.isConnected()).toBe(false);
        expect(await p.request({ method: 'eth_accounts' })).toEqual([]);
        expect(events.filter((event) => event.event === 'connect')).toEqual([]);
        expect(p.bindingStatus()).toEqual({ state: null, code: null, retriable: false });
        expect(callsFor(scenario)).toEqual(['GET /v1/wallet/me', 'POST /v1/wallet/provision']);
      } finally {
        provisionObservers.delete(scenario);
      }
    }
  }
  test(
    provider_binding_failure_preserves_session_change_and_disconnect_checks.name,
    provider_binding_failure_preserves_session_change_and_disconnect_checks
  );

  async function provider_bindingStatus_reports_a_bound_wallet_without_provision() {
    const scenario = 'bound-status';
    const p = bindingProvider(scenario);
    const before = callsFor(scenario).length;
    expect(p.bindingStatus()).toEqual({ state: null, code: null, retriable: false });
    expect(callsFor(scenario)).toHaveLength(before);
    expect(await p.request({ method: 'eth_requestAccounts' })).toEqual([vectors.address]);
    expect(p.bindingStatus()).toEqual({ state: 'bound', code: null, retriable: false });
    expect(callsFor(scenario)).toEqual(['GET /v1/wallet/me']);
  }
  test(
    provider_bindingStatus_reports_a_bound_wallet_without_provision.name,
    provider_bindingStatus_reports_a_bound_wallet_without_provision
  );

  it('provider_eth_requestAccounts_completes_an_unbound_wallet_binding_with_the_user_token', async () => {
    const p = bindingProvider('unbound');
    expect(await p.request({ method: 'eth_requestAccounts' })).toEqual([vectors.address]);
    expect(callsFor('unbound')).toEqual(['GET /v1/wallet/me', 'POST /v1/wallet/provision']);
    expect(
      calls
        .filter((c) => c.scenario === 'unbound')
        .every((c) => c.authorization === `Bearer ${TOKEN}`)
    ).toBe(true);
    expect(p.isConnected()).toBe(true);
  });

  it('provider_eth_requestAccounts_resumes_a_pending_wallet_binding', async () => {
    const p = bindingProvider('pending');
    const events = record(p);
    expect(await p.request({ method: 'eth_requestAccounts' })).toEqual([vectors.address]);
    expect(callsFor('pending')).toEqual(['GET /v1/wallet/me', 'POST /v1/wallet/provision']);
    expect(events.map((e) => e.event)).toEqual(['connect', 'accountsChanged']);
  });

  it('provider_eth_requestAccounts_makes_no_provision_call_for_a_bound_wallet', async () => {
    const p = bindingProvider('bound');
    expect(await p.request({ method: 'eth_requestAccounts' })).toEqual([vectors.address]);
    expect(callsFor('bound')).toEqual(['GET /v1/wallet/me']);
  });

  it('provider_eth_requestAccounts_surfaces_a_refused_binding_as_a_typed_error', async () => {
    const p = bindingProvider('pending-refused');
    const err = await failure(p.request({ method: 'eth_requestAccounts' }));
    expect(err).toBeInstanceOf(BindingRefusedError);
    expect(err).toBeInstanceOf(ProviderRpcError);
    expect(err).toMatchObject({
      name: 'BindingRefusedError',
      code: -32603,
      boundDid,
      message: 'address is already bound to a different DID',
      data: { reason: 'binding_refused', bound_did: boundDid },
    });
    expect(callsFor('pending-refused')).toEqual(['GET /v1/wallet/me', 'POST /v1/wallet/provision']);
    expect(p.isConnected()).toBe(false);
    expect(await p.request({ method: 'eth_accounts' })).toEqual([]);
  });
});

describe('gas station through PaxeerProvider', () => {
  const paymaster = `0x${'5f'.repeat(20)}` as Hex;

  function vectorBatch(): SponsoredBatch {
    const v = vectors.sponsoredBatch;
    return {
      chainId: BigInt(v.chainId),
      account: v.account,
      nonce: BigInt(v.nonce),
      calls: v.calls.map((call) => ({ to: call.to, value: BigInt(call.value), data: call.data })),
      quote: {
        sponsor: v.quote.sponsor,
        token: v.quote.token,
        maxTokenAmount: BigInt(v.quote.maxTokenAmount),
        tokenAmount: BigInt(v.quote.tokenAmount),
        deadline: BigInt(v.quote.deadline),
        quoteNonce: BigInt(v.quote.quoteNonce),
        gasCost: BigInt(v.quote.gasCost),
        decimals: SIDIORA_DECIMALS,
      },
    };
  }

  async function station(asked: { method: string; params: readonly unknown[] }[]) {
    const p = new PaxeerProvider({
      gatewayUrl: `${base}/default`,
      rpcUrl: `${base}/rpc`,
      token: () => TOKEN,
      confirm: (request) => {
        asked.push(request);
        return true;
      },
    });
    await p.request({ method: 'eth_requestAccounts' });
    const module = gasStation(p, {
      chainId: 125n,
      sponsor: vectors.sponsoredBatch.quote.sponsor,
      paymaster,
      quoteUrl: `${base}/quote`,
    });
    return { p, module };
  }

  it('provider_gas_station_digest_equals_the_agent_sdk_and_the_recorded_vector', async () => {
    const { module } = await station([]);
    const batch = vectorBatch();
    const digest = module.digest(batch);
    expect(digest).toBe(vectors.sponsoredBatchDigest);
    const agent = agentBatchDigest(batch);
    expect(agent).toEqual({ ok: true, value: digest });
    expect(constructionDigest(toWireConstruction(module.construction(batch)))).toBe(digest);
  });

  it('provider_gas_station_sign_is_accepted_and_forwards_only_the_fields', async () => {
    const asked: { method: string; params: readonly unknown[] }[] = [];
    const { module } = await station(asked);
    const batch = vectorBatch();
    const before = seen.length;
    const signature = (await module.sign(batch)) as Hex;
    expect(signature).toBe(
      String(bodyOf('wallet-sign-digest-sponsored-batch').signature).toLowerCase()
    );
    const construction = module.construction(batch);
    expect(
      asked.filter((request) => request.method === 'eth_sign').map((request) => request.params)
    ).toEqual([[construction.account, vectors.sponsoredBatchDigest, construction]]);
    const forwarded = seen.slice(before);
    expect(forwarded).toHaveLength(1);
    expect(forwarded[0]).toMatchObject({
      method: 'POST',
      path: '/v1/wallet/sign-digest',
      body: { construction },
    });
    expect(JSON.stringify(forwarded[0]!.body)).not.toContain(vectors.sponsoredBatchDigest.slice(2));
    expect(await recoverAddress({ hash: module.digest(batch), signature })).toBe(vectors.address);
  });

  it('provider_gas_station_sign_parameters_with_an_altered_digest_or_field_are_refused', async () => {
    const asked: { method: string; params: readonly unknown[] }[] = [];
    const { p, module } = await station(asked);
    const batch = vectorBatch();
    await module.sign(batch);
    const [address, digest, construction] = asked.find((request) => request.method === 'eth_sign')!
      .params as [Hex, Hex, ReturnType<typeof module.construction>];
    const before = seen.length;
    const alteredDigest = `${digest.slice(0, -1)}${digest.endsWith('0') ? '1' : '0'}` as Hex;
    const wrongDigest = await failure(
      p.request({ method: 'eth_sign', params: [address, alteredDigest, construction] })
    );
    expect(wrongDigest).toBeInstanceOf(UnauthorizedError);
    expect(wrongDigest).toMatchObject({ code: 4100, reason: 'digest_mismatch' });
    const alteredField = {
      ...construction,
      quote: { ...construction.quote, tokenAmount: '311401' },
    };
    const wrongField = await failure(
      p.request({ method: 'eth_sign', params: [address, digest, alteredField] })
    );
    expect(wrongField).toBeInstanceOf(UnauthorizedError);
    expect(wrongField).toMatchObject({ code: 4100, reason: 'digest_mismatch' });
    const alteredCall = { ...construction, calls: [...construction.calls].reverse() };
    const wrongCall = await failure(
      p.request({ method: 'eth_sign', params: [address, digest, alteredCall] })
    );
    expect(wrongCall).toMatchObject({ code: 4100, reason: 'digest_mismatch' });
    const bare = await failure(p.request({ method: 'eth_sign', params: [address, digest] }));
    expect(bare).toMatchObject({ code: -32602, field: 'params' });
    const reordered = await failure(
      p.request({ method: 'eth_sign', params: [address, construction] })
    );
    expect(reordered).toBeInstanceOf(InvalidParamsError);
    expect(reordered).toMatchObject({ code: -32602, field: 'params' });
    const malformedDigest = await failure(
      p.request({ method: 'eth_sign', params: [address, construction, construction] })
    );
    expect(malformedDigest).toMatchObject({ code: -32602, field: 'digest' });
    expect(seen.length).toBe(before);
    const foreign = await failure(
      module.sign({ ...batch, account: '0x3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c' })
    );
    expect(foreign).toBeInstanceOf(GasStationError);
    expect(foreign).toMatchObject({
      code: 'refused',
      field: 'session_changed',
      refusal: { code: 'refused', field: 'session_changed' },
    });
    const foreignProvider = await failure(
      p.request({
        method: 'eth_sign',
        params: ['0x3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c', digest, construction],
      })
    );
    expect(foreignProvider).toBeInstanceOf(UnauthorizedError);
    expect(foreignProvider).toMatchObject({ code: 4100, reason: 'account_mismatch' });
    expect(seen.length).toBe(before);
  });
});

async function provider_sponsored_status_answers_the_sequencer_rung() {
  const status = {
    account: vectors.address,
    sponsor: vectors.sponsoredBatch.quote.sponsor,
    quoteNonce: vectors.sponsoredBatch.quote.quoteNonce,
    relayerSignature: bodyOf('wallet-sign-digest-sponsored-batch').signature,
  };
  const station = {
    state: 'quoted',
    deadline: vectors.sponsoredBatch.quote.deadline,
    submission: null,
    replacement: null,
    completion: null,
  };
  const pendingAnswer = { status: 'pending', tx_hash: null, station };
  const statusFixture: Fixture = {
    scenario: 'sponsored-status',
    method: 'POST',
    path: '/v1/wallet/sponsored/status',
    status: 200,
    body: pendingAnswer,
  };
  const receiptFixture: Fixture = {
    scenario: 'rpc',
    method: 'pax_sequencerReceipt',
    status: 200,
    body: { jsonrpc: '2.0', result: null },
  };
  fixtures.push(statusFixture, receiptFixture);
  try {
    const p = await connected('sponsored-status');
    const before = seen.length;
    expect(await p.request({ method: 'paxeer_sponsoredStatus', params: [status] })).toEqual({
      ...pendingAnswer,
      rung: null,
    });
    expect(seen.slice(before)).toEqual([
      {
        method: 'POST',
        path: '/v1/wallet/sponsored/status',
        scenario: 'sponsored-status',
        authorization: `Bearer ${TOKEN}`,
        body: status,
      },
    ]);

    const txHash = sequencerFixtures.submitted.txHash;
    const submittedAnswer = {
      status: 'pending',
      tx_hash: txHash,
      station: {
        ...station,
        state: 'pending',
        submission: { sponsorNonce: '0', transactionHash: txHash },
      },
    };
    statusFixture.body = submittedAnswer;
    const receipts = [
      sequencerFixtures.submitted,
      sequencerReceipted,
      sequencerFixtures.committed,
      null,
    ];
    for (const [index, receipt] of receipts.entries()) {
      const askedHash = receipt?.txHash ?? txHash;
      const statusAnswer = {
        ...submittedAnswer,
        tx_hash: askedHash,
        station: {
          ...submittedAnswer.station,
          submission: { sponsorNonce: '0', transactionHash: askedHash },
        },
      };
      statusFixture.body = statusAnswer;
      receiptFixture.body = { jsonrpc: '2.0', result: receipt };
      const beforeRead = seen.length;
      expect(await p.request({ method: 'paxeer_sponsoredStatus', params: [status] })).toEqual({
        ...statusAnswer,
        rung: receipt === null ? null : receipt.rung,
      });
      expect(seen.slice(beforeRead)).toEqual([
        {
          method: 'POST',
          path: '/v1/wallet/sponsored/status',
          scenario: 'sponsored-status',
          authorization: `Bearer ${TOKEN}`,
          body: status,
        },
        {
          method: 'POST',
          path: '/',
          scenario: 'rpc',
          authorization: undefined,
          body: {
            jsonrpc: '2.0',
            id: index === 0 ? 1 : index === 1 ? 2 : index === 2 ? 5 : 8,
            method: 'pax_sequencerReceipt',
            params: [askedHash],
          },
        },
        ...(receipt && receipt.rung !== 'submitted'
          ? [
              { method: 'px_getReceiptKeys', params: [] },
              { method: 'eth_getRawTransactionByHash', params: [askedHash] },
            ].map((call, offset) => ({
              method: 'POST',
              path: '/',
              scenario: 'rpc',
              authorization: undefined,
              body: { jsonrpc: '2.0', id: (index === 1 ? 3 : 6) + offset, ...call },
            }))
          : []),
      ]);
    }

    receiptFixture.body = {
      jsonrpc: '2.0',
      error: { code: -32603, message: 'sequencer unavailable' },
    };
    await expect(
      p.request({ method: 'paxeer_sponsoredStatus', params: [status] })
    ).rejects.toMatchObject({
      code: -32603,
      message: 'sequencer unavailable',
    });
  } finally {
    fixtures.splice(fixtures.indexOf(statusFixture), 1);
    fixtures.splice(fixtures.indexOf(receiptFixture), 1);
  }
}

test(
  provider_sponsored_status_answers_the_sequencer_rung.name,
  provider_sponsored_status_answers_the_sequencer_rung
);

async function provider_send_transaction_receipted_answers_the_receipted_sequencer_receipt() {
  const confirmations: string[] = [];
  const p = provider('sequencer', {
    rpc: `${base}/sequencer/rpc`,
    confirm: ({ method }) => {
      confirmations.push(method);
      return true;
    },
  });
  await p.request({ method: 'eth_requestAccounts' });
  const before = seen.length;
  const answer = await p.request({
    method: 'paxeer_sendTransactionReceipted',
    params: [{ from: vectors.address, ...vectors.transaction }],
  });
  expect(answer).toEqual(authenticatedReceipt(sequencerReceipted));
  expect(answer).toMatchObject({ rung: 'receipted', txHash: sequencerFixtures.submitted.txHash });
  expect(confirmations).toEqual(['paxeer_sendTransactionReceipted']);
  expect(seen.slice(before)).toEqual([
    {
      method: 'GET',
      path: '/healthz',
      scenario: 'sequencer',
      authorization: `Bearer ${TOKEN}`,
      body: undefined,
    },
    {
      method: 'POST',
      path: '/v1/wallet/send',
      scenario: 'sequencer',
      authorization: `Bearer ${TOKEN}`,
      body: { tx: { ...vectors.transaction } },
    },
    ...[1, 2].map((id) => ({
      method: 'POST',
      path: '/rpc',
      scenario: 'sequencer',
      authorization: undefined,
      body: {
        jsonrpc: '2.0',
        id,
        method: 'pax_sequencerReceipt',
        params: [sequencerFixtures.submitted.txHash],
      },
    })),
    ...[
      { method: 'px_getReceiptKeys', params: [] },
      { method: 'eth_getRawTransactionByHash', params: [sequencerReceipted.txHash] },
    ].map((call, index) => ({
      method: 'POST',
      path: '/rpc',
      scenario: 'sequencer',
      authorization: undefined,
      body: { jsonrpc: '2.0', id: index + 3, ...call },
    })),
  ]);
  const rejected = provider('sequencer', { confirm: () => false });
  await rejected.request({ method: 'eth_requestAccounts' });
  const beforeRejected = seen.length;
  await expect(
    rejected.request({ method: 'paxeer_sendTransactionReceipted', params: [vectors.transaction] })
  ).rejects.toBeInstanceOf(UserRejectedRequestError);
  expect(seen).toHaveLength(beforeRejected);
}

async function provider_eth_send_transaction_still_answers_only_the_hash() {
  const p = provider('sequencer', { rpc: `${base}/sequencer/rpc` });
  await p.request({ method: 'eth_requestAccounts' });
  const before = seen.length;
  const answer = await p.request({ method: 'eth_sendTransaction', params: [vectors.transaction] });
  expect(answer).toBe(sequencerFixtures.submitted.txHash);
  expect(typeof answer).toBe('string');
  expect(seen.slice(before)).toEqual([
    {
      method: 'GET',
      path: '/healthz',
      scenario: 'sequencer',
      authorization: `Bearer ${TOKEN}`,
      body: undefined,
    },
    {
      method: 'POST',
      path: '/v1/wallet/send',
      scenario: 'sequencer',
      authorization: `Bearer ${TOKEN}`,
      body: { tx: { ...vectors.transaction } },
    },
  ]);
}

test(
  provider_send_transaction_receipted_answers_the_receipted_sequencer_receipt.name,
  provider_send_transaction_receipted_answers_the_receipted_sequencer_receipt
);
test(
  provider_eth_send_transaction_still_answers_only_the_hash.name,
  provider_eth_send_transaction_still_answers_only_the_hash
);

describe('WalletInterface', () => {
  async function script(wallet: WalletInterface): Promise<unknown[]> {
    const t = vectors.transaction;
    return [
      await wallet.accounts(),
      await wallet.chainId(),
      await wallet.signMessage(vectors.message),
      await wallet.signTypedData(vectors.typedData),
      await wallet.sendTransaction({
        to: t.to,
        value: BigInt(t.value),
        data: t.data,
        gas: BigInt(t.gas),
        maxFeePerGas: BigInt(t.maxFeePerGas),
        maxPriorityFeePerGas: BigInt(t.maxPriorityFeePerGas),
        nonce: t.nonce,
        chainId: t.chainId,
      }),
    ];
  }

  it('provider_parity_between_the_embedded_and_an_injected_provider', async () => {
    const embedded = new WalletInterface(provider());
    const injected = new WalletInterface(new LocalKeyProvider());
    expect(embedded.mode).toBe('embedded');
    expect(injected.mode).toBe('injected');
    const a = await script(embedded);
    const b = await script(injected);
    expect(a).toEqual(b);
    expect(a[0]).toEqual([vectors.address]);
    expect(a[1]).toBe(125);
    expect(a[4]).toBe(bodyOf('wallet-send').tx_hash);
  });

  it('provider_wallet_signCustody_is_refused_on_injected_providers', async () => {
    const embeddedProvider = provider();
    for (const wallet of [
      new WalletInterface(new LocalKeyProvider()),
      new WalletInterface(embeddedProvider),
    ]) {
      expect(Reflect.get(wallet, 'signCustody')).toBeUndefined();
      expect('signCustody' in wallet).toBe(false);
    }
    const before = seen.length;
    await expect(
      embeddedProvider.request({ method: 'paxeer_signCustody', params: [vectors.custody] })
    ).rejects.toBeInstanceOf(UnsupportedMethodError);
    await expect(
      embeddedProvider.request({ method: 'paxeer_prepareCustody', params: [] })
    ).rejects.toMatchObject({ code: 4200 });
    expect(seen).toHaveLength(before);
  });

  it('provider_wallet_on_and_off_reach_the_underlying_provider', async () => {
    const local = new LocalKeyProvider();
    const wallet = new WalletInterface(local);
    const got: unknown[] = [];
    const listener = (payload: unknown) => got.push(payload);
    wallet.on('accountsChanged', listener);
    local.emit('accountsChanged', [vectors.address]);
    wallet.off('accountsChanged', listener);
    local.emit('accountsChanged', []);
    expect(got).toEqual([[vectors.address]]);
  });
});

function provider_send_response_is_bound_to_chain_and_signer() {
  const answer = { tx_hash: `0x${'ab'.repeat(32)}`, address: vectors.address, chain_id: 125 };
  expect(() =>
    assertSendTxResponse(answer, { chainId: 125, account: vectors.address })
  ).not.toThrow();
  expect(() => assertSendTxResponse({ ...answer, chain_id: 1 }, { chainId: 125 })).toThrow('chain');
  expect(() => assertSendTxResponse(answer, { account: `0x${'ff'.repeat(20)}` })).toThrow('signer');
  expect(() => assertSendTxResponse({ ...answer, tx_hash: '0x01' })).toThrow('malformed');
}
test(
  provider_send_response_is_bound_to_chain_and_signer.name,
  provider_send_response_is_bound_to_chain_and_signer
);

async function send_body_passes_the_gateway_schema_for_native_and_token() {
  const p = await connected();
  const recorded = fixtures.find(
    (fixture) => fixture.scenario === 'default' && fixture.path === '/v1/wallet/send'
  )!;
  expect(SendTxBody.parse(recorded.request)).toEqual({ tx: vectors.transaction });
  const before = seen.length;
  const tokenCall = vectors.sponsoredBatch.calls[0]!;
  const transactions = [
    { ...vectors.transaction, from: vectors.address.toLowerCase() },
    {
      from: vectors.address,
      to: tokenCall.to,
      value: 0n,
      input: tokenCall.data,
      gasLimit: '0x186a0',
      maxFeePerGas: 2000000000n,
      maxPriorityFeePerGas: '0x3b9aca00',
      nonce: '0xc',
    },
    { to: vectors.transaction.to },
    { data: '0x6000', value: '0x0' },
  ];
  for (const tx of transactions)
    expect(await p.request({ method: 'eth_sendTransaction', params: [tx] })).toBe(
      bodyOf('wallet-send').tx_hash
    );
  const requests = seen.slice(before);
  expect(requests.map(({ path }) => path)).toEqual([
    '/healthz', ...transactions.map(() => '/v1/wallet/send'),
  ]);
  const sends = requests.slice(1);
  expect(sends).toHaveLength(transactions.length);
  for (const request of sends) {
    expect(request).toMatchObject({ method: 'POST', path: '/v1/wallet/send' });
    expect(SendTxBody.parse(request.body)).toEqual(request.body);
    expect((request.body as { tx: unknown }).tx).not.toHaveProperty('from');
  }
  expect(sends[0]!.body).toEqual(recorded.request);
  expect(sends[1]!.body).toEqual({
    tx: {
      chainId: 125,
      to: tokenCall.to,
      value: '0',
      data: tokenCall.data,
      gas: '100000',
      maxFeePerGas: '2000000000',
      maxPriorityFeePerGas: '1000000000',
      nonce: 12,
    },
  });
  expect(sends[2]!.body).toEqual({ tx: { chainId: 125, to: vectors.transaction.to } });
  expect(sends[3]!.body).toEqual({ tx: { chainId: 125, data: '0x6000', value: '0' } });
  const beforeRefusal = seen.length;
  await expect(
    p.request({ method: 'eth_sendTransaction', params: [{ from: vectors.transaction.to }] })
  ).rejects.toBeInstanceOf(UnauthorizedError);
  expect(seen).toHaveLength(beforeRefusal);
}

test(
  send_body_passes_the_gateway_schema_for_native_and_token.name,
  send_body_passes_the_gateway_schema_for_native_and_token
);

async function send_outcome_unknown_returns_the_hash_to_poll() {
  for (const scenario of ['outcome-unknown', 'held']) {
    const fixture = fixtures.find(
      (fixture) => fixture.scenario === scenario && fixture.path === '/v1/wallet/send'
    )!;
    const body = fixture.body as Record<string, unknown>;
    expect(fixture.status).toBe(202);
    const expected = { chainId: 125, account: vectors.address };
    assertSendTxResponse(body, expected);
    expect(body.nonce).toBe(11);
    expect(body.retry).toBe('poll_receipt');
    for (const invalid of [
      { ...body, tx_hash: '0x01' },
      { ...body, nonce: undefined },
      { ...body, nonce: '11' },
      { ...body, nonce: -1 },
      { ...body, nonce: 1.5 },
      { ...body, nonce: Number.MAX_SAFE_INTEGER + 1 },
      { ...body, retry: 'resubmit' },
      ...(scenario === 'outcome-unknown' ? [{ ...body, must_not_resubmit: false }] : []),
    ])
      expect(() => assertSendTxResponse(invalid, expected)).toThrow('malformed');
    expect(() => assertSendTxResponse({ ...body, chain_id: 1 }, expected)).toThrow('chain');
    expect(() =>
      assertSendTxResponse({ ...body, address: vectors.transaction.to }, expected)
    ).toThrow('signer');
    for (const method of ['eth_sendTransaction', 'paxeer_sendTransactionReceipted']) {
      const p = provider(scenario, { rpc: `${base}/sequencer/rpc` });
      await p.request({ method: 'eth_requestAccounts' });
      const before = seen.length;
      const answer = await p.request({ method, params: [vectors.transaction] });
      if (method === 'eth_sendTransaction') {
        expect(answer).toBe(body.tx_hash);
        expect(await p.request({ method: 'pax_sequencerReceipt', params: [answer] })).toMatchObject(
          { txHash: answer }
        );
      } else {
        expect(answer).toMatchObject({ txHash: body.tx_hash, rung: 'receipted' });
      }
      const requests = seen.slice(before);
      expect(requests.filter((request) => request.path === '/v1/wallet/send')).toHaveLength(1);
      expect(requests.filter((request) => request.path === '/rpc').length).toBeGreaterThan(0);
    }
  }
}

test(
  send_outcome_unknown_returns_the_hash_to_poll.name,
  send_outcome_unknown_returns_the_hash_to_poll
);

async function try_again_reuses_the_key_of_the_send() {
  const p = await connected('capped');
  const before = sendKeys.length;
  const tx = { ...vectors.transaction };
  await expect(p.request({ method: 'eth_sendTransaction', params: [tx] })).rejects.toMatchObject({
    reason: 'TX_VALUE_CAP',
  });
  await expect(
    p.request({
      method: 'eth_sendTransaction',
      params: [{ ...tx, maxFeePerGas: String(BigInt(tx.maxFeePerGas) * 2n) }],
    })
  ).rejects.toMatchObject({ reason: 'TX_VALUE_CAP' });
  expect(sendKeys.slice(before)).toHaveLength(2);
  const key = sendKeys[before]!;
  expect(key).toMatch(/^[0-9a-f-]{36}$/);
  expect(sendKeys[before + 1]).toBe(key);
  await expect(
    p.request({
      method: 'eth_sendTransaction',
      params: [{ ...tx, value: String(BigInt(tx.value) + 1n) }],
    })
  ).rejects.toMatchObject({ reason: 'TX_VALUE_CAP' });
  expect(sendKeys[before + 2]).not.toBe(key);
  p.disconnect();
  await p.request({ method: 'eth_requestAccounts' });
  await expect(p.request({ method: 'eth_sendTransaction', params: [tx] })).rejects.toMatchObject({
    reason: 'TX_VALUE_CAP',
  });
  expect(sendKeys[before + 3]).not.toBe(key);

  const accepted = await connected();
  const next = sendKeys.length;
  for (let index = 0; index < 2; index++)
    expect(await accepted.request({ method: 'eth_sendTransaction', params: [tx] })).toBe(
      bodyOf('wallet-send').tx_hash
    );
  expect(sendKeys.slice(next)).toHaveLength(2);
  expect(sendKeys[next]).not.toBe(sendKeys[next + 1]);
}

test(try_again_reuses_the_key_of_the_send.name, try_again_reuses_the_key_of_the_send);
