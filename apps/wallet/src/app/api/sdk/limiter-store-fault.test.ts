import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { NextRequest } from 'next/server';
import { expect, test, vi } from 'vitest';

async function limiter_store_fault_leaves_the_routes_to_their_upstream() {
  const directory = await mkdtemp(path.join(tmpdir(), 'wallet-limiter-routes-'));
  const obstruction = path.join(directory, 'file');
  const contents = 'wallet data directory';
  const hits: string[] = [];
  const bodies = new Map([
    ['/api/v2/stats/limiter', '{"source":"wallet"}'],
    ['/sdk/stats/batch', '{"source":"sdk"}'],
    ['/metadata/logo/token.png', 'wallet-logo'],
  ]);
  const server = createServer((request, response) => {
    const url = request.url ?? '';
    hits.push(url);
    response.writeHead(200, {
      'Content-Type': url.endsWith('.png') ? 'image/png' : 'application/json',
    });
    response.end(bodies.get(url));
  });
  try {
    await writeFile(obstruction, contents);
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Expected a TCP listener');
    const origin = `http://127.0.0.1:${address.port}`;
    vi.stubEnv('RATE_LIMIT_STORE_PATH', path.join(obstruction, 'rates.json'));
    vi.stubEnv('BLOCKSCOUT_UPSTREAM_BASE', origin);
    vi.stubEnv('POOL_STATS_UPSTREAM_BASE', `${origin}/sdk`);
    vi.stubEnv('POOL_METADATA_UPSTREAM_BASE', `${origin}/metadata`);
    vi.resetModules();
    const wallet = await import('../wallet/[...path]/route');
    const sdk = await import('./[...path]/route');
    const logo = await import('../sidiora/logo/[...path]/route');
    const responses = await Promise.all([
      wallet.GET(new NextRequest(`${origin}/api/wallet/api/v2/stats/limiter`), {
        params: Promise.resolve({ path: ['api', 'v2', 'stats', 'limiter'] }),
      }),
      sdk.GET(new NextRequest(`${origin}/api/sdk/stats/stats/batch`), {
        params: Promise.resolve({ path: ['stats', 'stats', 'batch'] }),
      }),
      logo.GET(new NextRequest(`${origin}/api/sidiora/logo/token.png`), {
        params: Promise.resolve({ path: ['token.png'] }),
      }),
    ]);
    for (const [index, [url, body]] of [...bodies].entries()) {
      const response = responses[index];
      const text = await response.text();
      expect.soft(response.status).toBe(200);
      expect.soft(response.status).not.toBe(502);
      expect.soft(text).toBe(body);
      expect.soft(text).not.toContain('UPSTREAM_UNAVAILABLE');
      expect.soft(hits.filter((hit) => hit === url)).toHaveLength(1);
    }
    expect(await readFile(obstruction, 'utf8')).toBe(contents);
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
      server.closeAllConnections();
    });
    vi.unstubAllEnvs();
    vi.resetModules();
    await rm(directory, { recursive: true, force: true });
  }
}

test(
  limiter_store_fault_leaves_the_routes_to_their_upstream,
  limiter_store_fault_leaves_the_routes_to_their_upstream
);
