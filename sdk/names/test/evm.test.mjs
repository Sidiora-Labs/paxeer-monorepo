import { afterEach, expect, test, vi } from 'vitest';
import * as sdk from '../src/index.js';
import { liveWords, proofTree } from './storage.mjs';

const rpcUrl = 'http://127.0.0.1:8545';
const headerUrl = 'http://127.0.0.1:8546';
const chainId = 'pay-local';
const name = 'kytproof.pax';
const digest = '0x' + '24'.repeat(32);
const tree = proofTree(liveWords(sdk, name, digest));
const quantity = (n) => '0x' + n.toString(16);
const root = '0x' + tree.appHash.toString('hex');

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function fixture({ tips = [113], match = 113, change = () => {} } = {}) {
  const requested = [];
  let proofs = 0;
  vi.stubGlobal('fetch', async (url, init) => {
    const { method, params, id } = JSON.parse(init.body);
    expect(init.redirect).toBe('error');
    expect(init.signal).toBeInstanceOf(AbortSignal);
    let result;
    if (method === 'eth_getProof') {
      expect(String(url)).toBe(rpcUrl);
      proofs++;
      result = tree.proof(params[1]);
    } else {
      expect(String(url)).toBe(headerUrl);
      if (method === 'eth_chainId') result = '0x7d';
      else if (method === 'eth_blockNumber') {
        result = quantity(tips.length > 1 ? tips.shift() : tips[0]);
      } else {
        expect(method).toBe('eth_getBlockByNumber');
        const h = Number(params[0]);
        expect(params).toEqual([quantity(h), false]);
        requested.push(h);
        result = {
          number: params[0],
          stateRoot: h === match ? root : '0x' + 'ab'.repeat(32),
          timestamp: quantity(h === match - 1 ? 130 : 131),
        };
      }
    }
    const reply = { jsonrpc: '2.0', id, result };
    change(method, reply);
    return Response.json(reply);
  });
  const headers = sdk.evmHeaders(headerUrl, { chainId });
  return { options: { rpcUrl, chainId, headers }, requested, proofs: () => proofs };
}

test('12 blocks behind waits for the extra commit at h + 1, using time at h', async () => {
  vi.useFakeTimers();
  const f = fixture({ tips: [100, 100, 112, 113] });
  const pending = sdk.resolveContent(name, f.options);
  await vi.advanceTimersByTimeAsync(1000);
  expect(await pending).toMatchObject({ digest, verified: true, height: 112n, provenTime: 130n });
  expect(f.proofs()).toBe(1);
  expect(Math.min(...f.requested)).toBeGreaterThanOrEqual(88);
});

test('an ahead source can commit an earlier proof', async () => {
  const f = fixture({ tips: [125] });
  expect(await sdk.resolveContent(name, f.options)).toMatchObject({ height: 112n, digest });
  expect(f.proofs()).toBe(1);
});

test('a stalled source runs out of read time without accepting an older proof', async () => {
  vi.useFakeTimers();
  const f = fixture({ tips: [126] });
  const result = sdk.resolveContent(name, f.options).catch((e) => e);
  await vi.advanceTimersByTimeAsync(60_000);
  expect(await result).toBeInstanceOf(Error);
  expect(Math.min(...f.requested)).toBe(114);
  expect(f.proofs()).toBe(1);
  expect(vi.getTimerCount()).toBe(0);
});

test('caller cancellation ends a wait for newer headers', async () => {
  vi.useFakeTimers();
  const f = fixture({ tips: [100] });
  const controller = new AbortController();
  const pending = sdk.resolveContent(name, { ...f.options, signal: controller.signal });
  await vi.advanceTimersByTimeAsync(1000);
  controller.abort();
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  expect(f.proofs()).toBe(1);
});

test.each([
  ['number', '0x70'], ['number', 113], ['number', '0x071'],
  ['timestamp', '0x0'], ['timestamp', '-1'], ['timestamp', '0xffffffffffff'],
  ['timestamp', '0x123456789'], ['timestamp', null],
  ['stateRoot', null], ['stateRoot', '0x' + '00'.repeat(32)],
  ['stateRoot', '0x' + 'aa'.repeat(31)], ['stateRoot', '0x' + 'ab'.repeat(33)],
  ['stateRoot', '0x' + 'gg'.repeat(32)],
])('refuses invalid %s = %s', async (field, value) => {
  const f = fixture({ change(method, reply) {
    if (method === 'eth_getBlockByNumber') reply.result[field] = value;
  } });
  await expect(f.options.headers.latestCommit()).rejects.toThrow();
  await expect(f.options.headers.timeAt(113n)).rejects.toThrow();
});

test.each([
  ['eth_chainId', 'result', '0x1'], ['eth_chainId', 'result', '0x07d'],
  ['eth_blockNumber', 'result', '0x0'], ['eth_blockNumber', 'result', '113'],
  ['eth_blockNumber', 'result', '0x10000000000000000'],
  ['eth_getBlockByNumber', 'result', null], ['eth_getBlockByNumber', 'id', null],
  ['eth_getBlockByNumber', 'error', {}], ['eth_getBlockByNumber', 'jsonrpc', '1.0'],
])('checks %s %s = %s before asking for a proof', async (target, field, value) => {
  const f = fixture({ change(method, reply) {
    if (method === target) reply[field] = value;
  } });
  await expect(sdk.resolveContent(name, f.options)).rejects.toThrow();
  expect(f.proofs()).toBe(0);
});

test('checks the configured EVM ID on every read and binds the local consensus ID', async () => {
  let id = '0x2a';
  const f = fixture({ change(method, reply) {
    if (method === 'eth_chainId') reply.result = id;
  } });
  const headers = sdk.evmHeaders(headerUrl, { chainId, evmChainId: 42 });
  expect(await headers.appHashAt(113n)).toEqual(new Uint8Array(tree.appHash));
  id = '0x7d';
  await expect(headers.timeAt(112n)).rejects.toBeInstanceOf(sdk.ChainIdError);
  await expect(sdk.resolveContent(name, { ...f.options, chainId: 'other' }))
    .rejects.toBeInstanceOf(sdk.ChainIdError);
  expect(f.proofs()).toBe(0);
});

test('same origin including loopback needs an explicit own-node exception', async () => {
  const f = fixture();
  const url = 'http://127.0.0.1:8546/proofs?x=1';
  const options = { ...f.options, rpcUrl: url };
  for (const headers of [
    options.headers,
    sdk.tendermintHeaders(headerUrl, { chainId }),
    sdk.verifiedTendermintHeaders(headerUrl, { chainId, validators: [] }),
  ]) {
    await expect(sdk.resolveContent(name, { ...options, headers })).rejects.toThrow(/same origin/i);
  }
  const send = globalThis.fetch;
  vi.stubGlobal('fetch', (address, init) => send(address === url ? rpcUrl : address, init));
  expect(await sdk.resolveContent(name, { ...options, allowSameOrigin: true }))
    .toMatchObject({ digest });
});

test('rejects oversized streamed bodies even without a content length', async () => {
  const headers = sdk.evmHeaders(headerUrl, { chainId });
  vi.stubGlobal('fetch', async () => new Response(' '.repeat(5 * 1024 * 1024)));
  await expect(headers.latestCommit()).rejects.toThrow(/large|size/i);
});

test('rate limits cannot move the fixed slot anchor below the initial window', async () => {
  vi.useFakeTimers();
  const f = fixture({ tips: [126, 113], change(method, reply) {
    if (method === 'eth_getProof') reply.error = { message: 'historical proof busy' };
  } });
  const failure = sdk.resolveContent(name, f.options).catch((e) => e);
  await vi.advanceTimersByTimeAsync(3000);
  expect((await failure).message).toContain('below the original header window');
  expect(f.proofs()).toBe(3);
});

test('a direct source read times out even without a resolution signal', async () => {
  vi.useFakeTimers();
  vi.stubGlobal('fetch', (_, { signal }) => new Promise((_, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  }));
  const failure = sdk.evmHeaders(headerUrl, { chainId }).latestCommit().catch((e) => e);
  await vi.advanceTimersByTimeAsync(15_000);
  expect((await failure).message).toContain('timed out');
  expect(vi.getTimerCount()).toBe(0);
});

test('missing or invalid explicit heights never request the latest block', async () => {
  const send = vi.fn();
  vi.stubGlobal('fetch', send);
  const headers = sdk.evmHeaders(headerUrl, { chainId });
  for (const height of [null, undefined, 0n, -1n, 1, 1n << 63n]) {
    await expect(headers.appHashAt(height)).rejects.toThrow(/height/);
    await expect(headers.timeAt(height)).rejects.toThrow(/height/);
  }
  expect(send).not.toHaveBeenCalled();
});

test.each([0, 1, 2, -3, -12])(
  '150 ms RPC with 350 ms blocks resolves state at initial tip offset %i within 2500 ms',
  async (offset) => {
    vi.useFakeTimers();
    const start = Date.now();
    const first = 100;
    const tips = [first];
    const f = fixture({ tips, match: first + offset + 1 });
    const send = globalThis.fetch;
    let open = 0;
    let peak = 0;
    vi.stubGlobal('fetch', async (url, init) => {
      const { method } = JSON.parse(init.body);
      if (method === 'eth_getBlockByNumber') peak = Math.max(peak, ++open);
      if (method === 'eth_blockNumber') tips[0] = first + Math.floor((Date.now() - start) / 350);
      await new Promise((resolve) => setTimeout(resolve, 150));
      if (method === 'eth_getBlockByNumber') open--;
      return send(url, init);
    });
    const result = sdk.resolveContent(name, f.options);
    await vi.runAllTimersAsync();
    expect(await result).toMatchObject({ digest, height: BigInt(first + offset) });
    expect(Date.now() - start).toBeLessThanOrEqual(2500);
    expect(peak).toBeLessThanOrEqual(4);
    if (offset === -12) expect(peak).toBe(4);
    if (offset >= 0) expect(Math.min(...f.requested)).toBeGreaterThanOrEqual(first);
  }
);

test('a moving tip is polled before older blocks even after a jump', async () => {
  vi.useFakeTimers();
  const f = fixture({ tips: [100, 104, 110], match: 105 });
  const result = sdk.resolveContent(name, f.options);
  await vi.advanceTimersByTimeAsync(1000);
  expect(await result).toMatchObject({ digest, height: 104n });
  expect(Math.min(...f.requested)).toBe(100);
  expect(f.requested.slice(-5)).toEqual([105, 106, 107, 108, 104]);
});
