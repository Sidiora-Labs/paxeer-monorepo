import { expect, it, vi } from 'vitest';
import {
  defineChain, encodeAbiParameters, http, pad, parseAbiParameters, publicActions,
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
  output: 20n, hashes,
} as const;
type Call = { to?: string; from?: string; data: Hex };
function record() {
  const calls: { call: Call; block: string; signal?: AbortSignal | null }[] = [];
  const methods: string[] = [];
  let active = 0;
  let peak = 0;
  const fixture = {
    response: encodeAbiParameters(inspectionResult, [good]),
    slot: pad(proxy.implementation!),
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
        expect(body.params[2]).toBe('0x2a');
        result = fixture.slot;
      } else {
        expect(body.method).toBe('eth_call');
        const [call, block] = body.params;
        calls.push({ call, block, signal: init?.signal });
        peak = Math.max(++active, peak);
        if (!call.to) {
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
  return { provider: new ChainTradeProvider(client), calls, methods, fixture, peak: () => peak };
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

it('reuses a recent matching head once and still simulates the exact order', async () => {
  const { provider, methods, calls } = record();
  await provider.readQuote(context);
  methods.length = calls.length = 0;
  await provider.checkOrder(context, 19n, 9999999999n);
  expect(methods).not.toContain('eth_blockNumber');
  expect(calls.map(c => c.block)).toEqual(['0x2a', '0x2a']);
  expect(calls[1].call.to?.toLowerCase()).toBe(deployment.router.toLowerCase());
  await provider.checkOrder(context, 19n, 9999999999n);
  expect(methods.filter(m => m === 'eth_blockNumber')).toHaveLength(1);
});

it('does not reuse the quote head across an amount change', async () => {
  const { provider, methods } = record();
  await provider.readQuote(context);
  methods.length = 0;
  await provider.checkOrder({ ...context, inputRaw: 9n }, 19n, 9999999999n);
  expect(methods).toContain('eth_blockNumber');
});

it('sends one fresh aggregate and one direct simulation at the same block', async () => {
  const { provider, calls, peak } = record();
  await provider.inspectPool(pool);
  calls.length = 0;
  await provider.checkOrder(context, 19n, 9999999999n);
  expect(peak()).toBe(2);
  expect(calls.map(c => c.block)).toEqual(['0x2a', '0x2a']);
  expect(calls.map(c => c.call.to?.toLowerCase())).toEqual([undefined, deployment.router.toLowerCase()]);
  expect(calls.every(c => c.call.from === sender)).toBe(true);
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
  const init = calls.find(({ call }) => !call.to)!.call.data.slice(inspectionCode.length);
  expect(init.slice(5 * 64, 6 * 64)).toBe('0'.repeat(64));
  await expect(provider.checkOrder(context, 19n, 9999999999n)).rejects.toThrow('verified_allowance_required');
  await expect(direct.checkOrder(context, 21n, 9999999999n)).rejects.toThrow('minimum_output_changed');
  fixture.response = encodeAbiParameters(inspectionResult, [{ ...good, balance: 9n }]);
  await expect(direct.checkOrder(context, 19n, 9999999999n)).rejects.toThrow('insufficient_balance');
});
