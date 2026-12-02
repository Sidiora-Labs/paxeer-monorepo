import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { NextRequest } from 'next/server';
import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import { PAXEER_CONFIG } from '@/lib/constants';
import { VIRTUAL_CHAIN_ID_BASE } from '@/lib/networks';
import {
  WALLET_CACHE_HEADER,
  WALLET_CHAIN_HEADER,
  walletReadUrl,
} from '@/lib/wallet-read-contract';

const address = `0x${'1'.repeat(40)}`;
const hash = `0x${'2'.repeat(64)}`;
const addressPath = `/api/v2/addresses/${address}`;
const contractPaths = [
  '/api/v2/addresses/{address_hash_param}',
  '/api/v2/addresses/{address_hash_param}/counters',
  '/api/v2/addresses/{address_hash_param}/token-balances',
  '/api/v2/addresses/{address_hash_param}/transactions',
  '/api/v2/addresses/{address_hash_param}/token-transfers',
  '/api/v2/addresses/{address_hash_param}/tokens',
  '/api/v2/tokens',
];
const contract = readFileSync(
  path.resolve(__dirname, '../../../../../explorer/public/openapi.yaml'),
  'utf8'
);

function operationText(contractPath: string): string {
  const heading = `  ${contractPath}:\n`;
  const start = contract.indexOf(heading);
  if (start < 0) throw new Error(`Read contract path is required: ${contractPath}`);
  const end = contract.indexOf('\n  /', start + heading.length);
  return contract.slice(start, end < 0 ? undefined : end);
}

function declaredNames(contractPath: string): string[] {
  const operation = operationText(contractPath);
  const parameters = operation.slice(
    operation.indexOf('      parameters:\n'),
    operation.indexOf('      responses:\n')
  );
  return parameters.split(/^      - /m).flatMap((parameter) => {
    if (!/^        in: query$/m.test(parameter)) return [];
    const name = /^        name: (\S+)$/m.exec(parameter);
    if (!name) throw new Error('Query parameters require a name');
    return [name[1]];
  });
}

const allowedNames = new Map(contractPaths.map((entry) => [entry, declaredNames(entry)]));
const received: URL[] = [];
const holds = new Map<string, Promise<void>>();
const releases = new Set<() => void>();
let origin: string;
let directory: string;
let route: typeof import('./[...path]/route');
const envNames = ['BLOCKSCOUT_UPSTREAM_BASE', 'RATE_LIMIT_STORE_PATH'] as const;
const originalEnv = envNames.map((name) => [name, process.env[name]] as const);

const server = createServer((request, response) => {
  const url = new URL(request.url ?? '/', origin);
  received.push(url);
  const sequence = received.length;
  const contractPath = url.pathname.replace(
    /\/addresses\/0x[0-9a-fA-F]{40}/,
    '/addresses/{address_hash_param}'
  );
  const allowed = allowedNames.get(contractPath);
  const errors = [...url.searchParams.keys()]
    .filter((name) => !allowed?.includes(name))
    .map((name) => ({ title: 'Unexpected field', source: { pointer: `/query/${name}` } }));
  const finish = () => {
    response.writeHead(allowed && errors.length === 0 ? 200 : 422, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'private, max-age=11',
    });
    response.end(JSON.stringify(errors.length ? { errors } : { path: request.url, sequence }));
  };
  const held = holds.get(url.pathname + url.search);
  holds.delete(url.pathname + url.search);
  if (held) void held.then(finish);
  else finish();
});

beforeAll(async () => {
  directory = await mkdtemp(path.join(tmpdir(), 'wallet-reserved-read-'));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const listener = server.address();
  if (!listener || typeof listener === 'string') throw new Error('Expected a TCP listener');
  origin = `http://127.0.0.1:${listener.port}`;
  process.env.BLOCKSCOUT_UPSTREAM_BASE = origin;
  process.env.RATE_LIMIT_STORE_PATH = path.join(directory, 'rate-limits.json');
  vi.resetModules();
  route = await import('./[...path]/route');
});

afterAll(async () => {
  for (const release of releases) release();
  await new Promise<void>((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
    server.closeAllConnections();
  });
  for (const [name, value] of originalEnv) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  if (directory) await rm(directory, { recursive: true, force: true });
});

function request(input: string, method: 'GET' | 'HEAD' = 'GET'): Promise<Response> {
  const url = new URL(input, origin);
  const segments = url.pathname.replace(/^\/wallet\/api\/wallet\//, '').split('/');
  return route[method](new NextRequest(url, { method }), {
    params: Promise.resolve({ path: segments }),
  });
}

function expectHeaders(response: Response, fresh: boolean): void {
  expect(response.headers.get(WALLET_CHAIN_HEADER)).toBe(String(PAXEER_CONFIG.chainId));
  expect(response.headers.get(WALLET_CACHE_HEADER)).toBe(fresh ? 'bypass' : 'scoped');
}

async function assertFamily(readPath: string, values: Record<string, string>): Promise<void> {
  const query = new URLSearchParams({ apikey: 'read access + &', key: 'page', ...values });
  query.append('key', 'next/page=2');
  for (const fresh of [false, true]) {
    const before = received.length;
    const response = await request(
      walletReadUrl(`/wallet/api/wallet${readPath}?${query}`, {
        chainId: PAXEER_CONFIG.chainId,
        fresh,
      })
    );
    expect(response.status).toBe(200);
    expectHeaders(response, fresh);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(received).toHaveLength(before + 1);
    const upstream = received[before];
    expect(upstream.pathname).toBe(readPath);
    expect(upstream.searchParams.has('chain_id')).toBe(false);
    expect(upstream.searchParams.has('fresh')).toBe(false);
    expect([...upstream.searchParams]).toEqual([...query]);
    expect((await response.json()).path).toBe(`${readPath}?${query}`);
  }
}

async function read_route_forwards_an_address_read_without_the_reserved_names() {
  await assertFamily(addressPath, {});
}

async function read_route_forwards_a_counters_read_without_the_reserved_names() {
  await assertFamily(`${addressPath}/counters`, {});
}

async function read_route_forwards_a_token_balances_read_without_the_reserved_names() {
  await assertFamily(`${addressPath}/token-balances`, {});
}

async function read_route_forwards_a_transactions_read_and_keeps_its_declared_names() {
  await assertFamily(`${addressPath}/transactions`, {
    filter: 'to',
    sort: 'block_number',
    order: 'desc',
    block_number: '20',
    index: '2',
    inserted_at: '2026-12-02T00:00:00Z',
    hash,
    value: '10',
    fee: '1',
    items_count: '20',
  });
}

async function read_route_forwards_a_token_transfers_read_and_keeps_its_declared_names() {
  await assertFamily(`${addressPath}/token-transfers`, {
    filter: 'from',
    type: 'ERC-20,ERC-721',
    token: address,
    block_number: '20',
    index: '2',
    items_count: '20',
    batch_log_index: '1',
    batch_block_hash: hash,
    batch_transaction_hash: hash,
    index_in_batch: '3',
  });
}

async function read_route_forwards_both_token_reads_and_keeps_their_declared_names() {
  await assertFamily(`${addressPath}/tokens`, {
    type: 'ERC-20',
    fiat_value: '10.5',
    id: '2',
    items_count: '20',
    value: '10',
  });
  await assertFamily('/api/v2/tokens', {
    type: 'ERC-20',
    q: 'name + symbol & value',
    limit: '20',
    sort: 'fiat_value',
    order: 'desc',
    contract_address_hash: address,
    fiat_value: '10.5',
    holders_count: '2',
    is_name_null: 'false',
    market_cap: '100',
    name: 'Read token',
    items_count: '20',
  });
}

async function expectInvalid(query: string): Promise<void> {
  const before = received.length;
  const response = await request(`/wallet/api/wallet${addressPath}?${query}`);
  expect(response.status).toBe(400);
  expect(await response.json()).toEqual({
    error: { code: 'QUERY_INVALID', message: 'Query is invalid' },
  });
  expectHeaders(response, false);
  expect(received).toHaveLength(before);
}

async function read_route_refuses_a_chain_that_is_not_the_chain_of_the_wallet() {
  await expectInvalid(`chain_id=${VIRTUAL_CHAIN_ID_BASE + 1}`);
  await expectInvalid(`chain_id=${PAXEER_CONFIG.chainId + 1}`);
}

async function read_route_refuses_a_repeated_or_malformed_reserved_name() {
  const chain = `chain_id=${PAXEER_CONFIG.chainId}`;
  for (const query of [
    `${chain}&${chain}`,
    `chain_id=0${PAXEER_CONFIG.chainId}`,
    `${chain}&fresh=true&fresh=true`,
    `${chain}&fresh=false`,
    'fresh=true',
  ])
    await expectInvalid(query);
}

async function read_route_answers_a_fresh_read_past_the_stored_answer() {
  const input = `/wallet/api/wallet${addressPath}?key=stored-answer`;
  const ordinary = walletReadUrl(input, { chainId: PAXEER_CONFIG.chainId });
  const before = received.length;
  const first = await request(ordinary);
  expect(first.status).toBe(200);
  expectHeaders(first, false);
  const firstBody = await first.json();
  const second = await request(ordinary);
  expect(second.status).toBe(200);
  expectHeaders(second, false);
  expect(await second.json()).toEqual(firstBody);
  expect(received).toHaveLength(before + 1);
  const fresh = await request(
    walletReadUrl(input, { chainId: PAXEER_CONFIG.chainId, fresh: true })
  );
  expect(fresh.status).toBe(200);
  expectHeaders(fresh, true);
  const freshBody = await fresh.json();
  expect(freshBody.sequence).toBe(before + 2);
  expect(received).toHaveLength(before + 2);
  const replaced = await request(ordinary);
  expect(replaced.status).toBe(200);
  expectHeaders(replaced, false);
  expect(await replaced.json()).toEqual(freshBody);
  const legacy = await request(input);
  expect(legacy.status).toBe(200);
  expectHeaders(legacy, false);
  expect(await legacy.json()).toEqual(freshBody);
  expect(received).toHaveLength(before + 2);

  const heldInput = `/wallet/api/wallet${addressPath}?key=in-flight-answer`;
  let release!: () => void;
  holds.set(
    `${addressPath}?key=in-flight-answer`,
    new Promise<void>((resolve) => {
      release = resolve;
    })
  );
  releases.add(release);
  const pending = request(walletReadUrl(heldInput, { chainId: PAXEER_CONFIG.chainId }));
  let pendingFresh: Promise<Response> | undefined;
  try {
    await vi.waitFor(() => expect(received).toHaveLength(before + 3));
    pendingFresh = request(
      walletReadUrl(heldInput, { chainId: PAXEER_CONFIG.chainId, fresh: true })
    );
    await vi.waitFor(() => expect(received).toHaveLength(before + 4));
    const independent = await pendingFresh;
    expect(independent.status).toBe(200);
    expectHeaders(independent, true);
    expect((await independent.json()).sequence).toBe(before + 4);
  } finally {
    release();
    releases.delete(release);
    await Promise.allSettled([pending, ...(pendingFresh ? [pendingFresh] : [])]);
  }
  expect((await pending).status).toBe(200);

  const head = await request(
    walletReadUrl(input, { chainId: PAXEER_CONFIG.chainId, fresh: true }),
    'HEAD'
  );
  expect(head.status).toBe(200);
  expectHeaders(head, true);
  expect(await head.text()).toBe('');
}

function read_route_contract_file_declares_neither_reserved_name() {
  expect(contractPaths).toHaveLength(7);
  for (const contractPath of contractPaths) {
    expect(contract).toContain(`  ${contractPath}:\n`);
    const operation = operationText(contractPath);
    expect(operation).not.toMatch(/^        name: (?:chain_id|fresh)$/m);
    expect(declaredNames(contractPath)).toEqual(expect.arrayContaining(['apikey', 'key']));
    expect(declaredNames(contractPath).length).toBeGreaterThanOrEqual(2);
  }
  expect(contract).not.toMatch(/^\s+name: (?:chain_id|fresh)\s*$/m);
}

test(
  read_route_forwards_an_address_read_without_the_reserved_names,
  read_route_forwards_an_address_read_without_the_reserved_names
);
test(
  read_route_forwards_a_counters_read_without_the_reserved_names,
  read_route_forwards_a_counters_read_without_the_reserved_names
);
test(
  read_route_forwards_a_token_balances_read_without_the_reserved_names,
  read_route_forwards_a_token_balances_read_without_the_reserved_names
);
test(
  read_route_forwards_a_transactions_read_and_keeps_its_declared_names,
  read_route_forwards_a_transactions_read_and_keeps_its_declared_names
);
test(
  read_route_forwards_a_token_transfers_read_and_keeps_its_declared_names,
  read_route_forwards_a_token_transfers_read_and_keeps_its_declared_names
);
test(
  read_route_forwards_both_token_reads_and_keeps_their_declared_names,
  read_route_forwards_both_token_reads_and_keeps_their_declared_names
);
test(
  read_route_refuses_a_chain_that_is_not_the_chain_of_the_wallet,
  read_route_refuses_a_chain_that_is_not_the_chain_of_the_wallet
);
test(
  read_route_refuses_a_repeated_or_malformed_reserved_name,
  read_route_refuses_a_repeated_or_malformed_reserved_name
);
test(
  read_route_answers_a_fresh_read_past_the_stored_answer,
  read_route_answers_a_fresh_read_past_the_stored_answer
);
test(
  read_route_contract_file_declares_neither_reserved_name,
  read_route_contract_file_declares_neither_reserved_name
);
