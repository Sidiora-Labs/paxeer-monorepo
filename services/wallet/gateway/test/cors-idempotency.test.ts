import Fastify from 'fastify';
import cors from '@fastify/cors';
import { afterEach, describe, expect, it } from 'vitest';
import { corsOptions } from '../src/cors.js';

const origins = ['https://evoswap.app', 'https://paxportwallet.com'];
const apps: ReturnType<typeof Fastify>[] = [];

afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()));
});

async function preflight(origin: string) {
  const app = Fastify();
  apps.push(app);
  await app.register(cors, corsOptions(origins));
  return app.inject({
    method: 'OPTIONS',
    url: '/v1/wallet/send',
    headers: {
      origin,
      'access-control-request-method': 'POST',
      'access-control-request-headers': 'content-type,authorization,idempotency-key',
    },
  });
}

describe('C3: human send preflight', () => {
  it.each(origins)('admits Idempotency-Key from %s', async (origin) => {
    const response = await preflight(origin);
    expect(response.statusCode).toBe(204);
    expect(response.body).toBe('');
    expect(response.headers['access-control-allow-origin']).toBe(origin);
    expect(response.headers['access-control-allow-credentials']).toBe('true');
    expect(response.headers['access-control-expose-headers']).toBeUndefined();
    expect(
      String(response.headers['access-control-allow-headers'])
        .toLowerCase()
        .split(',')
        .map((header) => header.trim())
    ).toEqual([
      'content-type',
      'authorization',
      'idempotency-key',
      'x-agent-key',
      'x-agent-nonce',
      'x-agent-expires',
      'x-agent-signature',
      'x-agent-attestor-authorization-id',
      'x-agent-attestor-authorization',
    ]);
    expect(response.headers['access-control-allow-methods']).toBe(
      'GET, POST, PUT, DELETE, OPTIONS'
    );
  });

  it.each(['https://unlisted.example', 'https://evoswap.app.unlisted.example'])(
    'refuses browser access from %s',
    async (origin) => {
      const response = await preflight(origin);
      // CORS refuses browser access by withholding the allow-origin header.
      expect(response.headers['access-control-allow-origin']).toBeUndefined();
    }
  );
});
