// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, test, vi } from 'vitest';
import {
  encodeFunctionResult, maxUint256, parseAbi, type Hex, type PublicClient, type WalletClient,
} from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { CORE_DEPLOYMENT } from '@/core/network/deployment';
import { ChainCreationAdapter } from '../../create/creation-adapters';
import type { CreationDraftV2 } from '../../create/creation-storage';
import { useSwapQuoteExecution } from '../../swap/swap-panel';
import { ChainTradeProvider, productionTradeDeployment } from './providers';
import { TradeJourney } from './runtime';
import type { TradeContext } from './domain';

const token = '0x1111111111111111111111111111111111111111';
const pool = '0x2222222222222222222222222222222222222222';
const quote = [1000n, 100n, 1n, 1n, 0n, 0n, 0n, pool, token];
const hash = ('0x' + 'ab'.repeat(32)) as Hex;
const abi = parseAbi([
  'function multicall(bytes[]) returns (bytes[])',
  'function createMarket(string,string,uint8,address) returns (address,address,uint256)',
  'function buy(address,uint256,uint256,uint256) returns (uint256)',
]);
let wallet: WalletClient;
vi.mock('wagmi', async original => ({
  ...await original<typeof import('wagmi')>(),
  useAccount: () => ({ address: wallet.account!.address, isConnected: true, chainId: 125 }),
  useWalletClient: () => ({ data: wallet }),
  usePublicClient: () => undefined,
  useSwitchChain: () => ({}),
}));
vi.mock('@/core/network/contracts', async original => ({
  ...await original<typeof import('@/core/network/contracts')>(),
  useReadQuoterQuoteMultihop: () => ({ data: quote, isSuccess: true, dataUpdatedAt: Date.now() }),
}));

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); localStorage.clear(); });

test.each([[false, false], [true, false], [true, true]])('plain wallet order prompts (caller payment %s, connected %s)', async (callerPayment, connected) => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.useFakeTimers();
  const account = privateKeyToAccount(generatePrivateKey());
  const sender = account.address;
  const deployment = { ...productionTradeDeployment, callerPayment };
  const rows: string[][] = [];
  let reject = false;
  const request = vi.fn(async ({ method, params }) => {
    if (method === 'wallet_getCapabilities') return {};
    if (method === 'eth_requestAccounts') {
      rows.at(-1)!.push(method);
      return [sender];
    }
    expect(method).toBe('eth_sendTransaction');
    expect(params[0].chainId).toBe('0x7d');
    rows.at(-1)!.push(method + ' ' + params[0].data.slice(0, 10));
    if (reject) throw Object.assign(new Error('User rejected'), { code: 4001 });
    return hash;
  });
  wallet = {
    account, chain: { id: 125 }, request,
    signTypedData: async (args: Parameters<typeof account.signTypedData>[0]) => {
      rows.at(-1)!.push('eth_signTypedData_v4');
      return account.signTypedData(args);
    },
    getChainId: async () => 125, getAddresses: async () => [sender],
  } as unknown as WalletClient;
  const reads = { name: 'Sun', nonces: 3n, DOMAIN_SEPARATOR: '0x8a935bbdc37111d19b9e0fbe1f7ab73d6be755de5bf057aca8f20e0da4e1486d' };
  const readContract = vi.fn(async ({ functionName }: {functionName: keyof typeof reads}) => reads[functionName]);
  const client = { scope: () => ({ readContract }), getTransaction: async () => ({ nonce: 1 }) } as unknown as PublicClient;
  const provider = new ChainTradeProvider(client, wallet, deployment);
  const signal = new AbortController().signal;
  const scope = { account: sender, signal, chainId: 125, sessionEpoch: 1 };
  const readAllowance = vi.fn(async () => maxUint256);
  Object.assign(provider, {
    readAllowance, checkOrder: async () => ({ blockNumber: 10n, allowance: 0n }),
    readQuote: async (context: TradeContext) => ({
      context, quotedAt: Date.now(), expiresAt: Date.now() + 30000, quoteId: '1',
      outputRaw: 10001n, blockHeight: 10n, feeComponents: [1n], impactBps: 1,
    }),
  });
  async function order(isBuy: boolean, allowance: bigint, cancel = false) {
    const journey = new TradeJourney(provider, sender, localStorage);
    try {
      journey.setContext({
        sender, token: isBuy ? deployment.usdl : token, router: deployment.router, recipient: sender,
        pool, isBuy, inputRaw: 123456n, chainId: 125, manifestRevision: deployment.revision,
        opticalRevision: 'none', opticalData: '0x',
      });
      await vi.advanceTimersByTimeAsync(300);
      const reviewed = journey.state.quote!;
      const prepared = await journey.prepareOrder(reviewed, 100, allowance, signal);
      if (!cancel) Object.assign(journey, { register: async () => ({}), wait: async () => ({ blockNumber: 11n }) });
      if (cancel) {
        reject = true;
        await expect(prepared.submit(scope)).rejects.toThrow(/rejected/);
        expect(journey.state.quote).toBe(reviewed);
        expect(journey.state.signing).toBe(false);
        expect(rows.at(-1)).toHaveLength(1);
        reject = false;
        rows.push([]);
      }
      await prepared.submit(scope);
    } finally { journey.close(); }
  }
  rows.push([]);
  if (!connected) await request({ method: 'eth_requestAccounts', params: [] });
  await order(true, 0n);
  rows.push([]);
  await order(true, callerPayment ? 0n : maxUint256);
  rows.push([]);
  await order(false, 0n);
  for (let i = 0; i < 2; ++i) {
    rows.push([]);
    await order(false, callerPayment ? 0n : maxUint256);
  }
  rows.push([]);
  const root = createRoot(document.createElement('div'));
  let swap!: ReturnType<typeof useSwapQuoteExecution>;
  function Swap() {
    swap = useSwapQuoteExecution({ tokenIn: token, tokenOut: pool, amountIn: 123456n,
      slippageBps: 100, enabled: true });
    return null;
  }
  await act(async () => root.render(<Swap />));
  await act(async () => swap.requestSwap());
  await act(async () => root.unmount());

  rows.push([]);
  const creationScope = { creator: sender, chainId: 125, epoch: 1 };
  const config = { decimals: 6, creationFee: 1000000n, balanceOf: 11000000n, allowance: maxUint256,
    virtualTokenDefault: 1000000000n, virtualUsdlDefault: 10000000n, minFeeBps: 0n, maxFeeBps: 100n,
    baseFeeBps: 0n, feeDecayRate: 0n };
  const fundingRead = vi.fn(async ({ functionName }: { functionName: keyof typeof config }) => config[functionName]);
  const creationClient = {
    ...client, readContract: fundingRead, getBlock: async () => ({ number: 10n, hash }),
    getBalance: async () => 100n, getGasPrice: async () => 1n, estimateGas: async () => 10n,
    simulateContract: async () => ({ result: [token, pool] }),
    call: async () => ({ data: encodeFunctionResult({ abi, functionName: 'multicall', result: [
      encodeFunctionResult({ abi, functionName: 'createMarket', result: [token, pool, 1n] }),
      encodeFunctionResult({ abi, functionName: 'buy', result: 500000000n }),
    ] }) }),
  } as unknown as PublicClient;
  const adapter = new ChainCreationAdapter(creationClient, wallet, {
    ...CORE_DEPLOYMENT, usdlSpender: deployment.spender, tradeDeployment: deployment, revision: deployment.revision,
  }, () => creationScope, async () => undefined);
  vi.spyOn(adapter, 'assertChain').mockResolvedValue(undefined);
  const draft: CreationDraftV2 = {
    draftId: 'payment-draft', version: 2, creator: sender, chainId: 125, name: 'Sunny', symbol: 'SUN',
    description: '', tags: [], socialLinks: [], uploadRefs: [], firstBuyRaw: '10000000', opticalSelection: 'standard',
    updatedAt: Date.now(), feeStrategy: 0,
  };
  const read = await adapter.readFunding(draft, creationScope, signal, true);
  expect(read.cost.protocolFeeRaw).toBe('1000000');
  expect(read.order?.buy?.pool).toBe(pool);
  const launch = await adapter.prepareOrder(draft, creationScope, read);
  await launch(() => undefined);
  console.info('wallet rows', callerPayment, connected, JSON.stringify(rows));
  const buy = 'eth_sendTransaction 0x1622dbe4';
  const sell = 'eth_sendTransaction 0x92cdbac5';
  expect(rows).toEqual([
    [...(connected ? [] : ['eth_requestAccounts']), ...(callerPayment ? [] : ['eth_sendTransaction 0x095ea7b3']), buy],
    [buy],
    callerPayment ? [sell] : ['eth_signTypedData_v4', 'eth_sendTransaction 0x3aa73d77'],
    [sell],
    [sell],
    ['eth_sendTransaction 0x8ef5184b'],
    ['eth_sendTransaction 0xac9650d8'],
  ]);
  if (!callerPayment) return;
  expect(fundingRead.mock.calls.map(([call]) => call.functionName)).not.toContain('allowance');
  expect(readContract).not.toHaveBeenCalled();
  expect(readAllowance).not.toHaveBeenCalled();
  expect(request.mock.calls.some(([call]) => call.method.startsWith('wallet_'))).toBe(false);
  rows.push([]);
  const readReceipt = vi.fn(async () => undefined);
  Object.assign(provider, { readReceipt });
  await order(true, 0n, true);
  expect(rows.at(-1)).toHaveLength(1);
  const count = request.mock.calls.length;
  readReceipt.mockClear();
  const restored = new TradeJourney(provider, sender, localStorage);
  try {
    await vi.advanceTimersByTimeAsync(1000);
    expect(readReceipt).toHaveBeenCalled();
    expect(request).toHaveBeenCalledTimes(count);
  } finally { restored.close(); }
});
