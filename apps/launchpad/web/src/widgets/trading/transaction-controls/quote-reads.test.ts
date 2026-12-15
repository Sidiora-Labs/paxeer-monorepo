import { expect, it, vi } from 'vitest';
import {
  decodeAbiParameters, defineChain, encodeAbiParameters, http, pad, parseAbiParameters, publicActions,
  zeroAddress, zeroHash, type Hex,
} from 'viem';
import { chainReadClient } from '@/core/chain-reads';
import { ChainTradeProvider, productionTradeDeployment as deployment } from './providers';
import { TradeJourney } from './runtime';
import { inspectionResult } from './trade-inspection';
import { inspectionCode } from './trade-inspection-code';
import type { TradeContext } from './domain';

const url = 'https://test.invalid';
const chain = defineChain({
  id: 125, name: 'Paxeer', nativeCurrency: { name: 'PAX', symbol: 'PAX', decimals: 18 },
  rpcUrls: { default: { http: [url] } },
});
const pool = '0x1111111111111111111111111111111111111111';
const sender = '0x2222222222222222222222222222222222222222';
const token = '0x3333333333333333333333333333333333333333';
const context: TradeContext = {
  chainId: 125, pool, sender, recipient: sender, token: deployment.usdl,
  manifestRevision: deployment.revision, router: deployment.router, inputRaw: 10n,
  isBuy: true, opticalRevision: 'none', opticalData: '0x',
};
const proxy = deployment.pins.find(pin => pin.implementation)!;
const hashes = [...deployment.pins.map(pin => pin.runtimeHash), proxy.implementationHash!];
const good = {
  chainId: 125n, height: 42n, registered: true, owner: pool, token, tokenSize: 1n,
  decimals: 18, usdlDecimals: 6, optical: zeroAddress, opticalHash: zeroHash,
  limits: ['0x', '0x', '0x', '0x', '0x', '0x'], allowance: 10n, balance: 10n,
  output: 20n, hashes, actionGas: 120000n, nextGas: 0n,
} as const;
type Call = { to?: string; from?: string; data: Hex };
function record() {
  const calls: { call: Call; block: string; signal?: AbortSignal | null }[] = [];
  const methods: string[] = [];
  const slots: string[] = [];
  let active = 0;
  let peak = 0;
  const fixture = {
    response: encodeAbiParameters(inspectionResult, [good]),
    slot: pad(proxy.implementation!),
    reviewHeight: 42n,
    reviewDelay: 0,
    storageDelay: 0,
    revert: false,
    refusal: undefined as { code: number; message: string } | undefined,
    pause: async () => {},
  };
  const client = chainReadClient(chain, http(url, {
    retryCount: 0,
    fetchFn: async (_, init) => {
      const body = JSON.parse(String(init?.body));
      expect(Array.isArray(body)).toBe(false);
      methods.push(body.method);
      let result: Hex;
      if (body.method === 'eth_blockNumber') result = '0x2a';
      else if (body.method === 'eth_getStorageAt') {
        slots.push(body.params[2]);
        if (fixture.storageDelay) await new Promise(resolve => setTimeout(resolve, fixture.storageDelay));
        result = fixture.slot;
      } else {
        expect(body.method).toBe('eth_call');
        const [call, block, override] = body.params;
        if (override?.[proxy.address]) {
          await new Promise(resolve => setTimeout(resolve, fixture.reviewDelay));
          const result = call.to === proxy.address
            ? encodeAbiParameters(parseAbiParameters('uint256,bytes32'), [fixture.reviewHeight, fixture.slot])
            : encodeAbiParameters(parseAbiParameters('uint256,uint256,uint256,bytes32[]'),
                [fixture.reviewHeight, 1n, 2n, [fixture.slot]]);
          return Response.json({ jsonrpc: '2.0', id: body.id, result });
        }
        if (override) {
          expect(call.to).toBe(sender);
          expect(call.from).toBe(sender);
          call.data = override[sender].code;
          if (fixture.refusal) return Response.json({ jsonrpc: '2.0', id: body.id, error: fixture.refusal });
          if (fixture.revert) return Response.json({ jsonrpc: '2.0', id: body.id, error: { code: 3, message: 'execution reverted' } });
        }
        calls.push({ call, block, signal: init?.signal });
        peak = Math.max(++active, peak);
        if (override || !call.to) {
          expect(call.data.startsWith(inspectionCode)).toBe(true);
          result = fixture.response;
        } else {
          expect(call.from.toLowerCase()).toBe(sender);
          await fixture.pause();
          result = encodeAbiParameters(parseAbiParameters('uint256,uint256,uint256'), [20n, 1n, 1n]);
        }
        await new Promise(resolve => setTimeout(resolve, 5));
        active--;
      }
      return Response.json({ jsonrpc: '2.0', id: body.id, result });
    },
  })).extend(publicActions);
  return { provider: new ChainTradeProvider(client), calls, methods, slots, fixture, peak: () => peak };
}

it('starts inspection and sender quote together, then only quotes the changed amount', async () => {
  const { provider, calls, methods, peak } = record();
  expect((await provider.readQuote(context)).outputRaw).toBe(20n);
  expect(calls).toHaveLength(2);
  expect(peak()).toBe(2);
  const changed = { ...context, inputRaw: 11n };
  methods.length = 0;
  await new ChainTradeProvider(provider.publicClient).readQuote(changed);
  expect(methods.sort()).toEqual(['eth_blockNumber', 'eth_call']);
  expect(calls[2].call.to?.toLowerCase()).toBe(deployment.quoter.toLowerCase());
  expect(calls[2].call.data).not.toBe(calls[1].call.data);
});

it('simulates exact sender calldata in one latest eth_call and verifies slots at the returned height', async () => {
  const { provider, methods, calls, slots, fixture } = record();
  await provider.readQuote(context);
  slots.length = 0;
  provider.prepareSlots(42n, new AbortController().signal);
  await vi.waitFor(() => expect(slots).toEqual(['0x2a']));
  methods.length = calls.length = 0;
  const info = await provider.checkOrder(context, 19n, 9999999999n);
  expect(info.actionGas).toBe(120000n);
  expect(info.blockNumber).toBe(42n);
  expect(methods).toEqual(['eth_call']);
  expect(calls[0].block).toBe('latest');
  const args = decodeAbiParameters(
    parseAbiParameters('address,address,address,address[],address,address,uint256,bool,address,bytes'),
    `0x${calls[0].call.data.slice(inspectionCode.length)}`,
  );
  expect(args[8].toLowerCase()).toBe(deployment.router.toLowerCase());
  expect(args[9]).toBe(provider.swapData(context, 19n, 9999999999n));
  expect(slots).toEqual(['0x2a']);
  provider.prepareSlots(42n, new AbortController().signal);
  fixture.response = encodeAbiParameters(inspectionResult, [{ ...good, height: 43n }]);
  fixture.slot = pad(proxy.implementation!);
  await provider.checkOrder(context, 19n, 9999999999n);
  expect(slots.at(-1)).toBe('0x2b');
});

it('rechecks a sender call one block ahead and verifies slots at the new height', async () => {
  const { provider, fixture, calls, slots } = record();
  provider.prepareSlots(42n, new AbortController().signal, Date.now());
  fixture.response = encodeAbiParameters(inspectionResult, [{ ...good, height: 43n }]);
  await provider.checkOrder(context, 19n, 9999999999n);
  expect(calls.map(c => c.block)).toEqual(['0x2a', '0x2b']);
  expect(calls[1].call).toEqual(calls[0].call);
  expect(slots).toEqual(['0x2a', '0x2b']);
});

it('rejects an expired deadline and a reverting exact order before prompting', async () => {
  const { provider, fixture, methods } = record();
  await expect(provider.checkOrder(context, 19n, 1n)).rejects.toThrow(/deadline/);
  expect(methods).toEqual([]);
  fixture.revert = true;
  await expect(provider.checkOrder(context, 19n, 9999999999n)).rejects.toThrow(/revert/i);
  expect(methods).toEqual(['eth_call']);
});

it.each([
  { code: -32602, message: 'unsupported state override parameter' },
  { code: -32601, message: 'Method not found' },
  { code: -32004, message: 'Method not supported' },
])('falls back for $message and remembers the transport across scopes', async refusal => {
  const { provider, fixture, calls, methods } = record();
  fixture.refusal = refusal;
  for (const first of [true, false]) {
    const signal = new AbortController().signal;
    const next = new ChainTradeProvider(provider.publicClient);
    next.prepareSlots(42n, signal, Date.now());
    await next.checkOrder(context, 19n, 9999999999n, signal);
    expect(methods.filter(method => method === 'eth_call')).toHaveLength(first ? 3 : 2);
    expect(calls.map(({ block }) => block)).toEqual(['0x2a', '0x2a']);
    expect(calls[0].call.from).toBe(sender);
    expect(calls[1].call).toEqual({
      from: sender, to: deployment.router, data: provider.swapData(context, 19n, 9999999999n),
    });
    methods.length = calls.length = 0;
  }
});

it('refreshes the proof on a new head and pins execution only while fresh', async () => {
  const { provider, fixture, calls, slots, methods } = record();
  const signal = new AbortController().signal;
  provider.prepareSlots(41n, signal, Date.now());
  provider.prepareSlots(42n, signal, Date.now());
  provider.prepareSlots(42n, signal, Date.now());
  await vi.waitFor(() => expect(slots).toEqual(['0x29', '0x2a']));
  methods.length = 0;
  await provider.checkOrder(context, 19n, 9999999999n);
  expect(methods).toEqual(['eth_call']);
  expect(calls[0].block).toBe('0x2a');
  provider.prepareSlots(42n, signal, Date.now() - 1000);
  fixture.response = encodeAbiParameters(inspectionResult, [{ ...good, height: 43n }]);
  await provider.checkOrder(context, 19n, 9999999999n);
  expect(calls[1].block).toBe('latest');
  expect(slots.at(-1)).toBe('0x2b');
});

it('uses an instant preset once, only for the matching amount and account', async () => {
  const { provider, methods } = record();
  const controller = new AbortController();
  provider.warmPresets([context], controller.signal);
  await vi.waitFor(() => expect(methods).toContain('eth_getStorageAt'));
  methods.length = 0;
  await provider.readQuote(context);
  expect(methods).toEqual([]);
  await provider.readQuote({ ...context, inputRaw: 15n });
  expect(methods).toContain('eth_call');
  methods.length = 0;
  await provider.readQuote(context);
  expect(methods).toContain('eth_call');
  controller.abort();
});

it.each([
  [{ chainId: 1n }, 'wrong_chain'],
  [{ owner: zeroAddress }, 'unregistered_pool_token'],
  [{ registered: false }, 'unregistered_pool_token'],
  [{ hashes: [zeroHash, ...hashes.slice(1)] }, 'deployment_code_mismatch'],
  [{ hashes: [...hashes.slice(0, -1), zeroHash] }, 'deployment_implementation_code_mismatch'],
  [{ usdlDecimals: 18 }, 'invalid_asset_identity'],
  [{ balance: 9n }, 'insufficient_balance'],
  [{ allowance: 9n }, 'verified_allowance_required'],
  [{ output: 18n }, 'minimum_output_changed'],
] as const)('rejects changed inspection %o before signing', async (override, message) => {
  const { provider, fixture } = record();
  await provider.readQuote(context);
  fixture.response = encodeAbiParameters(inspectionResult, [{ ...good, ...override }]);
  await expect(provider.checkOrder(context, 19n, 9999999999n)).rejects.toThrow(message);
});

it('evicts a failed inspection and checks the proxy slot again at execution', async () => {
  const { provider, fixture } = record();
  fixture.slot = zeroHash;
  await expect(provider.readQuote(context)).rejects.toThrow('deployment_implementation_mismatch');
  fixture.slot = pad(proxy.implementation!);
  await provider.readQuote(context);
  fixture.slot = zeroHash;
  await expect(provider.checkOrder(context, 19n, 9999999999n)).rejects.toThrow('deployment_implementation_mismatch');
});

it('aborts the previous HTTP quote and ignores its late answer', async () => {
  const { provider, fixture, calls } = record();
  await provider.inspectPool(pool);
  const journey = new TradeJourney(provider, sender, {
    getItem: () => null, setItem: vi.fn(), removeItem: vi.fn(),
  });
  let release!: () => void;
  fixture.pause = () => new Promise<void>(resolve => { release = resolve; });
  try {
    journey.setContext(context);
    await vi.waitFor(() => expect(calls).toHaveLength(2));
    fixture.pause = async () => {};
    journey.setContext({ ...context, inputRaw: 11n });
    expect(calls[1].signal?.aborted).toBe(true);
    await vi.waitFor(() => expect(journey.state.quote?.context.inputRaw).toBe(11n));
    release();
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(journey.state.quote?.context.inputRaw).toBe(11n);
  } finally {
    release?.();
    journey.close();
  }
});

it('skips allowance in caller-paid inspection and still checks the balance and output', async () => {
  const { provider, fixture, calls } = record();
  const direct = new ChainTradeProvider(provider.publicClient, undefined, { ...deployment, callerPayment: true });
  fixture.response = encodeAbiParameters(inspectionResult, [{ ...good, allowance: 0n }]);
  await direct.checkOrder(context, 19n, 9999999999n);
  const init = calls[0].call.data.slice(inspectionCode.length);
  expect(init.slice(5 * 64, 6 * 64)).toBe('0'.repeat(64));
  await expect(provider.checkOrder(context, 19n, 9999999999n)).rejects.toThrow('verified_allowance_required');
  await expect(direct.checkOrder(context, 21n, 9999999999n)).rejects.toThrow('minimum_output_changed');
  fixture.response = encodeAbiParameters(inspectionResult, [{ ...good, balance: 9n }]);
  await expect(direct.checkOrder(context, 19n, 9999999999n)).rejects.toThrow('insufficient_balance');
});

it('keeps a completed proof available when the next head arrives during review', async () => {
  const { provider, calls, methods } = record();
  const signal = new AbortController().signal;
  provider.prepareSlots(42n, signal, Date.now() - 620);
  await vi.waitFor(() => expect(methods).toContain('eth_getStorageAt'));
  provider.prepareSlots(43n, signal, Date.now());
  const sent = provider.checkOrder(context, 19n, 9999999999n, signal, undefined, false, 42n);
  await sent;
  expect(calls.map(call => call.block)).toEqual(['0x2a']);
  expect(methods.filter(method => method === 'eth_getStorageAt')).toHaveLength(2);
});

it('consumes a warmed instant quote synchronously only for its sender and amount', async () => {
  const { provider } = record();
  provider.warmPresets([context], new AbortController().signal);
  await vi.waitFor(() => {
    expect(provider.takePreset({ ...context, inputRaw: 8n })).toBeUndefined();
    expect(provider.takePreset(context)?.context).toEqual(context);
  });
  expect(provider.takePreset(context)).toBeUndefined();
});

it('keeps a detached inspection until its original deadline even if the transport never settles', async () => {
  vi.useFakeTimers();
  const { provider } = record();
  const scope = provider.publicClient.scope.bind(provider.publicClient);
  const signals: AbortSignal[] = [];
  const original = vi.spyOn(provider.publicClient, 'scope').mockImplementation(options => {
    const client = scope(options);
    signals.push(options!.signal!);
    if (signals.length === 1) vi.spyOn(client, 'request').mockImplementation(() => new Promise(() => {}));
    return client;
  });
  try {
    const controller = new AbortController();
    const first = expect(provider.inspectPool(pool, controller.signal)).rejects.toThrow();
    controller.abort();
    await first;
    expect(signals[0].aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1000);
    const hung = expect(provider.inspectPool(pool)).rejects.toThrow('timed out');
    await vi.advanceTimersByTimeAsync(7000);
    await hung;
    expect(signals[0].aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(6000);
    expect(signals).toHaveLength(1);
    expect(signals[0].aborted).toBe(true);
    const good = provider.inspectPool(pool);
    await vi.advanceTimersByTimeAsync(50);
    expect((await good).token).toBe(token);
    await provider.inspectPool(pool);
    expect(original).toHaveBeenCalledTimes(2);
  } finally {
    original.mockRestore();
    vi.useRealTimers();
  }
});

it('evicts a rejected pool read and renews with only a sender call on a fresh sampled head', async () => {
  vi.useFakeTimers();
  const { provider, methods, fixture } = record();
  try {
    fixture.slot = zeroHash;
    const failed = expect(provider.inspectPool(pool)).rejects.toThrow('deployment_implementation_mismatch');
    await vi.advanceTimersByTimeAsync(50);
    await failed;
    fixture.slot = pad(proxy.implementation!);
    const read = provider.inspectPool(pool);
    await vi.advanceTimersByTimeAsync(50);
    await read;
    provider.prepareSlots(42n, new AbortController().signal, Date.now());
    await vi.advanceTimersByTimeAsync(50);
    methods.length = 0;
    const quote = provider.readQuote(context);
    await vi.advanceTimersByTimeAsync(50);
    expect((await quote).blockHeight).toBe(42n);
    expect(methods).toEqual(['eth_call']);
  } finally {
    vi.useRealTimers();
  }
});

it('a press after 13 seconds must verify the simulated height before dispatch', async () => {
  vi.useFakeTimers();
  try {
    const { provider, fixture, calls, slots } = record();
    const signal = new AbortController().signal;
    provider.prepareSlots(42n, signal, Date.now());
    await vi.advanceTimersByTimeAsync(13000);
    fixture.response = encodeAbiParameters(inspectionResult, [{ ...good, height: 55n }]);
    fixture.slot = zeroHash;
    const send = vi.fn();
    const rejected = expect(provider.checkOrder(context, 19n, 9999999999n, signal).then(send))
      .rejects.toThrow('deployment_implementation_mismatch');
    await vi.advanceTimersByTimeAsync(50);
    await rejected;
    expect(calls[0].block).toBe('latest');
    expect(slots).toEqual(['0x2a', '0x37']);
    expect(send).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
  }
});

it('starts latest simulation immediately while a head read is outstanding and the old proof is stale', async () => {
  vi.useFakeTimers();
  try {
    const { provider, calls, slots } = record();
    const signal = new AbortController().signal;
    provider.prepareSlots(41n, signal, Date.now() - 881);
    const head = vi.fn(() => new Promise<bigint>(resolve => setTimeout(() => resolve(42n), 300)));
    provider.warmIntent(signal, head);
    provider.warmIntent(signal, head);
    const press = provider.checkOrder(context, 19n, 9999999999n, signal);
    await vi.advanceTimersByTimeAsync(20);
    await press;
    expect(head).toHaveBeenCalledTimes(1);
    expect(calls.map(call => call.block)).toEqual(['latest']);
    expect(slots).toEqual(['0x29', '0x2a']);
  } finally {
    vi.useRealTimers();
  }
});

it('uses a complete proof at 880 ms without starting another intent or waiting for a poll', async () => {
  vi.useFakeTimers();
  try {
    const { provider, calls, slots } = record();
    const signal = new AbortController().signal;
    provider.prepareSlots(42n, signal, Date.now());
    await vi.advanceTimersByTimeAsync(880);
    const head = vi.fn(() => new Promise<bigint>(() => {}));
    provider.warmIntent(signal, head);
    expect(head).not.toHaveBeenCalled();
    provider.warmIntent(signal, head, true);
    const order = provider.checkOrder(context, 19n, 9999999999n, signal, undefined, false, 42n);
    await vi.advanceTimersByTimeAsync(20);
    await order;
    expect(head).toHaveBeenCalledTimes(1);
    expect(calls.map(call => call.block)).toEqual(['0x2a']);
    expect(slots).toEqual(['0x2a']);
  } finally {
    vi.useRealTimers();
  }
});

it.each([42n, 43n])('reuses a proof arriving during latest simulation only at the same height (%s)', async height => {
  vi.useFakeTimers();
  try {
    const { provider, calls, slots } = record();
    const signal = new AbortController().signal;
    const order = provider.checkOrder(context, 19n, 9999999999n, signal);
    await vi.advanceTimersByTimeAsync(1);
    provider.prepareSlots(height, signal, Date.now());
    await vi.advanceTimersByTimeAsync(20);
    await order;
    expect(calls.map(call => call.block)).toEqual(['latest']);
    expect(slots).toEqual(height === 42n ? ['0x2a'] : ['0x2b', '0x2a']);
  } finally {
    vi.useRealTimers();
  }
});

it('overlaps a missing quote slot proof with the sender call and requires the simulated height', async () => {
  const { provider, methods, fixture, slots, calls } = record();
  const check = () => provider.checkOrder(context, 19n, 9999999999n, undefined, undefined, false, 42n);
  await check();
  expect(methods).toEqual(['eth_getStorageAt', 'eth_call']);
  expect(calls[0].block).toBe('latest');
  fixture.response = encodeAbiParameters(inspectionResult, [{ ...good, height: 43n }]);
  await check();
  expect(slots).toEqual(['0x2a', '0x2a', '0x2b']);
  fixture.slot = zeroHash;
  await expect(check()).rejects.toThrow('deployment_implementation_mismatch');
});

it.each([true, false])('checks an eight-second-old quote on a moving head (balance review running %s)', async running => {
  vi.useFakeTimers();
  try {
    const { provider, fixture, calls, slots, methods } = record();
    const signal = new AbortController().signal;
    provider.prepareSlots(41n, signal, Date.now());
    await vi.advanceTimersByTimeAsync(8000);
    methods.length = 0;
    fixture.reviewDelay = 10;
    const review = running && provider.reviewBalances(deployment.usdl, token, sender, signal);
    const check = provider.checkOrder(context, 19n, 9999999999n, signal, undefined, false, 41n);
    await vi.advanceTimersByTimeAsync(6);
    expect(methods).toEqual(['eth_call', 'eth_call']);
    await vi.advanceTimersByTimeAsync(10);
    await Promise.all([review, check]);
    expect(calls[0].block).toBe('latest');
    expect(slots).toEqual(['0x29']);
  } finally {
    vi.useRealTimers();
  }
});

it('requires a pinned slot read if the concurrent review proves a different block', async () => {
  const { provider, fixture, slots } = record();
  const signal = new AbortController().signal;
  provider.prepareSlots(41n, signal, Date.now() - 8000);
  fixture.reviewHeight = 43n;
  await provider.checkOrder(context, 19n, 9999999999n, signal, undefined, false, 41n);
  expect(slots).toEqual(['0x29', '0x2a']);
});

it('binds the parallel sender review to the exact quote and slippage', async () => {
  const { provider, methods, fixture, calls } = record();
  fixture.response = encodeAbiParameters([...inspectionResult, ...parseAbiParameters('uint256,uint256')],
    [good, 1n, 10n]);
  const quote = await provider.readQuote(context, undefined, undefined, 100);
  expect(methods).toEqual(['eth_call', 'eth_call']);
  expect(calls).toHaveLength(1);
  expect(quote).toMatchObject({ outputRaw: 20n, feeComponents: [1n], impactBps: 10 });
  expect(provider.takeReview(quote, 200)).toBeUndefined();
  expect(provider.takeReview({ ...quote, outputRaw: 21n }, 100)).toBeUndefined();
  expect(provider.takeReview(quote, 100)?.info.actionGas).toBe(120000n);
  expect(provider.takeReview(quote, 100)).toBeUndefined();
});

it('shares the answered inspection while its pinned storage read is slow and expires both together', async () => {
  vi.useFakeTimers();
  const { provider, methods, fixture, slots } = record();
  try {
    fixture.storageDelay = 2200;
    const controller = new AbortController();
    const first = expect(provider.inspectPool(pool, controller.signal)).rejects.toThrow();
    await vi.advanceTimersByTimeAsync(1800);
    controller.abort();
    await first;
    await vi.advanceTimersByTimeAsync(100);
    const replacement = new ChainTradeProvider({ ...provider.publicClient });
    const next = replacement.inspectPool(pool);
    await vi.advanceTimersByTimeAsync(500);
    expect((await next).token).toBe(token);
    expect(await provider.inspectPool(pool)).toBe(await next);
    expect(methods).toEqual(['eth_call', 'eth_getStorageAt']);
    expect(slots).toEqual(['0x2a']);
    await vi.advanceTimersByTimeAsync(60000);
    fixture.slot = zeroHash;
    const expired = expect(provider.inspectPool(pool)).rejects.toThrow('deployment_implementation_mismatch');
    await vi.advanceTimersByTimeAsync(2300);
    await expired;
    expect(methods).toEqual(['eth_call', 'eth_getStorageAt', 'eth_call', 'eth_getStorageAt']);
  } finally {
    vi.useRealTimers();
  }
});
