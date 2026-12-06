import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import path from 'node:path';
import vm from 'node:vm';
import { ModuleKind, ScriptTarget, transpileModule } from 'typescript';
import webpush from 'web-push';
import { afterEach, expect, test, vi } from 'vitest';
import { createTransferWatcher, type TransferWatchOptions } from './transfer-watch';
import { createPushService } from './push-service';
import { createPushStore } from './push-store';
import { browserPushKeys } from './test/browser-push-keys';
import * as caching from '../pwa/caching';
import * as manifest from '../pwa/manifest';
import * as renewal from '../pwa/pending-push-renewal';
import * as preferences from '../pwa/notification-preferences';

const wallet = `0x${'a'.repeat(40)}`;
const sender = `0x${'b'.repeat(40)}`;
const hash = (id: number) => `0x${id.toString(16).padStart(64, '0')}`;
const cleanup: (() => Promise<void>)[] = [];

afterEach(async () => {
  vi.restoreAllMocks();
  for (const dispose of cleanup.splice(0).reverse()) await dispose();
});

function native(id: number, block = id, to = wallet) {
  return {
    hash: hash(id),
    block_number: block,
    status: 'ok',
    value: '1000000000000000000',
    timestamp: new Date(Date.now() + 1_000).toISOString(),
    from: { hash: sender },
    to: { hash: to },
  };
}

function token(id: number, log = 0, block = id) {
  return {
    transaction_hash: hash(id),
    block_number: block,
    block_hash: hash(block),
    log_index: log,
    timestamp: new Date(Date.now() + 1_000).toISOString(),
    from: { hash: sender },
    to: { hash: wallet },
    total: { value: '1000000', decimals: '6' },
    token: { symbol: 'USDC', decimals: '6' },
  };
}

async function fixture(options: TransferWatchOptions = {}) {
  const cache = path.join(process.cwd(), 'node_modules/.cache/transfer-watch');
  await mkdir(cache, { recursive: true });
  const directory = await mkdtemp(path.join(cache, 'case-'));
  cleanup.push(() => rm(directory, { recursive: true, force: true }));
  const store = createPushStore(directory);
  const requests: URL[] = [];
  const pages = { native: [] as unknown[], token: [] as unknown[] };
  let handler = (url: URL): unknown => ({
    items: url.pathname.endsWith('/transactions') ? pages.native : pages.token,
    next_page_params: null,
  });
  const server = createServer((request, response) => {
    const url = new URL(request.url!, 'http://localhost');
    requests.push(url);
    try {
      const body = handler(url);
      if (body === undefined) return;
      response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(body));
    } catch {
      response.writeHead(503).end();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  cleanup.push(() => close(server));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Missing transfer listener');
  const send = vi
    .spyOn(webpush, 'sendNotification')
    .mockResolvedValue({ statusCode: 201, body: '', headers: {} });
  const service = createPushService(store, {
    vapidDetails: { subject: 'mailto:push@example.test', ...webpush.generateVAPIDKeys() },
  });
  const settings = {
    dataDirectory: directory,
    store,
    deliver: service.sendToSubscription,
    explorerBase: `http://127.0.0.1:${address.port}`,
    ...options,
  };
  async function subscribe(suffix = 'one', walletAddress = wallet) {
    const sub = {
      endpoint: `https://fcm.googleapis.com/fcm/send/${suffix}`,
      keys: browserPushKeys(),
      walletAddress,
      createdAt: Date.now(),
      lastActiveAt: Date.now(),
    };
    await store.upsertSubscription(sub);
    return sub;
  }
  await subscribe();
  return {
    directory,
    store,
    requests,
    pages,
    send,
    subscribe,
    settings,
    watcher: () => createTransferWatcher(settings),
    respond: (next: typeof handler) => {
      handler = next;
    },
    state: async () =>
      JSON.parse(await readFile(path.join(directory, 'transfer-watch.json'), 'utf8')),
    payloads: () =>
      send.mock.calls.map((call) => JSON.parse(String(call[1])) as Record<string, unknown>),
  };
}

async function close(server: Server) {
  server.closeAllConnections();
  await new Promise<void>((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve()))
  );
}

test('new native and token transfers produce one notice per event and device across restarts', async () => {
  const f = await fixture();
  await f.subscribe('two');
  await f.watcher().run();
  f.pages.native = [native(10)];
  f.pages.token = [token(10, 0), token(10, 1), token(10, 0)];
  expect(await f.watcher().run()).toMatchObject({ wallets: 1, sent: 6, explorerFailures: 0 });
  const payloads = f.payloads();
  expect(new Set(payloads.map((payload) => payload.tag)).size).toBe(3);
  expect(
    payloads.every(
      (payload) => payload.category === 'tx_received' && payload.title === 'Transaction Received'
    )
  ).toBe(true);
  expect(
    payloads.every(
      (payload) =>
        new URL(String(payload.url), 'https://wallet.example').searchParams.get('hash') === hash(10)
    )
  ).toBe(true);
  await f.watcher().run();
  expect(f.send).toHaveBeenCalledTimes(6);
  f.pages.token.unshift(token(10, 2));
  await f.watcher().run();
  expect(f.send).toHaveBeenCalledTimes(8);
  expect(
    f.requests.every(
      (url) => url.searchParams.get('limit') === '50' && !url.searchParams.has('filter')
    )
  ).toBe(true);
});

test('the first check catches transfers received after subscribing without replaying older history', async () => {
  const f = await fixture();
  f.pages.native = [native(5), { ...native(1), timestamp: '2000-01-01T00:00:00.000Z' }];
  f.pages.token = [token(6)];
  await f.watcher().run();
  expect(f.payloads().map((payload) => payload.tag)).toEqual([
    `native:${hash(5)}`,
    `token:${hash(6)}:0`,
  ]);
});

test('failed, pending, zero-value, outgoing and self transfers do not notify', async () => {
  const f = await fixture();
  f.pages.native = [
    { ...native(1), status: 'error' },
    { ...native(2), block_number: null },
    { ...native(3), value: '0' },
    native(4, 4, sender),
    { ...native(5), from: { hash: wallet } },
  ];
  f.pages.token = [
    { ...token(6), total: { value: '0', decimals: '6' } },
    { ...token(7), from: { hash: wallet } },
    { ...token(8), to: { hash: sender } },
  ];
  expect(await f.watcher().run()).toMatchObject({ sent: 0, explorerFailures: 0 });
  expect(f.send).not.toHaveBeenCalled();
});

test('an explorer failure preserves both stream cursors and recovers on the next run', async () => {
  const f = await fixture();
  f.pages.native = [native(1)];
  await f.watcher().run();
  const before = (await f.state()).accounts[wallet];
  f.respond((url) => {
    if (url.pathname.endsWith('/token-transfers')) throw new Error('Read unavailable');
    return { items: [native(2)], next_page_params: null };
  });
  expect(await f.watcher().run()).toMatchObject({ explorerFailures: 1, sent: 0 });
  expect((await f.state()).accounts[wallet]).toEqual(before);
  expect(f.send).toHaveBeenCalledTimes(1);
  f.respond((url) => ({
    items: url.pathname.endsWith('/transactions') ? [native(2)] : [token(3)],
    next_page_params: null,
  }));
  await f.watcher().run();
  expect(f.send).toHaveBeenCalledTimes(3);
});

test.each(['native', 'token'] as const)(
  'an invalid %s amount preserves the cursor until the transfer can be read',
  async (stream) => {
    const f = await fixture();
    f.pages.native = [native(1)];
    await f.watcher().run();
    const before = (await f.state()).accounts[wallet];
    for (const amount of [undefined, null, 'invalid', '-1']) {
      f.pages.native = [stream === 'native' ? { ...native(2), value: amount } : native(2)];
      f.pages.token = stream === 'token' ? [{ ...token(3), total: { value: amount } }] : [];
      expect(await f.watcher().run()).toMatchObject({ explorerFailures: 1, sent: 0 });
      expect((await f.state()).accounts[wallet]).toEqual(before);
      expect(f.send).toHaveBeenCalledTimes(1);
    }
    f.pages.native = [native(2)];
    f.pages.token = stream === 'token' ? [token(3)] : [];
    expect(await f.watcher().run()).toMatchObject({
      explorerFailures: 0,
      sent: stream === 'token' ? 2 : 1,
    });
    expect(await f.watcher().run()).toMatchObject({ sent: 0 });
    expect(f.payloads().map((payload) => payload.tag)).toEqual([
      `native:${hash(1)}`,
      `native:${hash(2)}`,
      ...(stream === 'token' ? [`token:${hash(3)}:0`] : []),
    ]);
  }
);

test('a collectible transfer without an amount produces one received notice', async () => {
  const f = await fixture();
  f.pages.token = [{ ...token(2), total: { token_id: '0' } }];
  expect(await f.watcher().run()).toMatchObject({ sent: 1, explorerFailures: 0 });
  expect(await f.watcher().run()).toMatchObject({ sent: 0, explorerFailures: 0 });
  expect(f.payloads().map((payload) => payload.tag)).toEqual([`token:${hash(2)}:0`]);
});

test('pagination includes every event in the cursor block and rejects incomplete or malformed reads', async () => {
  const f = await fixture({ maxPages: 2 });
  f.pages.token = [token(10, 0)];
  await f.watcher().run();
  f.respond((url) => {
    if (url.pathname.endsWith('/transactions')) return { items: [], next_page_params: null };
    return url.searchParams.has('block_number')
      ? { items: [token(10, 1), token(10, 0), token(9)], next_page_params: null }
      : { items: [token(11)], next_page_params: { block_number: 10, index: 1, items_count: 50 } };
  });
  await f.watcher().run();
  expect(f.payloads().map((payload) => payload.tag)).toEqual([
    `token:${hash(10)}:0`,
    `token:${hash(10)}:1`,
    `token:${hash(11)}:0`,
  ]);
  const before = (await f.state()).accounts[wallet];
  for (const bad of [
    { items: [token(12)], next_page_params: { block_number: 12 } },
    { items: [{ ...token(12), transaction_hash: 'invalid' }], next_page_params: null },
    { items: [], next_page_params: { filter: 'from' } },
  ]) {
    f.respond(() => bad);
    expect(await f.watcher().run()).toMatchObject({ explorerFailures: 1 });
    expect((await f.state()).accounts[wallet]).toEqual(before);
  }
  expect(f.send).toHaveBeenCalledTimes(3);
});

test('bounded delivery batches retain queued transfers for later runs', async () => {
  const f = await fixture({ maxDeliveries: 1 });
  f.pages.token = [token(3), token(2), token(1)];
  for (let count = 1; count <= 3; count++) {
    expect(await f.watcher().run()).toMatchObject({ sent: 1 });
    expect(f.send).toHaveBeenCalledTimes(count);
  }
  await f.watcher().run();
  expect(f.send).toHaveBeenCalledTimes(3);
  expect((await f.state()).accounts[wallet].pending).toEqual([]);
});

test('a 21-page backlog resumes across runs and failures without losing or repeating notices', async () => {
  const f = await fixture();
  await f.watcher().run();
  const history = Array.from({ length: 1_050 }, (_, index) => native(1_050 - index));
  let unavailable = false;
  f.respond((url) => {
    if (url.pathname.endsWith('/token-transfers')) return { items: [], next_page_params: null };
    const upper = Number(url.searchParams.get('block_number') ?? Infinity);
    if (unavailable && upper === 50) throw new Error('Read unavailable');
    const remaining = history.filter((item) => item.block_number <= upper);
    const items = remaining.slice(0, 50);
    return {
      items,
      next_page_params:
        remaining.length > 50 ? { block_number: items[items.length - 1].block_number - 1 } : null,
    };
  });
  const start = f.requests.length;
  expect(await f.watcher().run()).toMatchObject({ sent: 100, explorerFailures: 0 });
  expect(
    f.requests.slice(start).filter((url) => url.pathname.endsWith('/transactions'))
  ).toHaveLength(20);
  expect((await f.state()).accounts[wallet]).toMatchObject({
    native: { block: 0 },
    token: { block: 0 },
    catchUp: { native: { cursor: { block: 1_050 }, next: { block_number: 50 } } },
  });
  // New arrivals stay above the saved traversal and are found by the following scan.
  history.unshift(native(1_051));
  for (let batch = 1; batch < 10; batch++) {
    expect(await f.watcher().run()).toMatchObject({ sent: 100, explorerFailures: 0 });
  }
  expect(f.send).toHaveBeenCalledTimes(1_000);
  expect(f.requests).toHaveLength(start + 21);
  const staged = (await f.state()).accounts[wallet];
  unavailable = true;
  expect(await f.watcher().run()).toMatchObject({ sent: 0, explorerFailures: 1 });
  expect((await f.state()).accounts[wallet]).toEqual(staged);
  expect(f.requests.at(-1)?.searchParams.get('block_number')).toBe('50');
  unavailable = false;
  expect(await f.watcher().run()).toMatchObject({ sent: 50, explorerFailures: 0 });
  expect((await f.state()).accounts[wallet]).toMatchObject({
    native: { block: 1_050 },
    pending: [],
  });
  expect((await f.state()).accounts[wallet].catchUp).toBeUndefined();
  expect(await f.watcher().run()).toMatchObject({ sent: 1, explorerFailures: 0 });
  await f.watcher().run();
  expect(f.send).toHaveBeenCalledTimes(1_051);
  expect(new Set(f.payloads().map((payload) => payload.tag))).toEqual(
    new Set(history.map((item) => `native:${item.hash}`))
  );
}, 60_000);

test('both streams resume independently and deduplicate overlapping same-block pages', async () => {
  const f = await fixture({ maxPages: 1 });
  await f.watcher().run();
  f.respond((url) => {
    if (url.pathname.endsWith('/transactions'))
      return { items: [native(20)], next_page_params: null };
    return url.searchParams.has('index')
      ? { items: [token(20, 1, 20), token(20, 2, 20)], next_page_params: null }
      : {
          items: [token(20, 0, 20), token(20, 1, 20)],
          next_page_params: { block_number: 20, index: 1 },
        };
  });
  expect(await f.watcher().run()).toMatchObject({ sent: 3, explorerFailures: 0 });
  const staged = (await f.state()).accounts[wallet];
  expect(staged.native.block).toBe(0);
  expect(staged.token.block).toBe(0);
  expect(staged.catchUp.native.next).toBeNull();
  expect(staged.catchUp.token.boundary.events).toEqual([
    `token:${hash(20)}:0`,
    `token:${hash(20)}:1`,
  ]);
  const start = f.requests.length;
  expect(await f.watcher().run()).toMatchObject({ sent: 1, explorerFailures: 0 });
  expect(f.requests.slice(start).map((url) => url.pathname)).toEqual([
    `/api/v2/addresses/${wallet}/token-transfers`,
  ]);
  expect((await f.state()).accounts[wallet]).toMatchObject({
    native: { block: 20 },
    token: { block: 20 },
    pending: [],
  });
  // A fresh scan may overlap the entire previous catch-up window.
  await f.watcher().run();
  await f.watcher().run();
  expect(f.payloads().map((payload) => payload.tag)).toEqual([
    `native:${hash(20)}`,
    `token:${hash(20)}:0`,
    `token:${hash(20)}:1`,
    `token:${hash(20)}:2`,
  ]);
});

test('deadline interruption preserves completed pages for the next run', async () => {
  let now = Date.now();
  vi.spyOn(Date, 'now').mockImplementation(() => now);
  const f = await fixture({ budgetMs: 200 });
  await f.watcher().run();
  let stalled = true;
  f.respond((url) => {
    if (url.pathname.endsWith('/token-transfers')) return { items: [], next_page_params: null };
    if (!url.searchParams.has('block_number'))
      return { items: [native(2)], next_page_params: { block_number: 1 } };
    if (stalled) {
      now += 200;
      return undefined;
    }
    return { items: [native(1)], next_page_params: null };
  });
  expect(await f.watcher().run()).toMatchObject({ sent: 0, explorerFailures: 1 });
  expect((await f.state()).accounts[wallet]).toMatchObject({
    native: { block: 0 },
    token: { block: 0 },
    catchUp: { native: { next: { block_number: 1 } } },
    pending: [{ id: `native:${hash(2)}` }],
  });
  stalled = false;
  expect(await f.watcher().run()).toMatchObject({ sent: 1, explorerFailures: 0 });
  const start = f.requests.length;
  expect(await f.watcher().run()).toMatchObject({ sent: 1, explorerFailures: 0 });
  expect(f.requests[start].searchParams.get('block_number')).toBe('1');
  expect((await f.state()).accounts[wallet]).toMatchObject({ native: { block: 2 }, pending: [] });
  await f.watcher().run();
  expect(f.send).toHaveBeenCalledTimes(2);
});

test('a provider rejection retries only the undelivered device', async () => {
  const f = await fixture();
  await f.subscribe('two');
  f.pages.native = [native(1)];
  f.send.mockImplementation(async (subscription) => {
    if (subscription.endpoint.endsWith('/two')) throw { statusCode: 503 };
    return { statusCode: 201, body: '', headers: {} };
  });
  expect(await f.watcher().run()).toMatchObject({ sent: 1, failed: 1 });
  f.send.mockResolvedValue({ statusCode: 201, body: '', headers: {} });
  expect(await f.watcher().run()).toMatchObject({ sent: 1, failed: 0 });
  expect(f.send.mock.calls.map(([sub]) => sub.endpoint.split('/').pop())).toEqual([
    'one',
    'two',
    'two',
  ]);
});

test('only the next concurrent delivery batch is reserved and unsent notices remain queued', async () => {
  const f = await fixture({ maxDeliveries: 5 });
  f.pages.native = Array.from({ length: 6 }, (_, index) => native(index + 1));
  let release!: () => void;
  let started!: () => void;
  const waiting = new Promise<void>((resolve) => {
    release = resolve;
  });
  const ready = new Promise<void>((resolve) => {
    started = resolve;
  });
  let active = 0;
  let maximumActive = 0;
  f.send.mockImplementation(async () => {
    active++;
    maximumActive = Math.max(maximumActive, active);
    if (active === 4) started();
    await waiting;
    active--;
    return { statusCode: 201, body: '', headers: {} };
  });
  const running = f.watcher().run();
  await ready;
  try {
    expect(f.send).toHaveBeenCalledTimes(4);
    const pending = (await f.state()).accounts[wallet].pending;
    expect(pending.slice(0, 4).map((notice: { endpoints: string[] }) => notice.endpoints)).toEqual([
      [],
      [],
      [],
      [],
    ]);
    expect(
      pending.slice(4).map((notice: { id: string; endpoints: string[] }) => ({
        id: notice.id,
        recipients: notice.endpoints.length,
      }))
    ).toEqual([
      { id: `native:${hash(5)}`, recipients: 1 },
      { id: `native:${hash(6)}`, recipients: 1 },
    ]);
  } finally {
    release();
    await running;
  }
  expect(await running).toMatchObject({ sent: 5, failed: 0 });
  expect((await f.state()).accounts[wallet].pending).toEqual([
    expect.objectContaining({ id: `native:${hash(6)}` }),
  ]);
  expect(await f.watcher().run()).toMatchObject({ sent: 1, failed: 0 });
  expect(maximumActive).toBe(4);
  expect(f.send).toHaveBeenCalledTimes(6);
  expect(new Set(f.payloads().map((payload) => payload.tag)).size).toBe(6);
});

test('a delivery batch retries definite rejections without replaying successful or uncertain sends', async () => {
  const f = await fixture();
  f.pages.native = [native(1), native(2), native(3), native(4)];
  f.send
    .mockResolvedValueOnce({ statusCode: 201, body: '', headers: {} })
    .mockRejectedValueOnce({ statusCode: 503 })
    .mockRejectedValueOnce(new Error('Connection interrupted'))
    .mockResolvedValueOnce({ statusCode: 201, body: '', headers: {} });
  expect(await f.watcher().run()).toMatchObject({ sent: 2, failed: 2 });
  expect((await f.state()).accounts[wallet].pending).toEqual([
    expect.objectContaining({ id: `native:${hash(2)}` }),
  ]);
  expect(await f.watcher().run()).toMatchObject({ sent: 1, failed: 0 });
  await f.watcher().run();
  expect(f.payloads().map((payload) => payload.tag)).toEqual([
    `native:${hash(1)}`,
    `native:${hash(2)}`,
    `native:${hash(3)}`,
    `native:${hash(4)}`,
    `native:${hash(2)}`,
  ]);
});

test('overlapping runs share a durable claim and never send a transfer twice', async () => {
  const f = await fixture();
  f.pages.native = [native(1)];
  let release!: () => void;
  let started!: () => void;
  const ready = new Promise<void>((resolve) => {
    started = resolve;
  });
  const waiting = new Promise<void>((resolve) => {
    release = resolve;
  });
  f.send.mockImplementation(async () => {
    started();
    await waiting;
    return { statusCode: 201, body: '', headers: {} };
  });
  const first = f.watcher().run();
  await ready;
  try {
    expect(await f.watcher().run()).toMatchObject({ busy: true, sent: 0 });
  } finally {
    release();
  }
  await first;
  await f.watcher().run();
  expect(f.send).toHaveBeenCalledTimes(1);
});

test('wallet batches rotate so an unavailable wallet cannot starve the others', async () => {
  const f = await fixture({ maxWallets: 1 });
  const second = `0x${'c'.repeat(40)}`;
  await f.subscribe('second', second);
  f.respond((url) => {
    if (url.pathname.includes(wallet)) throw new Error('Read unavailable');
    return {
      items: url.pathname.endsWith('/transactions') ? [native(1, 1, second)] : [],
      next_page_params: null,
    };
  });
  expect(await f.watcher().run()).toMatchObject({ wallets: 1, explorerFailures: 1 });
  expect(await f.watcher().run()).toMatchObject({ wallets: 1, sent: 1 });
  expect(f.send.mock.calls[0][0].endpoint).toContain('/second');
});

test('a stalled explorer read is aborted within the run budget without moving its cursor', async () => {
  const f = await fixture({ budgetMs: 150 });
  await f.watcher().run();
  const before = (await f.state()).accounts[wallet];
  f.respond(() => undefined);
  const start = Date.now();
  expect(await f.watcher().run()).toMatchObject({ explorerFailures: 1, sent: 0 });
  expect(Date.now() - start).toBeLessThan(1_000);
  expect((await f.state()).accounts[wallet]).toEqual(before);
});

test('received push honours the saved service-worker preference with no open app', async () => {
  const f = await fixture();
  f.pages.native = [native(1)];
  await f.watcher().run();
  const payload = f.payloads()[0];
  expect(payload.category).toBe('tx_received');
  const source = transpileModule(await readFile(path.join(__dirname, '../pwa/sw.ts'), 'utf8'), {
    compilerOptions: { module: ModuleKind.CommonJS, target: ScriptTarget.ES2022 },
  }).outputText;
  const dependencies: Record<string, unknown> = {
    './caching': caching,
    './manifest': manifest,
    './pending-push-renewal': renewal,
    './notification-preferences': preferences,
  };
  for (const enabled of [false, true]) {
    const notifications: unknown[] = [];
    const listeners = new Map<string, (event: unknown) => void>();
    const context = {
      self: {
        location: new URL('https://wallet.example/wallet/sw.js'),
        addEventListener: (type: string, listener: (event: unknown) => void) =>
          listeners.set(type, listener),
        registration: {
          showNotification: async (title: string, options: unknown) => {
            notifications.push({ title, options });
          },
        },
        clients: { matchAll: async () => [] },
      },
      caches: {
        open: async () => ({
          match: async () =>
            new Response(
              JSON.stringify(preferences.parseNotificationPreferences({ tx_received: enabled }))
            ),
        }),
      },
      URL,
      Request,
      Response,
      exports: {},
      require: (name: string) => {
        if (!(name in dependencies)) throw new Error('Unexpected worker dependency');
        return dependencies[name];
      },
      __PAXEER_SW__: { version: 'transfer-test', networkOnly: [], precache: caching.PRECACHE_URLS },
    };
    vm.runInNewContext(source, context);
    const waits: Promise<unknown>[] = [];
    listeners.get('push')!({
      data: { json: () => payload },
      waitUntil: (promise: Promise<unknown>) => waits.push(promise),
    });
    await Promise.all(waits);
    expect(notifications).toHaveLength(enabled ? 1 : 0);
    if (enabled)
      expect(notifications[0]).toMatchObject({
        title: 'Transaction Received',
        options: { tag: `native:${hash(1)}` },
      });
  }
});
