import { afterEach, expect, it, vi } from 'vitest';
import { encodeAbiParameters, erc20Abi, http, numberToHex, publicActions, zeroAddress } from 'viem';
import { chainReadClient } from './chain-reads';
import { createWagmiConfig } from './wagmi-config';

const url = 'http://localhost:1234';
const chain = {
  id: 125, name: 'Paxeer', nativeCurrency: { name: 'PAX', symbol: 'PAX', decimals: 18 },
  rpcUrls: { default: { http: [url] } },
} as const;
const read = { address: zeroAddress, abi: erc20Abi, functionName: 'totalSupply', blockNumber: 42n } as const;
const word = numberToHex(7, { size: 32 });

function record(count: number, mode?: 'reject' | 'revert') {
  const bodies: { method: string; params: [{ to?: string; data: string }, string] }[] = [];
  let active = 0;
  let peak = 0;
  vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    bodies.push(body);
    expect(Array.isArray(body)).toBe(false);
    const { id, params } = body;
    const aggregate = !params[0].to;
    if (aggregate && mode === 'reject')
      return Response.json({ jsonrpc: '2.0', id, error: { code: -32602, message: 'missing to' } });
    peak = Math.max(peak, ++active);
    await new Promise(resolve => setTimeout(resolve, 5));
    active--;
    const result = aggregate ? encodeAbiParameters(
      [{ type: 'tuple[]', components: [{ type: 'bool' }, { type: 'bytes' }] }],
      [Array.from({ length: count }, () => [mode !== 'revert', word] as const)],
    ) : word;
    return Response.json({ jsonrpc: '2.0', id, result });
  });
  const client = chainReadClient(chain, http(url, { retryCount: 0 })).extend(publicActions);
  return { client, bodies, peak: () => peak };
}

afterEach(() => vi.unstubAllGlobals());

it('keeps the fallback available without polling either RPC while idle', async () => {
  vi.stubEnv('NEXT_PUBLIC_RPC_URL', 'https://primary.example.test');
  vi.stubEnv('NEXT_PUBLIC_RPC_URL_FALLBACK', 'https://secondary.example.test');
  const fetch = vi.fn(async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    return Response.json({ id: body.id, jsonrpc: '2.0', result: '0x2a' });
  });
  vi.stubGlobal('fetch', fetch);
  vi.useFakeTimers();
  try {
    const client = createWagmiConfig().getClient();
    await client.request({ method: 'eth_blockNumber' });
    await vi.advanceTimersByTimeAsync(60_001);
    expect(fetch).toHaveBeenCalledTimes(1);
  } finally {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  }
});

it('sends twelve same-block reads as one deployless eth_call', async () => {
  const { client, bodies } = record(12);
  const values = await Promise.all(Array.from({ length: 12 }, () => client.readContract(read)));
  expect(values).toEqual(Array(12).fill(7n));
  expect(bodies).toHaveLength(1);
  expect(bodies[0].method).toBe('eth_call');
  expect(bodies[0].params[0].to).toBeUndefined();
  expect(bodies[0].params[1]).toBe('0x2a');
});

it('replays a refused envelope concurrently at the original block', async () => {
  const { client, bodies, peak } = record(2, 'reject');
  expect(await Promise.all([client.readContract(read), client.readContract(read)])).toEqual([7n, 7n]);
  expect(bodies.map(b => b.params[0].to)).toEqual([undefined, zeroAddress, zeroAddress]);
  expect(bodies.map(b => b.params[1])).toEqual(['0x2a', '0x2a', '0x2a']);
  expect(peak()).toBe(2);
});

it('does not replay an individual contract revert', async () => {
  const { client, bodies } = record(1, 'revert');
  await expect(client.readContract(read)).rejects.toThrow();
  expect(bodies).toHaveLength(1);
});

it('separates different blocks, sender-dependent calls and overrides', async () => {
  const { client, bodies } = record(1);
  await Promise.all([
    client.readContract(read),
    client.readContract({ ...read, blockNumber: 43n }),
    client.readContract({ ...read, account: zeroAddress }),
    client.readContract({ ...read, stateOverride: [{ address: zeroAddress, balance: 1n }] }),
  ]);
  expect(bodies.filter(b => !b.params[0].to).map(b => b.params[1]).sort()).toEqual(['0x2a', '0x2b']);
  expect(bodies.filter(b => b.params[0].to)).toHaveLength(2);
});

it('fails over only after the primary times out', async () => {
  vi.stubEnv('NEXT_PUBLIC_RPC_URL', 'https://primary.example.test');
  vi.stubEnv('NEXT_PUBLIC_RPC_URL_FALLBACK', 'https://secondary.example.test');
  vi.useFakeTimers();
  const fetch = vi.fn(async (url: string, init: RequestInit) => {
    if (url.includes('primary')) return new Promise<Response>((_, reject) => {
      init.signal!.addEventListener('abort', () => reject(init.signal!.reason));
    });
    const body = JSON.parse(String(init.body));
    return Response.json({ id: body.id, jsonrpc: '2.0', result: '0x2a' });
  });
  vi.stubGlobal('fetch', fetch);
  try {
    const client = createWagmiConfig().getClient().scope({ signal: new AbortController().signal });
    const result = client.request({ method: 'eth_blockNumber' });
    await vi.advanceTimersByTimeAsync(3199);
    expect(fetch).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(await result).toBe('0x2a');
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch.mock.calls[0][1].signal?.aborted).toBe(true);
    expect(fetch.mock.calls[1][0]).toContain('secondary');
  } finally {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
});

it('does not restart a single-node read while its caller still has time', async () => {
  vi.stubEnv('NEXT_PUBLIC_RPC_URL', 'https://primary.example.test');
  vi.stubEnv('NEXT_PUBLIC_RPC_URL_FALLBACK', undefined);
  vi.stubEnv('NEXT_PUBLIC_PAXEER_RPC_URL', undefined);
  vi.useFakeTimers();
  const fetch = vi.fn(async (_url: string, init: RequestInit) => {
    await new Promise(resolve => setTimeout(resolve, 3500));
    init.signal!.throwIfAborted();
    const body = JSON.parse(String(init.body));
    return Response.json({ id: body.id, jsonrpc: '2.0', result: '0x2a' });
  });
  vi.stubGlobal('fetch', fetch);
  try {
    const client = createWagmiConfig().getClient().scope({ signal: new AbortController().signal });
    const result = client.request({ method: 'eth_blockNumber' });
    await vi.advanceTimersByTimeAsync(3500);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(await result).toBe('0x2a');
  } finally {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
});

it('does not duplicate a slow scoped read or deliver a stale result after cancellation', async () => {
  vi.stubEnv('NEXT_PUBLIC_RPC_URL', 'https://primary.example.test');
  vi.stubEnv('NEXT_PUBLIC_RPC_URL_FALLBACK', 'https://secondary.example.test');
  vi.useFakeTimers();
  const fetch = vi.fn(async () => {
    await new Promise(resolve => setTimeout(resolve, 900));
    return Response.json({ id: 1, jsonrpc: '2.0', result: '0x2a' });
  });
  vi.stubGlobal('fetch', fetch);
  try {
    const controller = new AbortController();
    const client = createWagmiConfig().getClient().scope({ signal: controller.signal });
    const result = client.request({ method: 'eth_blockNumber' });
    const rejected = expect(result).rejects.toThrow();
    await vi.advanceTimersByTimeAsync(800);
    controller.abort();
    await vi.advanceTimersByTimeAsync(100);
    await rejected;
    expect(fetch).toHaveBeenCalledTimes(1);
  } finally {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  }
});
