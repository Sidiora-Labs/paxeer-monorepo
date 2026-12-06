import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { ethers } from 'ethers';
import { decodeFunctionData, encodeFunctionData, isHex, type Abi } from 'viem';
import { expect, test } from 'vitest';
import { NATIVE_PAX, SIDIORA_ADAPTER_ID, VAULT_ADAPTER_ID } from './constants.js';
import { executeSwap, prepareV4Multihop } from './executor.js';
import { CONTRACTS, TOKENS } from './sdk/index.js';
import type { SwapParams, SwapQuote } from './types.js';
import {
  quoteRoutes,
  buildSwap,
  configureSwapPorts,
  fetchLaunchpadTokens,
  getCachedLaunchpadTokens,
  setSwapNetwork,
  SwapRecovery,
  type SwapStorage,
} from './index.js';
import { swapReviews } from './build.js';
import { getSwapQuotes } from './quoter.js';
import { RPC_URL } from './sdk/addresses.js';
import { getDefaultProvider } from './sdk/contracts.js';
import { PECOR_ABI, PECOR_QUOTER_ABI, SIDIORA_POOL_REGISTRY_ABI } from './sdk/index.js';
import { swapStorage, writeSwapRecord } from './storage.js';

const producerAbi: Abi = JSON.parse(
  readFileSync(
    resolve(__dirname, '../../../../apps/launchpad/web/src/core/network/abis/MetaAGRouter.json'),
    'utf8'
  )
);
const owner = '0x0000000000000000000000000000000000000125';
const signer = new ethers.VoidSigner(owner);
const launchpad = {
  address: '0x0000000000000000000000000000000000000321',
  name: 'Launchpad',
  symbol: 'LAUNCH',
  decimals: 6,
  isLaunchpad: true,
};

function confirmation(selling: boolean): { quote: SwapQuote; params: SwapParams } {
  const quote: SwapQuote = {
    protocol: 'pecor-v4-multihop',
    protocolLabel: selling ? 'Sidiora → PECOR' : 'PECOR → Sidiora',
    tokenIn: selling ? { ...launchpad } : { ...TOKENS.USDC },
    tokenOut: selling ? { ...TOKENS.USDC } : { ...launchpad },
    poolAddress: '0x0000000000000000000000000000000000000456',
    amountIn: '12345678901234567890',
    amountOut: '9876543210987654321',
    intermediateAmount: '200000000',
    amountOutDisplay: '9876543210987.654321',
    fee: '0',
    feeBps: 0,
    priceImpact: 0,
    sufficient: true,
  };
  return {
    quote,
    params: {
      tokenIn: quote.tokenIn,
      tokenOut: quote.tokenOut,
      amountIn: quote.amountIn,
      slippageBps: 213,
      recipient: owner,
      deadline: Math.floor(Date.now() / 1000) + 617,
    },
  };
}

async function finding_4_atomic_bridge_calldata_preserves_the_confirmed_final_minimum() {
  expect(VAULT_ADAPTER_ID).toBe(ethers.id('PECORVault.v1'));
  expect(SIDIORA_ADAPTER_ID).toBe(ethers.id('SidioraAMM.v1'));
  for (const selling of [true, false]) {
    const { quote, params } = confirmation(selling);
    const prepared = prepareV4Multihop(signer, quote, params);
    const transaction = await prepared.method.populateTransaction(...prepared.args);
    expect(transaction.to).toBe(CONTRACTS.PECORRouter);
    if (!isHex(transaction.data)) throw new Error('Executor calldata is not hex');
    const consumed = decodeFunctionData({ abi: producerAbi, data: transaction.data });
    expect(consumed.functionName).toBe('swapMultiHop');
    const hops = [
      {
        tokenIn: quote.tokenIn.address,
        tokenOut: TOKENS.USDL.address,
        adapterId: selling ? SIDIORA_ADAPTER_ID : VAULT_ADAPTER_ID,
        minAmountOut: 0n,
      },
      {
        tokenIn: TOKENS.USDL.address,
        tokenOut: quote.tokenOut.address,
        adapterId: selling ? VAULT_ADAPTER_ID : SIDIORA_ADAPTER_ID,
        minAmountOut: 9666172840593617283n,
      },
    ];
    const expectedArgs = [
      hops,
      12345678901234567890n,
      9666172840593617283n,
      BigInt(params.deadline!),
    ];
    expect(consumed.args).toEqual(expectedArgs);
    expect(transaction.data).toBe(
      encodeFunctionData({ abi: producerAbi, functionName: 'swapMultiHop', args: expectedArgs })
    );
    // A moved second-leg quote would have authorized a much smaller output.
    const movedOutput = BigInt(quote.amountOut) / 2n;
    const movedMinimum = (movedOutput * BigInt(10000 - params.slippageBps)) / 10000n;
    expect(prepared.args[2]).toBeGreaterThan(movedOutput);
    expect(prepared.args[0][1].minAmountOut).toBeGreaterThan(movedMinimum);
  }
}

async function finding_4_confirmation_cannot_change_while_approval_is_pending() {
  for (const selling of [false, true]) {
    const { quote, params } = confirmation(selling);
    const prepared = prepareV4Multihop(signer, quote, params);
    const originalExpiry = BigInt(params.deadline!);
    const before = await prepared.method.populateTransaction(...prepared.args);
    quote.amountOut = '1';
    quote.amountIn = '1';
    quote.intermediateAmount = '1';
    quote.tokenIn.address = ethers.ZeroAddress;
    quote.tokenOut.address = ethers.ZeroAddress;
    params.slippageBps = 9999;
    params.deadline = Number(originalExpiry) + 86400;
    expect(Reflect.set(prepared.args, '2', 1n)).toBe(false);
    expect(Reflect.set(prepared.args[0][1], 'minAmountOut', 1n)).toBe(false);
    expect(Reflect.set(prepared.args, '3', originalExpiry + 86400n)).toBe(false);
    const after = await prepared.method.populateTransaction(...prepared.args);
    expect(after).toEqual(before);
    expect(prepared.args[2]).toBe(9666172840593617283n);
    expect(prepared.args[3]).toBe(originalExpiry);
  }
}

async function finding_4_expiry_is_absolute_and_default_is_captured_once() {
  const { quote, params } = confirmation(false);
  const absolute = prepareV4Multihop(signer, quote, params);
  expect(absolute.args[3]).toBe(BigInt(params.deadline!));
  delete params.deadline;
  const before = Math.floor(Date.now() / 1000);
  const prepared = prepareV4Multihop(signer, quote, params);
  const after = Math.floor(Date.now() / 1000);
  const expiry = prepared.args[3];
  expect(expiry).toBeGreaterThanOrEqual(BigInt(before + 300));
  expect(expiry).toBeLessThanOrEqual(BigInt(after + 300));
  params.deadline = after + 86400;
  const transaction = await prepared.method.populateTransaction(...prepared.args);
  if (!isHex(transaction.data)) throw new Error('Executor calldata is not hex');
  expect(decodeFunctionData({ abi: producerAbi, data: transaction.data }).args?.[3]).toBe(expiry);
}

async function finding_4_executor_rejects_expired_or_unprotected_confirmation_before_approval() {
  for (const selling of [false, true]) {
    for (const deadline of [0, -1, 300, Math.floor(Date.now() / 1000) - 1, NaN, Infinity, 1.5]) {
      const { quote, params } = confirmation(selling);
      params.deadline = deadline;
      await expect(executeSwap(signer, quote, params)).rejects.toThrow(
        'V4 multihop confirmation has expired or has an invalid expiry'
      );
    }
    for (const slippageBps of [-1, 10000, 10001, 0.5, NaN, Infinity]) {
      const { quote, params } = confirmation(selling);
      params.slippageBps = slippageBps;
      await expect(executeSwap(signer, quote, params)).rejects.toThrow(
        'Invalid V4 multihop slippage'
      );
    }
    const { quote, params } = confirmation(selling);
    quote.amountOut = '1';
    await expect(executeSwap(signer, quote, params)).rejects.toThrow(
      'V4 multihop requires positive input and minimum output'
    );
    params.slippageBps = 0;
    expect(prepareV4Multihop(signer, quote, params).args[2]).toBe(1n);
    quote.amountOut = '0';
    await expect(executeSwap(signer, quote, params)).rejects.toThrow(
      'V4 multihop requires positive input and minimum output'
    );
  }
}

async function finding_4_atomic_route_rejects_native_or_non_bridge_pairs() {
  for (const selling of [false, true]) {
    const { quote, params } = confirmation(selling);
    if (selling) quote.tokenOut = NATIVE_PAX;
    else quote.tokenIn = NATIVE_PAX;
    await expect(executeSwap(signer, quote, params)).rejects.toThrow('Invalid V4 multihop route');
  }
  for (const token of [TOKENS.USDL, launchpad, TOKENS.USDT]) {
    const { quote, params } = confirmation(false);
    quote.tokenIn = { ...token };
    if (token === TOKENS.USDT) quote.tokenOut = { ...TOKENS.USDC };
    await expect(executeSwap(signer, quote, params)).rejects.toThrow('Invalid V4 multihop route');
  }
}

test(
  finding_4_atomic_bridge_calldata_preserves_the_confirmed_final_minimum.name,
  finding_4_atomic_bridge_calldata_preserves_the_confirmed_final_minimum
);
test(
  finding_4_confirmation_cannot_change_while_approval_is_pending.name,
  finding_4_confirmation_cannot_change_while_approval_is_pending
);
test(
  finding_4_expiry_is_absolute_and_default_is_captured_once.name,
  finding_4_expiry_is_absolute_and_default_is_captured_once
);
test(
  finding_4_executor_rejects_expired_or_unprotected_confirmation_before_approval.name,
  finding_4_executor_rejects_expired_or_unprotected_confirmation_before_approval
);
test(
  finding_4_atomic_route_rejects_native_or_non_bridge_pairs.name,
  finding_4_atomic_route_rejects_native_or_non_bridge_pairs
);

function memoryStorage(): SwapStorage {
  const records = new Map<string, string>();
  return {
    getItem: (key) => records.get(key) ?? null,
    setItem: (key, value) => {
      records.set(key, value);
    },
    removeItem: (key) => {
      records.delete(key);
    },
  };
}

test('core routes, builds and executes a reviewed swap through an EIP-1193 provider', async () => {
  const registry = new ethers.Interface(SIDIORA_POOL_REGISTRY_ABI);
  const quoter = new ethers.Interface(PECOR_QUOTER_ABI);
  const pecor = new ethers.Interface(PECOR_ABI);
  const hash = ethers.id('core-swap');
  const blockHash = ethers.id('core-swap-block');
  let submitted: Record<string, string> | undefined;
  const methods: string[] = [];
  const provider: ethers.Eip1193Provider = {
    async request({ method, params }) {
      methods.push(method);
      const args = params as unknown[];
      switch (method) {
        case 'eth_chainId':
          return '0x7d';
        case 'eth_accounts':
          return [owner];
        case 'eth_blockNumber':
          return submitted ? '0x2' : '0x1';
        case 'eth_getTransactionCount':
          return submitted ? '0x1' : '0x0';
        case 'eth_estimateGas':
          return '0x186a0';
        case 'eth_call': {
          const tx = args[0] as { to: string; data: string };
          if (tx.to.toLowerCase() === CONTRACTS.PoolRegistry.toLowerCase()) {
            expect(registry.parseTransaction(tx)?.name).toBe('getPoolByToken');
            return registry.encodeFunctionResult('getPoolByToken', [ethers.ZeroAddress]);
          }
          expect(tx.to.toLowerCase()).toBe(CONTRACTS.PECORQuoter.toLowerCase());
          expect(quoter.parseTransaction(tx)?.args.toArray()).toEqual([
            ethers.getAddress(TOKENS.WPAX9.address),
            TOKENS.USDL.address,
            1000000000000000000n,
          ]);
          const fields = quoter.getFunction('quoteExactIn')!.outputs[0]!.components!;
          const quote = Object.fromEntries(
            fields.map((field) => [
              field.name,
              field.type === 'bool' ? field.name === 'sufficientLiquidity' : 0n,
            ])
          );
          quote.amountOut = 2000000n;
          return quoter.encodeFunctionResult('quoteExactIn', [quote]);
        }
        case 'eth_sendTransaction':
          expect(submitted).toBeUndefined();
          submitted = args[0] as Record<string, string>;
          return hash;
        case 'eth_getTransactionByHash':
          expect(args[0]).toBe(hash);
          return {
            hash,
            blockHash,
            blockNumber: '0x2',
            transactionIndex: '0x0',
            from: owner,
            to: submitted!.to,
            nonce: '0x0',
            gas: '0x186a0',
            gasPrice: '0x1',
            value: submitted!.value,
            input: submitted!.data,
            chainId: '0x7d',
            type: '0x0',
            v: '0x1b',
            r: ethers.toBeHex(1, 32),
            s: ethers.toBeHex(1, 32),
          };
        case 'eth_getTransactionReceipt':
          expect(args[0]).toBe(hash);
          return {
            transactionHash: hash,
            blockHash,
            blockNumber: '0x2',
            transactionIndex: '0x0',
            from: owner,
            to: submitted!.to,
            contractAddress: null,
            logs: [],
            logsBloom: `0x${'00'.repeat(256)}`,
            gasUsed: '0x186a0',
            cumulativeGasUsed: '0x186a0',
            effectiveGasPrice: '0x1',
            type: '0x0',
            status: '0x1',
          };
        default:
          throw new Error(`Unexpected swap request: ${method}`);
      }
    },
  };
  const reader = new ethers.BrowserProvider(provider, undefined, { cacheTimeout: -1 });
  const storage = memoryStorage();
  configureSwapPorts({
    chain: { rpcUrl: 'http://127.0.0.1:1' },
    storage: () => storage,
    metadataCache: {
      get: () => null,
      set: () => {
        throw new Error('No metadata write expected');
      },
    },
    rewriteLogoUrl: () => {
      throw new Error('No logo rewrite expected');
    },
  });
  setSwapNetwork({
    chainId: 125,
    endpoint: 'memory://core',
    provider: reader,
    indexerUrl: '',
    metadataUrl: '',
  });
  const params: SwapParams = {
    tokenIn: NATIVE_PAX,
    tokenOut: TOKENS.USDL,
    amountIn: '1000000000000000000',
    slippageBps: 100,
    recipient: owner,
  };
  try {
    expect(quoteRoutes).toBe(getSwapQuotes);
    const quotes = await quoteRoutes(params);
    expect(quotes).toHaveLength(1);
    const quote = quotes[0]!;
    expect(quote).toMatchObject({
      protocol: 'pecor',
      amountOut: '2000000',
      network: { chainId: 125 },
    });
    const build = await buildSwap(quote, params, owner);
    expect(build.transactions).toHaveLength(1);
    expect(swapReviews(build)).toEqual([
      { kind: 'transaction', account: owner, transaction: build.transactions[0]!.transaction },
    ]);
    const result = await executeSwap(provider, quote, params, { build });
    expect(result.hash).toBe(hash);
    expect(result.receipt.status).toBe(1);
    expect(submitted).toMatchObject({
      from: owner.toLowerCase(),
      to: CONTRACTS.PECOR.toLowerCase(),
      data: build.transactions[0]!.transaction.data,
      value: ethers.toQuantity(BigInt(params.amountIn)),
      nonce: '0x0',
    });
    expect(pecor.decodeFunctionData('swapExactInNative', submitted!.data!)).toEqual([
      TOKENS.USDL.address,
      1980000n,
      BigInt(build.params.deadline),
    ]);
    expect(methods.filter((method) => method === 'eth_sendTransaction')).toHaveLength(1);
    expect(new SwapRecovery(owner, quote.network).read()).toMatchObject({
      state: 'confirmed',
      hash,
    });
  } finally {
    reader.destroy();
  }
});

test('core discovery uses injected metadata, logo rewriting and durable storage without a browser', async () => {
  const storage = memoryStorage();
  const cache = new Map<string, unknown>();
  const rewritten: string[] = [];
  let metadataReads = 0;
  const server = createServer((request, response) => {
    response.setHeader('content-type', 'application/json');
    if (request.url?.startsWith('/api/v2/tokens/')) {
      response.end(
        JSON.stringify({
          items: [
            {
              address_hash: launchpad.address,
              name: 'Indexed token',
              symbol: 'INDEX',
              decimals: '6',
              type: 'ERC-20',
            },
          ],
          next_page_params: null,
        })
      );
    } else if (request.url?.startsWith('/metadata/')) {
      metadataReads++;
      response.end(
        JSON.stringify({
          [launchpad.address]: {
            name: 'Enriched token',
            symbol: 'META',
            decimals: 18,
            images: { logo: 'https://images.example/token.png' },
          },
        })
      );
    } else response.writeHead(404).end();
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Missing local metadata address');
  const base = `http://127.0.0.1:${address.port}`;
  const registry = new ethers.Interface(SIDIORA_POOL_REGISTRY_ABI);
  const reader = new ethers.BrowserProvider({
    async request({ method, params }) {
      if (method === 'eth_chainId') return '0x7d';
      if (method !== 'eth_call') throw new Error(`Unexpected discovery request: ${method}`);
      const [tx] = params as [{ to: string; data: string }];
      expect(tx.to.toLowerCase()).toBe(CONTRACTS.PoolRegistry.toLowerCase());
      expect(registry.decodeFunctionData('getPoolByToken', tx.data)[0]).toBe(launchpad.address);
      return registry.encodeFunctionResult('getPoolByToken', [CONTRACTS.Router]);
    },
  });
  configureSwapPorts({
    chain: { rpcUrl: base },
    storage: () => storage,
    metadataCache: {
      get: <T>(key: string, ttlMs: number) => {
        expect(ttlMs).toBe(24 * 60 * 60_000);
        return (cache.get(key) as T | undefined) ?? null;
      },
      set: (key, value) => {
        cache.set(key, value);
      },
    },
    rewriteLogoUrl: (url) => {
      rewritten.push(url!);
      return '/tokens/launchpad.png';
    },
  });
  setSwapNetwork({
    chainId: 125,
    endpoint: base,
    provider: reader,
    indexerUrl: base,
    metadataUrl: `${base}/metadata`,
  });
  try {
    expect(RPC_URL).toBe(base);
    const defaultProvider = getDefaultProvider();
    expect(defaultProvider._getConnection().url).toBe(base);
    defaultProvider.destroy();
    expect(swapStorage()).toBe(storage);
    const found = await fetchLaunchpadTokens();
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({
      name: 'Enriched token',
      symbol: 'META',
      decimals: 18,
      iconUrl: '/tokens/launchpad.png',
    });
    expect(getCachedLaunchpadTokens()?.tokens).toEqual([...found]);
    const cached = await fetchLaunchpadTokens();
    expect([...cached]).toEqual([...found]);
    expect(cached.discovery).toMatchObject({ complete: true, status: 'complete' });
    expect(metadataReads).toBe(1);
    expect(rewritten).toEqual([
      'https://images.example/token.png',
      'https://images.example/token.png',
    ]);
    expect([...cache.keys()]).toEqual([`sidiora-meta-map:125:${base}`]);
    const refused: SwapStorage = { ...storage, setItem: () => {} };
    expect(() => writeSwapRecord(refused, 'unwritten', { value: 1 })).toThrow(
      'Swap record could not be persisted'
    );
  } finally {
    reader.destroy();
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve()))
    );
  }
});
