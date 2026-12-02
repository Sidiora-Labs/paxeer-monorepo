import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

const store = vi.hoisted(() => ({
  getObjectString: vi.fn<typeof import('@/lib/railwayS3').getObjectString>(),
  getObjectBytes: vi.fn<typeof import('@/lib/railwayS3').getObjectBytes>(),
  listKeys: vi.fn<typeof import('@/lib/railwayS3').listKeys>(),
}));

vi.mock('@/lib/railwayS3', () => store);

const settingNames = [
  'S3_ENDPOINT_URL',
  'S3_ACCESS_KEY_ID',
  'S3_SECRET_ACCESS_KEY',
  'S3_BUCKET',
] as const;
const address = `0x${'1'.repeat(40)}`;
const appOrigin = `https://${randomUUID()}.invalid`;
const metadataValue = { poolAddress: address, createdAt: 1, updatedAt: 2 };

beforeEach(() => {
  vi.resetModules();
  vi.resetAllMocks();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

function configureStore() {
  for (const name of settingNames) vi.stubEnv(name, randomUUID());
  vi.stubEnv('S3_REGION', undefined);
}

function metadataRequest(query = '') {
  return new NextRequest(`${appOrigin}/wallet/api/token-metadata/${query}`);
}

function iconRequest(tokenAddress = address) {
  return new NextRequest(`${appOrigin}/wallet/api/token-icon/${tokenAddress}/`);
}

function iconParams(tokenAddress = address) {
  return { params: Promise.resolve({ address: tokenAddress }) };
}

async function expectError(
  response: Response,
  status: number,
  code: string,
  message: string,
  cacheControl = 'no-store'
) {
  expect(response.status).toBe(status);
  expect(response.headers.get('cache-control')).toBe(cacheControl);
  expect(response.headers.get('content-type')).toBe('application/json; charset=utf-8');
  expect(await response.json()).toEqual({ error: { code, message } });
}

function expectNoStoreReads() {
  expect(store.getObjectString).not.toHaveBeenCalled();
  expect(store.getObjectBytes).not.toHaveBeenCalled();
  expect(store.listKeys).not.toHaveBeenCalled();
}

function metadata_is_not_exposed_as_a_wallet_http_route() {
  for (const extension of ['ts', 'tsx', 'js', 'jsx']) {
    expect(existsSync(path.join(__dirname, `route.${extension}`))).toBe(false);
  }
}

async function token_metadata_answers_503_while_the_object_store_is_unset() {
  configureStore();
  const { GET } = await import('./metadata');
  const { missingObjectStoreSettings } = await import('@/server/object-store-settings');
  expect(missingObjectStoreSettings()).toEqual([]);
  store.listKeys.mockResolvedValue([`launchpad/metadata/${address}.json`]);
  store.getObjectString.mockResolvedValue(JSON.stringify(metadataValue));
  const cached = await GET(metadataRequest());
  expect(cached.status).toBe(200);
  expect(await cached.json()).toEqual({ [address]: metadataValue });
  vi.clearAllMocks();

  for (const value of [undefined, '', ' \t\n ']) {
    for (const missing of [...settingNames.map((name) => [name]), [...settingNames]]) {
      configureStore();
      for (const name of missing) vi.stubEnv(name, value);
      expect(missingObjectStoreSettings()).toEqual(missing);
      for (const query of [`?poolAddress=${address}`, '']) {
        await expectError(
          await GET(metadataRequest(query)),
          503,
          'OBJECT_STORE_UNSET',
          'Object store is not configured'
        );
      }
      expectNoStoreReads();
    }
  }
}

async function token_icon_answers_404_with_a_day_of_caching_while_the_object_store_is_unset() {
  const { GET } = await import('../token-icon/[address]/route');
  for (const value of [undefined, '', ' \t\n ']) {
    for (const missing of [...settingNames.map((name) => [name]), [...settingNames]]) {
      configureStore();
      for (const name of missing) vi.stubEnv(name, value);
      await expectError(
        await GET(iconRequest(), iconParams()),
        404,
        'TOKEN_ICON_NOT_FOUND',
        'Token icon was not found',
        'public, max-age=86400'
      );
      expectNoStoreReads();
    }
  }
}

async function object_store_routes_answer_400_before_they_read_the_settings() {
  for (const name of settingNames) vi.stubEnv(name, undefined);
  const settings = await import('@/server/object-store-settings');
  const settingsRead = vi.spyOn(settings, 'missingObjectStoreSettings');
  const { GET: metadataGET } = await import('./metadata');
  const { GET: iconGET } = await import('../token-icon/[address]/route');
  settingsRead.mockClear();
  await expectError(
    await metadataGET(metadataRequest('?unknown=value')),
    400,
    'QUERY_INVALID',
    'Query is invalid'
  );
  await expectError(
    await metadataGET(metadataRequest('?poolAddress=invalid')),
    400,
    'ADDRESS_INVALID',
    'Token address is invalid'
  );
  await expectError(
    await iconGET(iconRequest('invalid'), iconParams('invalid')),
    400,
    'ADDRESS_INVALID',
    'Token address is invalid'
  );
  expect(settingsRead).not.toHaveBeenCalled();
  expectNoStoreReads();
}

async function object_store_routes_keep_502_for_a_store_that_fails() {
  configureStore();
  const { GET: metadataGET } = await import('./metadata');
  const { GET: iconGET } = await import('../token-icon/[address]/route');
  const unavailable = new Error('Object store is unavailable');
  store.getObjectString.mockRejectedValue(unavailable);
  store.getObjectBytes.mockRejectedValue(unavailable);
  store.listKeys.mockRejectedValue(unavailable);

  for (const query of [`?poolAddress=${address}`, '']) {
    await expectError(
      await metadataGET(metadataRequest(query)),
      502,
      'TOKEN_METADATA_UNAVAILABLE',
      'Token metadata is temporarily unavailable'
    );
  }
  await expectError(
    await iconGET(iconRequest(), iconParams()),
    502,
    'TOKEN_ICON_UNAVAILABLE',
    'Token icon is temporarily unavailable'
  );
  expect(store.getObjectString).toHaveBeenCalledWith(`launchpad/metadata/${address}.json`, 65_536);
  expect(store.listKeys).toHaveBeenCalledWith('launchpad/metadata/', 1_000);
  expect(store.getObjectBytes).toHaveBeenCalledWith(
    `launchpad/tokenIcons/${address}.png`,
    1_048_576
  );

  store.getObjectString.mockResolvedValue(null);
  store.getObjectBytes.mockResolvedValue(null);
  await expectError(
    await metadataGET(metadataRequest(`?poolAddress=${address}`)),
    404,
    'TOKEN_METADATA_NOT_FOUND',
    'Token metadata was not found'
  );
  await expectError(
    await iconGET(iconRequest(), iconParams()),
    404,
    'TOKEN_ICON_NOT_FOUND',
    'Token icon was not found',
    'public, max-age=86400'
  );
}

test(
  token_metadata_answers_503_while_the_object_store_is_unset.name,
  token_metadata_answers_503_while_the_object_store_is_unset
);
test(
  token_icon_answers_404_with_a_day_of_caching_while_the_object_store_is_unset.name,
  token_icon_answers_404_with_a_day_of_caching_while_the_object_store_is_unset
);
test(
  object_store_routes_answer_400_before_they_read_the_settings.name,
  object_store_routes_answer_400_before_they_read_the_settings
);
test(
  object_store_routes_keep_502_for_a_store_that_fails.name,
  object_store_routes_keep_502_for_a_store_that_fails
);
test(
  metadata_is_not_exposed_as_a_wallet_http_route.name,
  metadata_is_not_exposed_as_a_wallet_http_route
);
