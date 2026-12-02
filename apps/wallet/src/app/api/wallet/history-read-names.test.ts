import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { NextRequest } from 'next/server';
import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import { PAXEER_CONFIG } from '@/lib/constants';
import { walletHistoryParams } from '@/lib/wallet-history';
import { parseWalletReadRequest, walletReadUrl } from '@/lib/wallet-read-contract';

const address = `0x${'1'.repeat(40)}`;
const hash = `0x${'2'.repeat(64)}`;
const addressPath = `/api/v2/addresses/${address}`;
const base = '/wallet/api/wallet';
const transactionsPath = '/api/v2/addresses/{address_hash_param}/transactions';
const transfersPath = '/api/v2/addresses/{address_hash_param}/token-transfers';
const tokensPath = '/api/v2/tokens';
const contract = readFileSync(
  path.resolve(__dirname, '../../../../../explorer/public/openapi.yaml'),
  'utf8'
);

function declaredNames(contractPath: string): string[] {
  const heading = `  ${contractPath}:\n`;
  const start = contract.indexOf(heading);
  if (start < 0) throw new Error(`Read contract path is required: ${contractPath}`);
  const end = contract.indexOf('\n  /', start + heading.length);
  const operation = contract.slice(start, end < 0 ? undefined : end);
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

function contractPath(url: URL): string {
  return url.pathname
    .replace(/\/addresses\/0x[0-9a-fA-F]{40}/, '/addresses/{address_hash_param}')
    .replace(/\/$/, '');
}

const allowedNames = new Map(
  [transactionsPath, transfersPath, tokensPath].map((entry) => [entry, declaredNames(entry)])
);
const received: URL[] = [];
let origin: string;
let directory: string;
let route: typeof import('./[...path]/route');
const envNames = ['BLOCKSCOUT_UPSTREAM_BASE', 'RATE_LIMIT_STORE_PATH'] as const;
const originalEnv = envNames.map((name) => [name, process.env[name]] as const);

const server = createServer((request, response) => {
  const url = new URL(request.url ?? '/', origin);
  received.push(url);
  const allowed = allowedNames.get(contractPath(url));
  const errors = [...url.searchParams.keys()]
    .filter((name) => !allowed?.includes(name))
    .map((name) => ({ title: 'Unexpected field', source: { pointer: `/query/${name}` } }));
  response.writeHead(allowed && errors.length === 0 ? 200 : 422, {
    'Content-Type': 'application/json; charset=utf-8',
  });
  response.end(JSON.stringify(errors.length ? { errors } : { path: request.url }));
});

beforeAll(async () => {
  directory = await mkdtemp(path.join(tmpdir(), 'wallet-history-read-'));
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

function request(input: string): Promise<Response> {
  const url = new URL(input, origin);
  expect(url.searchParams.get('chain_id')).toBe(String(PAXEER_CONFIG.chainId));
  const segments = url.pathname
    .replace(/^\/wallet\/api\/wallet\//, '')
    .replace(/\/$/, '')
    .split('/');
  return route.GET(new NextRequest(url), { params: Promise.resolve({ path: segments }) });
}

function clientUrl(readPath: string, params: object, fresh = false): string {
  const query = new URLSearchParams(
    Object.entries(params).map(([name, value]) => [name, String(value)])
  );
  return walletReadUrl(`${base}${readPath}?${query}`, {
    chainId: PAXEER_CONFIG.chainId,
    fresh,
  });
}

async function assertHistoryRead(
  readPath: string,
  params: object,
  fresh: boolean,
  continuation: Record<string, string | number> = {}
): Promise<URL> {
  const before = received.length;
  const input = clientUrl(readPath, params, fresh);
  expect(new URL(input, origin).searchParams.get('limit')).toBe('50');
  const response = await request(input);
  expect(response.status).toBe(200);
  expect(received).toHaveLength(before + 1);
  const upstream = received[before];
  expect(upstream.pathname).toBe(readPath);
  for (const name of ['limit', 'chain_id', 'fresh']) {
    expect(upstream.searchParams.has(name)).toBe(false);
  }
  expect([...upstream.searchParams]).toEqual(
    Object.entries(continuation).map(([name, value]) => [name, String(value)])
  );
  expect((await response.json()).path).toBe(`${readPath}${upstream.search}`);
  return upstream;
}

async function history_read_of_transactions_reaches_the_explorer_without_the_page_bound() {
  for (const fresh of [false, true]) {
    await assertHistoryRead(
      `${addressPath}/transactions`,
      walletHistoryParams(50).transactions,
      fresh
    );
  }
}

async function history_read_of_token_transfers_reaches_the_explorer_without_the_page_bound() {
  for (const fresh of [false, true]) {
    await assertHistoryRead(
      `${addressPath}/token-transfers`,
      walletHistoryParams(50).transfers,
      fresh
    );
  }
}

async function history_read_of_a_later_page_keeps_every_name_of_the_continuation() {
  const transactions = {
    block_number: 1200,
    index: 4,
    inserted_at: '2026-12-02T00:00:00Z',
    hash,
    value: '1000000000000000000',
    fee: '21000',
    items_count: 50,
  };
  const transfers = {
    block_number: 1200,
    index: 4,
    items_count: 50,
    batch_log_index: 2,
    batch_block_hash: hash,
    batch_transaction_hash: hash,
    index_in_batch: 3,
  };
  const params = walletHistoryParams(50, { transactions, transfers });
  for (const fresh of [false, true]) {
    await assertHistoryRead(
      `${addressPath}/transactions`,
      params.transactions,
      fresh,
      transactions
    );
    await assertHistoryRead(`${addressPath}/token-transfers`, params.transfers, fresh, transfers);
  }
}

async function history_read_refuses_a_page_bound_outside_one_to_fifty() {
  for (const family of ['transactions', 'token-transfers']) {
    for (const suffix of ['', '/']) {
      const readPath = `${addressPath}/${family}${suffix}`;
      for (const value of ['0', '51', '01', '1.5', '-1', '', 'many', '+1', ' 1', '1 ', '1\n']) {
        const before = received.length;
        const response = await request(clientUrl(readPath, { limit: value }));
        expect(response.status).toBe(400);
        expect(await response.json()).toEqual({
          error: { code: 'QUERY_INVALID', message: 'Query is invalid' },
        });
        expect(received).toHaveLength(before);
      }
      const repeated = new URL(clientUrl(readPath, { limit: 50 }), origin);
      repeated.searchParams.append('limit', '50');
      const before = received.length;
      const response = await request(repeated.toString());
      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({
        error: { code: 'QUERY_INVALID', message: 'Query is invalid' },
      });
      expect(received).toHaveLength(before);
      const withoutLimit = parseWalletReadRequest(new URL(clientUrl(readPath, {}), origin));
      expect(withoutLimit.upstreamPath).toBe(readPath);
      expect(withoutLimit.cacheKey).toBe(`GET ${PAXEER_CONFIG.chainId} ${readPath}`);
      for (const limit of [1, 50]) {
        const parsed = parseWalletReadRequest(new URL(clientUrl(readPath, { limit }), origin));
        expect(parsed).toEqual(withoutLimit);
      }
    }
  }
}

async function history_read_leaves_the_limit_name_of_another_path_as_it_is() {
  const before = received.length;
  const response = await request(clientUrl(tokensPath, { limit: 10 }));
  expect(response.status).toBe(200);
  expect(received).toHaveLength(before + 1);
  expect(received[before].pathname).toBe(tokensPath);
  expect([...received[before].searchParams]).toEqual([['limit', '10']]);
  expect((await response.json()).path).toBe(`${tokensPath}?limit=10`);
  for (const readPath of [
    `${addressPath}/tokens`,
    `${addressPath}/transactions/extra`,
    '/api/v2/addresses/first/second/transactions',
  ]) {
    const parsed = parseWalletReadRequest(new URL(clientUrl(readPath, { limit: '01' }), origin));
    expect(parsed.upstreamPath).toBe(`${readPath}?limit=01`);
  }
}

async function history_read_names_are_each_consumed_or_declared() {
  for (const readPath of [transactionsPath, transfersPath]) {
    expect(contract).toContain(`  ${readPath}:\n`);
    expect(declaredNames(readPath)).not.toContain('limit');
  }
  expect(declaredNames(tokensPath)).toContain('limit');
  vi.resetModules();
  route = await import('./[...path]/route');
  const before = received.length;
  await history_read_of_transactions_reaches_the_explorer_without_the_page_bound();
  await history_read_of_token_transfers_reaches_the_explorer_without_the_page_bound();
  await history_read_of_a_later_page_keeps_every_name_of_the_continuation();
  const historyReads = received.slice(before);
  expect(historyReads).toHaveLength(8);
  for (const upstream of historyReads) {
    const declared = declaredNames(contractPath(upstream));
    expect(declared.length).toBeGreaterThan(0);
    for (const name of upstream.searchParams.keys()) expect(declared).toContain(name);
    for (const name of ['limit', 'chain_id', 'fresh']) {
      expect(upstream.searchParams.has(name)).toBe(false);
    }
  }
}

test(
  history_read_of_transactions_reaches_the_explorer_without_the_page_bound,
  history_read_of_transactions_reaches_the_explorer_without_the_page_bound
);
test(
  history_read_of_token_transfers_reaches_the_explorer_without_the_page_bound,
  history_read_of_token_transfers_reaches_the_explorer_without_the_page_bound
);
test(
  history_read_of_a_later_page_keeps_every_name_of_the_continuation,
  history_read_of_a_later_page_keeps_every_name_of_the_continuation
);
test(
  history_read_refuses_a_page_bound_outside_one_to_fifty,
  history_read_refuses_a_page_bound_outside_one_to_fifty
);
test(
  history_read_leaves_the_limit_name_of_another_path_as_it_is,
  history_read_leaves_the_limit_name_of_another_path_as_it_is
);
test(
  history_read_names_are_each_consumed_or_declared,
  history_read_names_are_each_consumed_or_declared
);
