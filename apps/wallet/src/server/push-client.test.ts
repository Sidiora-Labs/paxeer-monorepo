// @vitest-environment jsdom
import { createServer, type Server } from 'node:http';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Wallet } from 'ethers';
import { NextRequest } from 'next/server';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { preferencesRepository } from '@/platform/storage/repositories';
import {
  clearWalletAddressForPush,
  setWalletAddressForPush,
  sendSubscriptionToServer,
  heartbeat,
  removeSubscriptionFromServer,
} from '@/lib/push';
import { browserPushKeys } from './test/browser-push-keys';

let server: Server;
let directory: string;
let origin: string;
declare const jsdom: { reconfigure(options: { url: string }): void };
let post: typeof import('../app/api/push/subscribe/route').POST;
let remove: typeof import('../app/api/push/subscribe/route').DELETE;
let getSubscription: typeof import('./push-store').getSubscription;
const requests: { path: string; method: string; body: Record<string, unknown>; status: number }[] =
  [];
const previousDirectory = process.env.PUSH_DATA_DIR;

beforeAll(async () => {
  directory = await mkdtemp(path.join(tmpdir(), 'wallet-push-client-'));
  process.env.PUSH_DATA_DIR = directory;
  ({ POST: post, DELETE: remove } = await import('../app/api/push/subscribe/route'));
  ({ getSubscription } = await import('./push-store'));
  server = createServer((request, response) => {
    void (async () => {
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(Buffer.from(chunk));
      const body = Buffer.concat(chunks).toString('utf8');
      const method = request.method ?? '';
      const handler = method === 'POST' ? post : remove;
      const result = await handler(
        new NextRequest(new URL(request.url ?? '', origin), {
          method,
          body,
          headers: { 'Content-Type': 'application/json' },
        })
      );
      requests.push({
        path: request.url ?? '',
        method,
        body: JSON.parse(body),
        status: result.status,
      });
      response
        .writeHead(result.status, Object.fromEntries(result.headers))
        .end(Buffer.from(await result.arrayBuffer()));
    })().catch(() => response.writeHead(500).end());
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string')
    throw new Error('Push subscription listener is unavailable');
  origin = `http://127.0.0.1:${address.port}`;
  jsdom.reconfigure({ url: `${origin}/wallet/` });
});

afterAll(async () => {
  clearWalletAddressForPush();
  if (server) {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve()))
    );
  }

  if (previousDirectory === undefined) delete process.env.PUSH_DATA_DIR;
  else process.env.PUSH_DATA_DIR = previousDirectory;
  if (directory) await rm(directory, { recursive: true, force: true });
});

async function push_subscribe_heartbeat_and_delete_use_the_canonical_address_and_transmit_preferences() {
  const wallet = new Wallet(`0x${randomBytes(32).toString('hex')}`);
  const subscription = {
    endpoint: 'https://fcm.googleapis.com/fcm/send/wallet-client',
    keys: browserPushKeys(),
  };
  preferencesRepository.update((current) => ({
    ...current,
    notifications: { ...current.notifications, tx_received: false, news: false },
  }));
  setWalletAddressForPush(wallet.address, (message) => wallet.signMessage(message));
  expect((await sendSubscriptionToServer(subscription)).ok).toBe(true);
  expect((await getSubscription(subscription.endpoint))?.walletAddress).toBe(
    wallet.address.toLowerCase()
  );
  expect((await heartbeat(subscription)).ok).toBe(true);
  await removeSubscriptionFromServer(subscription.endpoint);
  expect(await getSubscription(subscription.endpoint)).toBeNull();
  expect(requests.map(({ path, method, status }) => ({ path, method, status }))).toEqual([
    { path: '/wallet/api/push/subscribe/', method: 'POST', status: 200 },
    { path: '/wallet/api/push/subscribe/', method: 'POST', status: 200 },
    { path: '/wallet/api/push/subscribe/', method: 'DELETE', status: 200 },
  ]);
  for (const request of requests.filter((request) => request.method === 'POST')) {
    expect(request.body.notifications).toEqual(preferencesRepository.read().notifications);
  }
}

test(
  push_subscribe_heartbeat_and_delete_use_the_canonical_address_and_transmit_preferences.name,
  push_subscribe_heartbeat_and_delete_use_the_canonical_address_and_transmit_preferences
);
