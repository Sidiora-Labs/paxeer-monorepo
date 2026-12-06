import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import path from 'node:path';
import webpush from 'web-push';
import { afterEach, expect, test, vi } from 'vitest';
import { createTransferWatcher, type TransferWatchOptions } from './transfer-watch';
import { createPushService } from './push-service';
import { createPushStore } from './push-store';
import { browserPushKeys } from './test/browser-push-keys';

const wallet = `0x${'a'.repeat(40)}`;
const sender = `0x${'b'.repeat(40)}`;
const hash = (id: number) => `0x${id.toString(16).padStart(64, '0')}`;
const cleanup: (() => Promise<void>)[] = [];

afterEach(async () => {
  vi.restoreAllMocks();
  for (const dispose of cleanup.splice(0).reverse()) await dispose();
});

function native(id: number, block = id, to: string | null = sender) {
  return {
    hash: hash(id),
    block_number: block,
    status: 'ok',
    value: '1000000000000000000',
    timestamp: new Date(Date.now() + 1_000).toISOString(),
    from: { hash: wallet },
    to: to === null ? null : { hash: to },
  };
}

function token(id: number, log = 0, block = id) {
  return {
    transaction_hash: hash(id),
    block_number: block,
    block_hash: hash(block),
    log_index: log,
    timestamp: new Date(Date.now() + 1_000).toISOString(),
    from: { hash: wallet },
    to: { hash: sender },
    total: { value: '1000000', decimals: '6' },
    token: { symbol: 'USDC', decimals: '6' },
  };
}

async function fixture(options: TransferWatchOptions = {}) {
  const cache = path.join(process.cwd(), 'node_modules/.cache/transfer-watch-sent');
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
    if (url.searchParams.has('filter')) {
      response.writeHead(400).end();
      return;
    }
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

test('outgoing native and token events each notify once per device across restarts', async () => {
  const f = await fixture();
  await f.subscribe('two');
  f.pages.native = [native(10), native(10)];
  f.pages.token = [token(10, 0), token(10, 1), token(10, 0)];
  expect(await f.watcher().run()).toMatchObject({ sent: 6, explorerFailures: 0 });
  for (const tag of [`native:${hash(10)}`, `token:${hash(10)}:0`, `token:${hash(10)}:1`]) {
    expect(f.payloads().filter((payload) => payload.tag === tag)).toHaveLength(2);
  }
  for (const payload of f.payloads()) {
    expect(payload).toMatchObject({
      title: 'Transaction Sent',
      body: 'A committed transfer left this wallet.',
      category: 'tx_sent',
      url: `/wallet/?screen=tx-detail&hash=${hash(10)}`,
    });
  }
  expect(await f.watcher().run()).toMatchObject({ sent: 0 });
  expect(f.send).toHaveBeenCalledTimes(6);
  expect(f.requests.every((url) => url.searchParams.get('limit') === '50')).toBe(true);
});

test('self, failed, pending, zero-value, unrelated and pre-subscription transfers do not notify', async () => {
  const f = await fixture();
  f.pages.native = [
    native(10, 10, wallet),
    native(9, 9, null),
    { ...native(8), status: 'error' },
    { ...native(7), block_number: null },
    { ...native(6), value: '0' },
    { ...native(5), from: { hash: sender } },
    { ...native(1), timestamp: '2000-01-01T00:00:00.000Z' },
  ];
  f.pages.token = [
    { ...token(10), to: { hash: wallet } },
    { ...token(9), to: null },
    { ...token(8), total: { value: '0' } },
    { ...token(7), block_number: null },
    { ...token(6), from: { hash: sender } },
    { ...token(1), timestamp: '2000-01-01T00:00:00.000Z' },
  ];
  expect(await f.watcher().run()).toMatchObject({ sent: 0, explorerFailures: 0 });
  expect(f.send).not.toHaveBeenCalled();
});

test('outgoing collectibles and mixed-case participants are recognized', async () => {
  const f = await fixture();
  const from = { hash: `0x${'A'.repeat(40)}` };
  f.pages.native = [{ ...native(1), from }];
  f.pages.token = [{ ...token(2), from, total: { token_id: '42' } }];
  expect(await f.watcher().run()).toMatchObject({ sent: 2, explorerFailures: 0 });
  expect(f.payloads().map((payload) => payload.category)).toEqual(['tx_sent', 'tx_sent']);
});

test('received and sent transfers in the same run each deliver once', async () => {
  const f = await fixture();
  const incoming = { from: { hash: sender }, to: { hash: wallet } };
  f.pages.native = [native(4), { ...native(3), ...incoming }];
  f.pages.token = [token(2), { ...token(1), ...incoming }];
  expect(await f.watcher().run()).toMatchObject({ sent: 4, explorerFailures: 0 });
  expect(f.payloads().map((payload) => [payload.tag, payload.category])).toEqual([
    [`token:${hash(1)}:0`, 'tx_received'],
    [`token:${hash(2)}:0`, 'tx_sent'],
    [`native:${hash(3)}`, 'tx_received'],
    [`native:${hash(4)}`, 'tx_sent'],
  ]);
  expect(await f.watcher().run()).toMatchObject({ sent: 0 });
  expect(f.send).toHaveBeenCalledTimes(4);
});

test('a pending notice from an older state file still delivers as received', async () => {
  const f = await fixture();
  const [sub] = await f.store.getAllSubscriptions();
  await writeFile(
    path.join(f.directory, 'transfer-watch.json'),
    JSON.stringify({
      version: 1,
      after: '',
      accounts: {
        [wallet]: {
          native: { block: 1, events: [`native:${hash(1)}`] },
          token: { block: 0, events: [] },
          pending: [{ id: `native:${hash(1)}`, hash: hash(1), endpoints: [sub.endpoint] }],
        },
      },
    })
  );
  expect(await f.watcher().run()).toMatchObject({ sent: 1 });
  expect(f.payloads()).toEqual([
    expect.objectContaining({
      title: 'Transaction Received',
      body: 'You received a committed transfer.',
      category: 'tx_received',
      tag: `native:${hash(1)}`,
    }),
  ]);
  expect(await f.watcher().run()).toMatchObject({ sent: 0 });
});

test('sent notices retain their direction and retry only a definite rejection', async () => {
  const f = await fixture();
  await f.subscribe('two');
  f.pages.native = [native(1)];
  f.send.mockRejectedValueOnce({ statusCode: 503 });
  expect(await f.watcher().run()).toMatchObject({ sent: 1, failed: 1 });
  expect((await f.state()).accounts[wallet].pending).toEqual([
    expect.objectContaining({ direction: 'out', endpoints: [expect.stringContaining('/one')] }),
  ]);
  expect(await f.watcher().run()).toMatchObject({ sent: 1 });
  expect(await f.watcher().run()).toMatchObject({ sent: 0 });
  expect(f.payloads().every((payload) => payload.category === 'tx_sent')).toBe(true);
  expect(f.send).toHaveBeenCalledTimes(3);
});

test('sent transfers share the page and delivery bounds and resume across runs', async () => {
  const f = await fixture({ maxPages: 1, maxDeliveries: 1 });
  f.respond((url) => {
    if (url.pathname.endsWith('/token-transfers')) {
      return { items: [token(4)], next_page_params: null };
    }
    return url.searchParams.has('block_number')
      ? { items: [native(1)], next_page_params: null }
      : { items: [native(3), native(2)], next_page_params: { block_number: 2 } };
  });
  for (let run = 0; run < 4; run++) {
    expect(await f.watcher().run()).toMatchObject({ sent: 1, explorerFailures: 0 });
  }
  expect(await f.watcher().run()).toMatchObject({ sent: 0 });
  expect(
    f
      .payloads()
      .map((payload) => payload.tag)
      .sort()
  ).toEqual([`native:${hash(1)}`, `native:${hash(2)}`, `native:${hash(3)}`, `token:${hash(4)}:0`]);
});
