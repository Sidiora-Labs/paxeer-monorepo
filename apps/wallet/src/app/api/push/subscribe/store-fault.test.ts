import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, expect, test, vi } from 'vitest';
import { browserPushKeys } from '@/server/test/browser-push-keys';

const directories: string[] = [];

afterEach(async () => {
  vi.unstubAllEnvs();
  vi.resetModules();
  await Promise.all(
    directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true }))
  );
});

async function temporaryDirectory() {
  const directory = await mkdtemp(path.join(tmpdir(), 'wallet-push-store-'));
  directories.push(directory);
  return directory;
}

function subscription() {
  return {
    endpoint: 'https://fcm.googleapis.com/fcm/send/store-availability',
    walletAddress: `0x${'a'.repeat(40)}`,
    keys: browserPushKeys(),
    createdAt: Date.now(),
    lastActiveAt: Date.now(),
  };
}

async function push_store_fault_answers_with_its_own_code() {
  const directory = await temporaryDirectory();
  const obstruction = path.join(directory, 'file');
  await writeFile(obstruction, 'push store data');
  const dataDirectory = path.join(obstruction, 'push');
  vi.stubEnv('PUSH_DATA_DIR', dataDirectory);
  vi.resetModules();
  const { createPushStore, PushStoreUnavailableError } = await import('@/server/push-store');
  const { boundaryErrorResponse } = await import('@/server/http');
  const store = createPushStore(dataDirectory);
  const input = subscription();
  const error: unknown = await store.upsertSubscription(input).catch((error: unknown) => error);
  expect(error).toBeInstanceOf(PushStoreUnavailableError);
  expect(error).toMatchObject({
    status: 503,
    code: 'PUSH_STORE_UNAVAILABLE',
    cause: expect.objectContaining({ code: expect.any(String) }),
  });
  const response = boundaryErrorResponse(error);
  expect(response.status).toBe(503);
  const body = await response.json();
  expect(body).toEqual({
    error: { code: 'PUSH_STORE_UNAVAILABLE', message: 'Push storage is unavailable' },
  });
  expect(JSON.stringify(body)).not.toContain(directory);
  await expect(store.getAllSubscriptions()).rejects.toBeInstanceOf(PushStoreUnavailableError);
  await expect(store.getAllCampaigns()).rejects.toBeInstanceOf(PushStoreUnavailableError);
  await expect(
    store.addCampaign({ id: 'availability', title: 'Title', body: 'Body' })
  ).rejects.toBeInstanceOf(PushStoreUnavailableError);
  const { removeOwnedSubscription } = await import('./unsubscribe');
  await expect(
    removeOwnedSubscription({
      ...input,
      issuedAt: Math.floor(Date.now() / 1000),
      signature: 'unused',
    })
  ).rejects.toBeInstanceOf(PushStoreUnavailableError);
  expect(await readFile(obstruction, 'utf8')).toBe('push store data');
}

async function push_store_guard_passes_mutator_and_corrupt_errors() {
  const directory = await temporaryDirectory();
  vi.stubEnv('PUSH_DATA_DIR', directory);
  vi.resetModules();
  const { createPushStore, guardPushStore, PushStoreUnavailableError } = await import(
    '@/server/push-store'
  );
  const { AtomicJsonStore, DurableStoreCorruptError } = await import('@/server/atomic-json-store');
  const { removeOwnedSubscription } = await import('./unsubscribe');
  const input = subscription();
  const error: unknown = await removeOwnedSubscription({
    ...input,
    issuedAt: Math.floor(Date.now() / 1000),
    signature: 'unused',
  }).catch((error: unknown) => error);
  expect(error).not.toBeInstanceOf(PushStoreUnavailableError);
  expect(error).toMatchObject({ status: 401, code: 'SUBSCRIPTION_UNPROVEN' });

  const guarded = guardPushStore(
    new AtomicJsonStore<number>({
      filePath: path.join(directory, 'number.json'),
      empty: () => 0,
      parse: (value) => {
        if (typeof value !== 'number') throw new TypeError('Number required');
        return value;
      },
    })
  );
  const mutatorError = new TypeError('Value is invalid');
  await expect(
    guarded.update(() => {
      throw mutatorError;
    })
  ).rejects.toBe(mutatorError);
  await expect(
    guarded.update(async () => {
      throw mutatorError;
    })
  ).rejects.toBe(mutatorError);

  const store = createPushStore(directory);
  await store.upsertSubscription(input);
  await writeFile(path.join(directory, 'subscriptions.json'), '{corrupted-durable-store');
  await expect(store.getAllSubscriptions()).rejects.toBeInstanceOf(DurableStoreCorruptError);
  await expect(store.upsertSubscription(input)).rejects.toBeInstanceOf(DurableStoreCorruptError);
  await store.addCampaign({ id: 'corruption', title: 'Title', body: 'Body' });
  await writeFile(path.join(directory, 'campaigns.json'), '{corrupted-durable-store');
  await expect(store.getAllCampaigns()).rejects.toBeInstanceOf(DurableStoreCorruptError);
  await expect(
    store.addCampaign({ id: 'another', title: 'Title', body: 'Body' })
  ).rejects.toBeInstanceOf(DurableStoreCorruptError);
}

test(push_store_fault_answers_with_its_own_code, push_store_fault_answers_with_its_own_code);
test(
  push_store_guard_passes_mutator_and_corrupt_errors,
  push_store_guard_passes_mutator_and_corrupt_errors
);
