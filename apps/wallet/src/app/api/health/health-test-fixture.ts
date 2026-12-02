import { channel } from 'node:diagnostics_channel';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { expect, vi } from 'vitest';
import 'next/server';
import '@/wallet/config';
import '@/lib/constants';
import '@/lib/observability';
import '@/server/http';

export const HEALTH_IDENTITY_KEY = 'health-route-fixture';
export const REQUIRED_HEALTH_PARTS = ['rpc', 'indexer', 'supabase', 'embeddedWallet'] as const;
type RequiredHealthPart = (typeof REQUIRED_HEALTH_PARTS)[number];

export async function withHealthTestFixture(
  run: (fixture: {
    origin: string;
    readBase: string;
    requests: Array<{
      method: string | undefined;
      path: string | undefined;
      body: string;
      apikey: string | string[] | undefined;
    }>;
    outgoingUrls: string[];
    state: {
      chainId: unknown;
      failingPart: RequiredHealthPart | undefined;
      gatewayStatus: number;
      gatewayVersion: unknown;
      gatewayChainId: number;
      gatewayService: string;
    };
    readiness: () => Promise<Response>;
  }) => Promise<void>
) {
  const state = {
    chainId: '0x7d' as unknown,
    failingPart: undefined as RequiredHealthPart | undefined,
    gatewayStatus: 200,
    gatewayVersion: '0.1.0' as unknown,
    gatewayChainId: 125,
    gatewayService: 'paxeer-wallet-api',
  };
  const requests: Array<{
    method: string | undefined;
    path: string | undefined;
    body: string;
    apikey: string | string[] | undefined;
  }> = [];
  const outgoingUrls: string[] = [];
  const requestChannel = channel('undici:request:create');
  const recordOutgoingUrl = (message: unknown) => {
    const { request } = message as { request: { origin: string; path: string } };
    outgoingUrls.push(`${request.origin}${request.path}`);
  };
  const server = createServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(Buffer.from(chunk));
    requests.push({
      method: request.method,
      path: request.url,
      body: Buffer.concat(chunks).toString('utf-8'),
      apikey: request.headers.apikey,
    });
    response.setHeader('Content-Type', 'application/json');
    const part =
      request.method === 'POST' && request.url === '/rpc'
        ? 'rpc'
        : request.method === 'GET' && request.url === '/indexer/api/health/liveness'
          ? 'indexer'
          : request.method === 'GET' && request.url === '/identity/auth/v1/health'
            ? 'supabase'
            : request.method === 'GET' && request.url === '/healthz'
              ? 'embeddedWallet'
              : undefined;
    if (!part) {
      response.writeHead(404);
      response.end(JSON.stringify({ error: 'not_found' }));
    } else if (part === 'supabase' && request.headers.apikey !== HEALTH_IDENTITY_KEY) {
      response.writeHead(401);
      response.end(JSON.stringify({ message: 'invalid api key' }));
    } else if (state.failingPart === part) {
      response.writeHead(503);
      response.end(JSON.stringify({ error: 'unavailable' }));
    } else if (part === 'rpc') {
      response.end(JSON.stringify({ jsonrpc: '2.0', id: 1, result: state.chainId }));
    } else if (part === 'embeddedWallet') {
      response.writeHead(state.gatewayStatus);
      response.end(
        JSON.stringify({
          ok: true,
          service: state.gatewayService,
          version: state.gatewayVersion,
          chain_id: state.gatewayChainId,
        })
      );
    } else {
      response.end(JSON.stringify({ ok: true }));
    }
  });
  const envNames = [
    'BLOCKSCOUT_UPSTREAM_BASE',
    'NEXT_PUBLIC_PAXEER_WALLET_API',
    'NEXT_PUBLIC_PAXEER_RPC_URL',
    'NEXT_PUBLIC_SUPABASE_URL',
    'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY',
    'NEXT_PUBLIC_AUTH_REDIRECT_URL',
    'NEXT_PUBLIC_VAPID_PUBLIC_KEY',
    'VAPID_PRIVATE_KEY',
    'HEALTH_CAPTURE_DEGRADED',
  ];
  const originalEnv = envNames.map((name) => [name, process.env[name]] as const);

  try {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Expected a TCP listener');
    const origin = `http://127.0.0.1:${address.port}`;
    const readBase = `${origin}/indexer`;
    process.env.BLOCKSCOUT_UPSTREAM_BASE = `${readBase}///`;
    process.env.NEXT_PUBLIC_PAXEER_WALLET_API = origin;
    process.env.NEXT_PUBLIC_PAXEER_RPC_URL = `${origin}/rpc`;
    process.env.NEXT_PUBLIC_SUPABASE_URL = `${origin}/identity`;
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = HEALTH_IDENTITY_KEY;
    delete process.env.NEXT_PUBLIC_AUTH_REDIRECT_URL;
    process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY = 'health-route-fixture-public';
    process.env.VAPID_PRIVATE_KEY = 'health-route-fixture-private';
    process.env.HEALTH_CAPTURE_DEGRADED = 'false';

    vi.resetModules();
    const { GET } = await import('./route');
    requestChannel.subscribe(recordOutgoingUrl);
    await run({
      origin,
      readBase,
      requests,
      outgoingUrls,
      state,
      readiness: () => GET(new Request(`${origin}/api/health?mode=readiness`)),
    });
  } finally {
    requestChannel.unsubscribe(recordOutgoingUrl);
    for (const [name, value] of originalEnv) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    vi.resetModules();
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
      server.closeAllConnections();
    });
  }
}

export async function assertHealthRpcChainReadiness(
  cases: ReadonlyArray<{ chainId: unknown; status: 'ok' | 'degraded' }>
) {
  await withHealthTestFixture(async ({ state, requests, readiness }) => {
    for (const scenario of cases) {
      state.chainId = scenario.chainId;
      requests.length = 0;
      const response = await readiness();
      const body = await response.json();

      expect(requests).toEqual([
        {
          method: 'POST',
          path: '/rpc',
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_chainId', params: [] }),
          apikey: undefined,
        },
        { method: 'GET', path: '/indexer/api/health/liveness', body: '', apikey: undefined },
        { method: 'GET', path: '/identity/auth/v1/health', body: '', apikey: HEALTH_IDENTITY_KEY },
        { method: 'GET', path: '/healthz', body: '', apikey: undefined },
      ]);
      expect(body.checks.rpc).toEqual({ status: scenario.status, latencyMs: expect.any(Number) });
      for (const name of ['indexer', 'supabase', 'embeddedWallet', 'push']) {
        expect(body.checks[name]).toEqual({ status: 'ok', latencyMs: expect.any(Number) });
      }
      expect(body.status).toBe(scenario.status);
      expect(body.check).toBe('readiness');
      expect(body.apiVersion).toBe('0.1.0');
      expect(response.status).toBe(scenario.status === 'ok' ? 200 : 503);
      expect(response.headers.get('cache-control')).toBe('no-store');
    }
  });
}
