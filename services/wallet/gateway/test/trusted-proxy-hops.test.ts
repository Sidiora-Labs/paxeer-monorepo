import { afterAll, beforeAll, expect, test } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import { startPostgres, type EphemeralPostgres } from './support/postgres.js';

let pg: EphemeralPostgres;
let app: FastifyInstance;
let poolModule: typeof import('../src/db/pool.js');
let envModule: typeof import('../src/env.js');

beforeAll(async () => {
  process.env.LAYERX_TRUSTED_PROXY_HOPS = '1';
  process.env.LAYERX_TRUSTED_PROXIES = '';
  process.env.LOG_LEVEL = 'error';
  pg = await startPostgres();
  envModule = await import('../src/env.js');
  poolModule = await import('../src/db/pool.js');
  const index = await import('../src/index.js');
  app = await index.buildApp();
  app.get('/client-ip', async (req) => ({ ip: req.ip }));
  await app.ready();
}, 120_000);

afterAll(async () => {
  await app?.close();
  await poolModule?.closePool();
  await pg?.stop();
}, 120_000);

async function trustedHopCountTakesTheLastEntryOfTheForwardingHeader() {
  expect(envModule.env.LAYERX_TRUSTED_PROXY_HOPS).toBe(1);
  expect(envModule.env.LAYERX_TRUSTED_PROXIES).toEqual([]);
  const res = await app.inject({
    method: 'GET',
    url: '/client-ip',
    remoteAddress: '192.0.2.44',
    headers: { 'x-forwarded-for': '198.51.100.7, 203.0.113.9, 10.1.2.3' },
  });
  expect(res.statusCode).toBe(200);
  expect(res.json()).toEqual({ ip: '10.1.2.3' });
}

async function trustedHopCountOfTwoTakesTheEntryBeforeTheLast() {
  const config = envModule.EnvSchema.parse({
    ...process.env,
    LAYERX_TRUSTED_PROXY_HOPS: '2',
    LAYERX_TRUSTED_PROXIES: '',
  });
  const { trustedProxySetting } = await import('../src/index.js');
  const twoHopApp = Fastify({ trustProxy: trustedProxySetting(config) });
  try {
    twoHopApp.get('/client-ip', async (req) => ({ ip: req.ip }));
    const res = await twoHopApp.inject({
      method: 'GET',
      url: '/client-ip',
      remoteAddress: '192.0.2.44',
      headers: { 'x-forwarded-for': '198.51.100.7, 203.0.113.9, 10.1.2.3' },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ip: '203.0.113.9' });
    expect(envModule.env.LAYERX_TRUSTED_PROXY_HOPS).toBe(1);
  } finally {
    await twoHopApp.close();
  }
}

async function trustedHopCountWithoutHeaderGivesThePeer() {
  const res = await app.inject({
    method: 'GET',
    url: '/client-ip',
    remoteAddress: '192.0.2.44',
  });
  expect(res.statusCode).toBe(200);
  expect(res.json()).toEqual({ ip: '192.0.2.44' });
}

function trustedHopCountAndAddressListTogetherAreRefused() {
  const result = envModule.EnvSchema.safeParse({
    ...process.env,
    LAYERX_TRUSTED_PROXY_HOPS: '1',
    LAYERX_TRUSTED_PROXIES: '127.0.0.1/32',
  });
  expect(result.success).toBe(false);
  if (!result.success) {
    expect(result.error.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          path: ['LAYERX_TRUSTED_PROXY_HOPS'],
          message: expect.stringMatching(/LAYERX_TRUSTED_PROXY_HOPS.*LAYERX_TRUSTED_PROXIES/),
        }),
      ])
    );
  }
}

function trustedHopCountDefaultsToZero() {
  const config = envModule.EnvSchema.parse({
    ...process.env,
    LAYERX_TRUSTED_PROXY_HOPS: undefined,
    LAYERX_TRUSTED_PROXIES: '127.0.0.1/32, 10.0.0.0/8, fd00::/8',
  });
  expect(config.LAYERX_TRUSTED_PROXY_HOPS).toBe(0);
  expect(config.LAYERX_TRUSTED_PROXIES).toEqual(['127.0.0.1/32', '10.0.0.0/8', 'fd00::/8']);
  const empty = envModule.EnvSchema.parse({
    ...process.env,
    LAYERX_TRUSTED_PROXY_HOPS: undefined,
    LAYERX_TRUSTED_PROXIES: undefined,
  });
  expect(empty.LAYERX_TRUSTED_PROXY_HOPS).toBe(0);
  expect(empty.LAYERX_TRUSTED_PROXIES).toEqual([]);
}

function trustedHopCountRequiresAnIntegerFromZeroToEight() {
  for (const value of ['-1', '9', '1.5', 'invalid', 'Infinity']) {
    const result = envModule.EnvSchema.safeParse({
      ...process.env,
      LAYERX_TRUSTED_PROXY_HOPS: value,
      LAYERX_TRUSTED_PROXIES: '',
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues).toEqual(
        expect.arrayContaining([expect.objectContaining({ path: ['LAYERX_TRUSTED_PROXY_HOPS'] })])
      );
    }
  }
  for (let count = 0; count <= 8; count++) {
    const config = envModule.EnvSchema.parse({
      ...process.env,
      LAYERX_TRUSTED_PROXY_HOPS: String(count),
      LAYERX_TRUSTED_PROXIES: '',
    });
    expect(config.LAYERX_TRUSTED_PROXY_HOPS).toBe(count);
  }
}

test(
  trustedHopCountTakesTheLastEntryOfTheForwardingHeader.name,
  trustedHopCountTakesTheLastEntryOfTheForwardingHeader
);
test(
  trustedHopCountOfTwoTakesTheEntryBeforeTheLast.name,
  trustedHopCountOfTwoTakesTheEntryBeforeTheLast
);
test(trustedHopCountWithoutHeaderGivesThePeer.name, trustedHopCountWithoutHeaderGivesThePeer);
test(
  trustedHopCountAndAddressListTogetherAreRefused.name,
  trustedHopCountAndAddressListTogetherAreRefused
);
test(trustedHopCountDefaultsToZero.name, trustedHopCountDefaultsToZero);
test(
  trustedHopCountRequiresAnIntegerFromZeroToEight.name,
  trustedHopCountRequiresAnIntegerFromZeroToEight
);
