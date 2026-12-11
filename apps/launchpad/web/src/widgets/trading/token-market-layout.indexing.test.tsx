// @vitest-environment jsdom
/**
 * A coin created on chain that the indexer has not reached yet: the pool detail answers 404 and
 * search has no row, but the on-chain registry (`getPoolMetadata`) knows the pool. The coin page
 * must show an "indexing" state with the chain-backed trade panel, never "Coin not found".
 * Runs the real TokenMarketLayout with the app providers against a real local HTTP origin that
 * also serves the chain RPC.
 */
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import React, { act } from 'react';
import type { Root } from 'react-dom/client';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { decodeFunctionData, encodeFunctionResult, parseAbi, type Hex } from 'viem';
import { CORE_DEPLOYMENT } from '@/core/network/deployment';

vi.mock('next/image', async importOriginal => {
  const mod = await importOriginal<{ default: unknown }>();
  const cjs = mod.default as { default?: unknown } | undefined;
  return { ...mod, default: cjs && typeof cjs === 'object' && 'default' in cjs ? cjs.default : mod.default };
});

(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

const pool = '0x00000000000000000000000000000000000000b7';
const token = '0x00000000000000000000000000000000000000c8';
const creator = '0x00000000000000000000000000000000000000d9';
const registryAbi = parseAbi(['function getPoolMetadata(address pool) view returns ((address creator,address token,address optical,uint256 nftId,uint256 createdAt,uint256 createdBlock))']);
const notServed = { code: 'DEPENDENCY_UNAVAILABLE', message: 'no backing service', requestId: '0f0e2a8e-5b3c-4d8a-9a1e-2c6d7b8f9a01', retryable: false, retryAfterMs: null, fieldErrors: [], details: null };
const seen: string[] = [];
const registryReads: string[] = [];

type RpcCall = { id: number; method: string; params?: unknown[] };
function rpc(call: RpcCall) {
  if (call.method === 'eth_chainId') return { jsonrpc: '2.0', id: call.id, result: '0x7d' };
  if (call.method === 'eth_call') {
    const { to, data } = (call.params?.[0] ?? {}) as { to?: string; data?: Hex };
    if (to?.toLowerCase() === CORE_DEPLOYMENT.poolRegistry.toLowerCase() && data) {
      const decoded = decodeFunctionData({ abi: registryAbi, data });
      const asked = String(decoded.args[0]).toLowerCase();
      registryReads.push(asked);
      const known = asked === pool;
      const zero = '0x0000000000000000000000000000000000000000';
      return { jsonrpc: '2.0', id: call.id, result: encodeFunctionResult({ abi: registryAbi, functionName: 'getPoolMetadata', result: { creator: known ? creator : zero, token: known ? token : zero, optical: zero, nftId: known ? 1n : 0n, createdAt: known ? 1_700_000_000n : 0n, createdBlock: known ? 42n : 0n } }) };
    }
  }
  return { jsonrpc: '2.0', id: call.id, error: { code: -32601, message: 'not served' } };
}

const server = createServer((request, response) => {
  response.setHeader('Access-Control-Allow-Origin', '*');
  if (request.method === 'OPTIONS') {
    response.setHeader('Access-Control-Allow-Methods', 'GET,POST');
    response.setHeader('Access-Control-Allow-Headers', '*');
    response.statusCode = 204; response.end(); return;
  }
  const url = request.url ?? '';
  seen.push(`${request.method} ${url}`);
  const reply = (status: number, payload: unknown) => { response.statusCode = status; response.setHeader('Content-Type', 'application/json'); response.end(JSON.stringify(payload)); };
  if (request.method === 'POST' && (url === '/' || url === '')) {
    let body = '';
    request.on('data', chunk => { body += chunk; });
    request.on('end', () => {
      const parsed = JSON.parse(body) as RpcCall | RpcCall[];
      reply(200, Array.isArray(parsed) ? parsed.map(rpc) : rpc(parsed));
    });
    return;
  }
  if (url === `/v2/pools/${pool}`) return reply(404, { ...notServed, code: 'NOT_FOUND', message: 'NOT_FOUND' });
  if (url.startsWith('/v2/search')) return reply(200, { requestId: '0f0e2a8e-5b3c-4d8a-9a1e-2c6d7b8f9a01', generatedAt: new Date().toISOString(), nextCursor: null, quality: 'complete', revision: '1', watermark: null, data: { items: [] } });
  return reply(503, notServed);
});
const origin = await new Promise<string>(resolve => server.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}`)));
for (const name of ['DATA_API_URL', 'GATEWAY_URL', 'USER_API_URL', 'METADATA_API_URL', 'PNL_API_URL', 'SOCIAL_API_URL', 'RPC_URL']) process.env[`NEXT_PUBLIC_${name}`] = origin;
process.env.NEXT_PUBLIC_STREAM_ORIGIN = 'ws://127.0.0.1:1';

const { createRoot } = await import('react-dom/client');
const { SdkClient } = await import('@kindle/sdk');
const AppProviders = (await import('@/ui/providers/app-providers')).default;
const { MarketClientProvider } = await import('@/page-modules/token/market-session-context');
const { default: TokenMarketLayout } = await import('./token-market-layout');
await import('./trade-panel');

async function settle(ms: number) { await act(async () => { await new Promise(resolve => setTimeout(resolve, ms)); }); }
async function waitFor(check: () => boolean, timeoutMs = 10_000) {
  const deadline = Date.now() + timeoutMs;
  while (!check()) {
    if (Date.now() > deadline) throw new Error(`Condition not met in time: ${document.body.textContent?.slice(0, 600)}`);
    await settle(25);
  }
}

let root: Root | undefined;
afterAll(() => { if (root) act(() => root!.unmount()); server.close(); });

describe('coin page for a pool the registry knows but the indexer has not reached', () => {
  it('shows the indexing state with the chain-backed trade panel instead of "Coin not found"', async () => {
    const stream = 'ws://127.0.0.1:1';
    const client = new SdkClient({ apiOrigin: origin, identityOrigin: origin, mediaOrigin: origin, streamOrigin: stream, approvedStreamOrigins: [stream], production: false });
    // The trade panel reads its spacing token from the document; no stylesheet is loaded here.
    document.documentElement.style.setProperty('--sl-space-2', '8px');
    const container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => { root!.render(<AppProviders><MarketClientProvider client={client}><TokenMarketLayout poolAddress={pool} /></MarketClientProvider></AppProviders>); });

    await waitFor(() => container.querySelector('[data-coin-state]') !== null);
    const page = container.querySelector('[data-coin-state]') as HTMLElement;
    expect(page.getAttribute('data-coin-state')).toBe('indexing');
    expect(page.getAttribute('data-market-pool')).toBe(pool);
    expect(container.textContent).not.toContain('Coin not found');
    expect(container.querySelector('section[aria-label="Coin indexing"] h2')?.textContent).toMatch(/indexed/i);
    // The registry was read for this pool after detail and search both missed.
    expect(registryReads).toContain(pool);
    expect(seen).toContain(`GET /v2/pools/${pool}`);
    // The trade panel reads the pool from the chain, so it renders while indexing is pending.
    await waitFor(() => container.querySelector('form[aria-label="Trade"]') !== null);
    // No live market topics exist for an unindexed pool.
    expect(seen.filter(row => row.includes('/v2/snapshots'))).toEqual([]);
  }, 30_000);
});
