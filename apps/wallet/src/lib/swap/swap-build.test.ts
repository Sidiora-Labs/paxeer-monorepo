// @vitest-environment node
import { ethers } from 'ethers';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { WalletInterface, type ConfirmRequest } from '@paxeer/wallet';
import { createApprovalHost } from '@/wallet/approval/host';
import {
  buildSwap,
  swapReviews,
  SwapBuildStaleError,
  type SwapBuild,
  type SwapBuildStaleCause,
} from './build';
import { executeSwap, SwapRevertedError } from './executor';
import { NATIVE_PAX, type SwapToken } from './constants';
import { quoteNetwork, resolveTokenCapability, setSwapNetwork } from './network';
import { SwapRecovery } from './recovery';
import {
  CONTRACTS,
  TOKENS,
  ERC20_ABI,
  SIDIORA_POOL_REGISTRY_ABI,
  PECOR_ABI,
  SIDIORA_ROUTER_ABI,
  PECOR_ROUTER_ABI,
} from './sdk';
import type { SwapParams, SwapQuote } from './types';
import type { SwapStorage } from './storage';

const ACCOUNT = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';
const FIRST: SwapToken = { ...TOKENS.SID, isLaunchpad: true };
const SECOND: SwapToken = { ...TOKENS.USID, isLaunchpad: true };
const INITIAL_NONCE = 7;
const erc20 = new ethers.Interface(ERC20_ABI);
const registry = new ethers.Interface(SIDIORA_POOL_REGISTRY_ABI);
const providers: TableProvider[] = [];

class MemoryStorage implements SwapStorage {
  readonly records = new Map<string, string>();
  getItem(key: string) {
    return this.records.get(key) ?? null;
  }
  setItem(key: string, value: string) {
    this.records.set(key, value);
  }
  removeItem(key: string) {
    this.records.delete(key);
  }
}

class TableProvider extends ethers.AbstractProvider {
  chain = 125;
  allowance = 0n;
  pending = INITIAL_NONCE;
  readonly reads: string[] = [];
  readonly receipts = new Map<string, ethers.TransactionReceipt>();
  readonly pools = new Map([
    [FIRST.address.toLowerCase(), CONTRACTS.PoolRegistry],
    [SECOND.address.toLowerCase(), CONTRACTS.PoolRegistry],
  ]);
  override async getNetwork() {
    this.reads.push('chain');
    return ethers.Network.from(this.chain);
  }
  override async getTransactionCount(account: ethers.AddressLike, blockTag?: ethers.BlockTag) {
    expect(await ethers.resolveAddress(account)).toBe(ACCOUNT);
    expect(blockTag).toBe('pending');
    this.reads.push('pending');
    return this.pending;
  }
  override async call(tx: ethers.TransactionRequest) {
    const data = await tx.data;
    if (typeof data !== 'string') throw new Error('Contract read requires calldata');
    const to = await ethers.resolveAddress(tx.to!);
    if (data.startsWith(erc20.getFunction('allowance')!.selector)) {
      const [owner, spender] = erc20.decodeFunctionData('allowance', data);
      expect(owner).toBe(ACCOUNT);
      expect([CONTRACTS.PECORVault, CONTRACTS.Router, CONTRACTS.PECORRouter]).toContain(spender);
      this.reads.push(`allowance:${to}:${spender}`);
      return erc20.encodeFunctionResult('allowance', [this.allowance]);
    }
    if (
      to === CONTRACTS.PoolRegistry &&
      data.startsWith(registry.getFunction('getPoolByToken')!.selector)
    ) {
      const [token] = registry.decodeFunctionData('getPoolByToken', data);
      this.reads.push(`pool:${token}`);
      return registry.encodeFunctionResult('getPoolByToken', [
        this.pools.get(token.toLowerCase()) ?? ethers.ZeroAddress,
      ]);
    }
    throw new Error(`Unsupported contract read ${data.slice(0, 10)}`);
  }
  override async getBlockNumber() {
    this.reads.push('block');
    return this.receipts.size;
  }
  override async getTransactionReceipt(hash: string) {
    this.reads.push(`receipt:${hash}`);
    return this.receipts.get(hash) ?? null;
  }
}

class RecordedResponse extends ethers.TransactionResponse {
  constructor(
    provider: TableProvider,
    readonly receipt: ethers.TransactionReceipt,
    tx: ethers.TransactionRequest,
    nonce: number,
    readonly onWait?: (receipt: ethers.TransactionReceipt) => void | Promise<void>
  ) {
    super(
      {
        hash: receipt.hash,
        blockNumber: null,
        blockHash: null,
        index: 0,
        type: 0,
        to: receipt.to,
        from: ACCOUNT,
        nonce,
        gasLimit: 21000n,
        gasPrice: 1n,
        maxPriorityFeePerGas: null,
        maxFeePerGas: null,
        maxFeePerBlobGas: null,
        data: String(tx.data),
        value: BigInt(tx.value ?? 0),
        chainId: 125n,
        signature: ethers.Signature.from({
          r: ethers.toBeHex(1, 32),
          s: ethers.toBeHex(1, 32),
          v: 27,
        }),
        accessList: null,
        blobVersionedHashes: null,
        authorizationList: null,
      },
      provider
    );
  }
  override async wait() {
    await this.onWait?.(this.receipt);
    return this.receipt;
  }
}

class RecordingSigner extends ethers.AbstractSigner<TableProvider> {
  readonly requests: ethers.TransactionRequest[] = [];
  readonly waits: string[] = [];
  account = ACCOUNT;
  approvalStatus = 1;
  swapStatus = 1;
  onWait?: (receipt: ethers.TransactionReceipt) => void | Promise<void>;
  beforeSend?: (transaction: ethers.TransactionRequest) => Promise<void>;
  constructor(provider: TableProvider) {
    super(provider);
  }
  override async getAddress() {
    this.provider.reads.push('account');
    return this.account;
  }
  override connect(provider: ethers.Provider | null): ethers.Signer {
    if (!(provider instanceof TableProvider)) throw new Error('A table provider is required');
    return new RecordingSigner(provider);
  }
  override async signTransaction(): Promise<string> {
    throw new Error('Use sendTransaction');
  }
  override async signMessage(): Promise<string> {
    throw new Error('Swap signs transactions');
  }
  override async signTypedData(): Promise<string> {
    throw new Error('Swap signs transactions');
  }
  override async sendTransaction(
    tx: ethers.TransactionRequest
  ): Promise<ethers.TransactionResponse> {
    await this.beforeSend?.(tx);
    this.requests.push({ ...tx });
    const nonce = tx.nonce ?? this.provider.pending;
    expect(nonce).toBe(this.provider.pending);
    this.provider.pending++;
    const hash = ethers.id(`swap-transaction-${this.requests.length}`);
    const approval = String(tx.data).startsWith(erc20.getFunction('approve')!.selector);
    const receipt = new ethers.TransactionReceipt(
      {
        to: await ethers.resolveAddress(tx.to!),
        from: ACCOUNT,
        contractAddress: null,
        hash,
        index: 0,
        blockHash: ethers.id(`block-${this.requests.length}`),
        blockNumber: this.requests.length,
        logsBloom: `0x${'00'.repeat(256)}`,
        gasUsed: 21000n,
        cumulativeGasUsed: 21000n,
        blobGasUsed: null,
        gasPrice: 1n,
        blobGasPrice: null,
        type: 0,
        status: approval ? this.approvalStatus : this.swapStatus,
        root: null,
        logs: [],
      },
      this.provider
    );
    this.provider.receipts.set(hash, receipt);
    return new RecordedResponse(this.provider, receipt, tx, nonce, async (mined) => {
      this.waits.push(mined.hash);
      if (approval && mined.status === 1) {
        this.provider.allowance = erc20.decodeFunctionData('approve', String(tx.data))[1];
      }
      await this.onWait?.(mined);
    });
  }
}

interface Route {
  protocol: SwapQuote['protocol'];
  tokenIn: SwapToken;
  tokenOut: SwapToken;
  method: string;
  spender?: string;
  approvalToken?: string;
  unlimited?: boolean;
}
const routes: Route[] = [
  { protocol: 'pecor', tokenIn: NATIVE_PAX, tokenOut: TOKENS.USDL, method: 'swapExactInNative' },
  {
    protocol: 'pecor',
    tokenIn: TOKENS.USDL,
    tokenOut: NATIVE_PAX,
    method: 'swapExactInToNative',
    spender: CONTRACTS.PECORVault,
    approvalToken: TOKENS.USDL.address,
    unlimited: true,
  },
  {
    protocol: 'pecor',
    tokenIn: TOKENS.USDL,
    tokenOut: TOKENS.WETH,
    method: 'swapExactIn',
    spender: CONTRACTS.PECORVault,
    approvalToken: TOKENS.USDL.address,
    unlimited: true,
  },
  {
    protocol: 'sidiora',
    tokenIn: TOKENS.USDL,
    tokenOut: FIRST,
    method: 'buy',
    spender: CONTRACTS.Router,
    approvalToken: TOKENS.USDL.address,
    unlimited: true,
  },
  {
    protocol: 'sidiora',
    tokenIn: FIRST,
    tokenOut: TOKENS.USDL,
    method: 'sell',
    spender: CONTRACTS.Router,
    approvalToken: FIRST.address,
    unlimited: true,
  },
  {
    protocol: 'sidiora-multihop',
    tokenIn: FIRST,
    tokenOut: SECOND,
    method: 'swapTokenForToken',
    spender: CONTRACTS.Router,
    approvalToken: FIRST.address,
    unlimited: true,
  },
  {
    protocol: 'sidiora-multihop',
    tokenIn: SECOND,
    tokenOut: FIRST,
    method: 'swapTokenForToken',
    spender: CONTRACTS.Router,
    approvalToken: SECOND.address,
    unlimited: true,
  },
  {
    protocol: 'pecor-v4-multihop',
    tokenIn: FIRST,
    tokenOut: TOKENS.WETH,
    method: 'swapMultiHop',
    spender: CONTRACTS.PECORRouter,
    approvalToken: FIRST.address,
    unlimited: false,
  },
  {
    protocol: 'pecor-v4-multihop',
    tokenIn: TOKENS.WETH,
    tokenOut: FIRST,
    method: 'swapMultiHop',
    spender: CONTRACTS.PECORRouter,
    approvalToken: TOKENS.WETH.address,
    unlimited: false,
  },
];

function select(provider: TableProvider, endpoint = 'memory://swap-build') {
  setSwapNetwork({
    chainId: 125,
    endpoint,
    provider,
    indexerUrl: '/indexer',
    metadataUrl: '/metadata',
  });
}

async function setup(route = routes[2], allowance = 0n) {
  const provider = new TableProvider();
  providers.push(provider);
  provider.allowance = allowance;
  select(provider);
  for (const token of [route.tokenIn, route.tokenOut]) await resolveTokenCapability(token);
  const signer = new RecordingSigner(provider);
  const storage = new MemoryStorage();
  const quote: SwapQuote = {
    protocol: route.protocol,
    protocolLabel: route.protocol,
    tokenIn: { ...route.tokenIn },
    tokenOut: { ...route.tokenOut },
    amountIn: '1000',
    amountOut: '2000',
    amountOutDisplay: '0.002',
    fee: '0',
    feeBps: 0,
    priceImpact: 0,
    sufficient: true,
    poolAddress: route.protocol === 'sidiora' ? CONTRACTS.PoolRegistry : undefined,
    network: quoteNetwork(),
  };
  const params: SwapParams = {
    tokenIn: quote.tokenIn,
    tokenOut: quote.tokenOut,
    amountIn: quote.amountIn,
    recipient: ACCOUNT,
    slippageBps: 137,
  };
  provider.reads.length = 0;
  return { provider, signer, storage, quote, params };
}

function encoded(tx: ethers.TransactionRequest) {
  return { to: tx.to, data: tx.data, value: BigInt(tx.value ?? 0) };
}

function operation(storage: MemoryStorage) {
  expect(storage.records.size).toBe(1);
  return JSON.parse([...storage.records.values()][0]) as Record<string, unknown>;
}

async function stale(promise: Promise<unknown>, cause: SwapBuildStaleCause, sentTransactions = 0) {
  await expect(promise).rejects.toBeInstanceOf(SwapBuildStaleError);
  await expect(promise).rejects.toMatchObject({ cause, sentTransactions });
}

function assertFrozen(value: unknown) {
  if (!value || typeof value !== 'object') return;
  expect(Object.isFrozen(value)).toBe(true);
  for (const child of Object.values(value)) assertFrozen(child);
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
});
afterEach(() => {
  providers.splice(0).forEach((provider) => provider.destroy());
  vi.useRealTimers();
});

async function swap_build_gives_what_the_execution_of_today_sends_on_every_route() {
  for (const route of routes) {
    for (const allowance of [0n, ethers.MaxUint256]) {
      const { provider, signer, quote, params, storage } = await setup(route, allowance);
      const result = await executeSwap(signer, quote, params, { storage });
      expect(result.receipt.status).toBe(1);
      const requests = signer.requests.map(encoded);
      provider.pending = INITIAL_NONCE;
      provider.allowance = allowance;
      provider.reads.length = 0;
      const build = await buildSwap(quote, params, ACCOUNT);
      expect(build.transactions.map(({ transaction }) => encoded(transaction))).toEqual(requests);
      expect(provider.reads.filter((read) => read === 'pending')).toHaveLength(1);
      expect(build.params.deadline).toBe(Math.floor(quote.network!.expiresAt / 1000));
      expect(build.minimumOut).toBe(1972n);
      build.transactions.forEach(({ transaction }, index) => {
        expect(transaction.chainId).toBe(quote.network!.chainId);
        expect(transaction.nonce).toBe(INITIAL_NONCE + index);
        expect(Object.keys(transaction).sort()).toEqual([
          'chainId',
          'data',
          'nonce',
          'to',
          'value',
        ]);
      });
      const transaction = build.transactions.at(-1)!.transaction;
      const abi = new ethers.Interface(
        route.protocol === 'pecor'
          ? PECOR_ABI
          : route.protocol === 'pecor-v4-multihop'
            ? PECOR_ROUTER_ABI
            : SIDIORA_ROUTER_ABI
      );
      const call = abi.parseTransaction({ data: transaction.data })!;
      expect(call.name).toBe(route.method);
      expect(call.args.at(-1)).toBe(BigInt(build.params.deadline));
      expect(call.args.at(-2)).toBe(build.minimumOut);
      expect(transaction.value).toBe(route.tokenIn.isNative ? 1000n : 0n);
      const expectedTo =
        route.protocol === 'pecor'
          ? CONTRACTS.PECOR
          : route.protocol === 'pecor-v4-multihop'
            ? CONTRACTS.PECORRouter
            : CONTRACTS.Router;
      expect(transaction.to).toBe(expectedTo);
    }
  }
}

async function swap_build_holds_an_approval_only_where_the_allowance_is_short() {
  for (const route of routes) {
    const required = route.spender === CONTRACTS.Router ? ethers.MaxUint256 : 1000n;
    for (const allowance of [0n, required - 1n, required, ethers.MaxUint256]) {
      const { provider, signer, quote, params } = await setup(route, allowance);
      const build = await buildSwap(quote, params, ACCOUNT);
      const needed = route.spender !== undefined && allowance < required;
      expect(build.transactions).toHaveLength(needed ? 2 : 1);
      expect(build.transactions.at(-1)!.kind).toBe('swap');
      if (needed) {
        const approval = build.transactions[0];
        expect(approval.kind).toBe('approval');
        if (approval.kind !== 'approval') throw new Error('Approval is required');
        expect(approval).toMatchObject({
          token: route.approvalToken,
          spender: route.spender,
          amount: route.unlimited ? ethers.MaxUint256 : 1000n,
          unlimited: route.unlimited,
        });
        expect(approval.transaction.to).toBe(route.approvalToken);
        expect(erc20.decodeFunctionData('approve', approval.transaction.data).toArray()).toEqual([
          route.spender,
          approval.amount,
        ]);
      }
      if (route.tokenIn.isNative)
        expect(provider.reads.some((read) => read.startsWith('allowance:'))).toBe(false);
      expect(signer.requests).toEqual([]);
    }
  }
}

async function swap_build_writes_nothing_and_refuses_what_it_cannot_build() {
  const { provider, signer, quote, params, storage } = await setup();
  const build = await buildSwap(quote, params, ACCOUNT);
  expect(signer.requests).toEqual([]);
  expect(storage.records.size).toBe(0);
  assertFrozen(build);
  for (const [object, key, value] of [
    [build, 'account', ethers.ZeroAddress],
    [build.params, 'deadline', 1],
    [build.quote.tokenIn, 'symbol', 'OTHER'],
    [build.transactions[0], 'kind', 'swap'],
    [build.transactions[0].transaction, 'value', 1n],
  ] as const) {
    expect(Reflect.set(object, key, value)).toBe(false);
    expect(Reflect.get(object, key)).not.toBe(value);
  }
  await expect(buildSwap({ ...quote, network: undefined }, params, ACCOUNT)).rejects.toThrow(
    'network'
  );
  await expect(
    buildSwap({ ...quote, network: quoteNetwork(Date.now() - 1) }, params, ACCOUNT)
  ).rejects.toThrow('expired');
  await expect(
    buildSwap(quote, { ...params, recipient: ethers.ZeroAddress }, ACCOUNT)
  ).rejects.toThrow('recipient');
  for (const slippageBps of [-1, 10000, 1.5, Number.NaN]) {
    await expect(buildSwap(quote, { ...params, slippageBps }, ACCOUNT)).rejects.toThrow('slippage');
  }
  await expect(buildSwap({ ...quote, amountOut: '0' }, params, ACCOUNT)).rejects.toThrow(
    'positive confirmed minimum'
  );
  await expect(
    buildSwap(quote, { ...params, deadline: Math.floor(Date.now() / 1000) }, ACCOUNT)
  ).rejects.toThrow('expired');
  provider.chain = 126;
  await expect(buildSwap(quote, params, ACCOUNT)).rejects.toThrow('provider chain mismatch');
  provider.chain = 125;
  select(provider, 'memory://another-swap-network');
  await expect(buildSwap(quote, params, ACCOUNT)).rejects.toThrow('network changed');
  expect(signer.requests).toEqual([]);
  expect(storage.records.size).toBe(0);
}

async function swap_with_a_build_sends_exactly_the_built_transactions() {
  for (const route of routes) {
    const { provider, signer, storage, quote, params } = await setup(route);
    const legacy = await executeSwap(signer, quote, params, { storage });
    const legacyOperation = operation(storage);
    provider.pending = INITIAL_NONCE;
    provider.allowance = 0n;
    signer.requests.length = 0;
    signer.waits.length = 0;
    storage.records.clear();
    const build = await buildSwap(quote, params, ACCOUNT);
    const result = await executeSwap(signer, quote, params, { storage, build });
    expect(signer.requests).toEqual(build.transactions.map((entry) => entry.transaction));
    for (const request of signer.requests)
      expect(Object.keys(request).sort()).toEqual(['chainId', 'data', 'nonce', 'to', 'value']);
    expect(result).toEqual(legacy);
    expect(signer.waits).toEqual(
      signer.requests.map((_, index) => ethers.id(`swap-transaction-${index + 1}`))
    );
    expect(operation(storage)).toEqual(legacyOperation);
    expect(new SwapRecovery(ACCOUNT, quote.network!, storage).read()?.state).toBe('confirmed');
  }
  for (const reverted of ['approval', 'swap'] as const) {
    const { signer, storage, quote, params } = await setup();
    const build = await buildSwap(quote, params, ACCOUNT);
    if (reverted === 'approval') signer.approvalStatus = 0;
    else signer.swapStatus = 0;
    await expect(executeSwap(signer, quote, params, { storage, build })).rejects.toBeInstanceOf(
      SwapRevertedError
    );
    expect(signer.requests).toHaveLength(reverted === 'approval' ? 1 : 2);
    expect(operation(storage).state).toBe(reverted === 'approval' ? 'prepared' : 'reverted');
  }
}

async function built_swap_is_signed_through_the_approval_host_without_a_prompt() {
  const { provider, signer, storage, quote, params } = await setup();
  const build = await buildSwap(quote, params, ACCOUNT);
  let time = 0;
  const host = createApprovalHost(() => time);
  const confirmations: boolean[] = [];
  const signingRequests: ConfirmRequest[] = [];
  const wallet = new WalletInterface({
    request: async ({ method, params: rpcParams }) => {
      if (method === 'eth_requestAccounts' || method === 'eth_accounts') return [ACCOUNT];
      if (method === 'eth_chainId') return '0x7d';
      if (method !== 'eth_sendTransaction') throw new Error(`Unexpected signing request ${method}`);
      if (!Array.isArray(rpcParams)) throw new Error('Signing parameters must be positional');
      const request: ConfirmRequest = { method, params: rpcParams };
      signingRequests.push(request);
      const result = host.confirm(request);
      expect(host.current()).toBeNull();
      confirmations.push(await result);
      return ethers.id(`signed-${signingRequests.length}`);
    },
    on() {},
    removeListener() {},
  });
  swapReviews(build).forEach((review) => host.register(review));
  signer.beforeSend = async (transaction) => {
    time += 1000;
    const reviewed = build.transactions[signer.requests.length].transaction;
    expect(transaction).toEqual(reviewed);
    await wallet.sendTransaction(reviewed);
  };
  const result = await executeSwap(signer, quote, params, { storage, build });
  expect(result.receipt.status).toBe(1);
  expect(confirmations).toEqual([true, true]);
  expect(host.current()).toBeNull();
  expect(signingRequests).toHaveLength(2);
  signingRequests.forEach((request, index) => {
    const tx = build.transactions[index].transaction;
    expect(request.params).toEqual([
      {
        from: ACCOUNT,
        to: tx.to,
        data: tx.data,
        value: ethers.toQuantity(tx.value),
        chainId: ethers.toQuantity(tx.chainId),
        nonce: ethers.toQuantity(tx.nonce),
      },
    ]);
  });
  const repeated = host.confirm(signingRequests[0]);
  expect(host.current()?.request).toBe(signingRequests[0]);
  host.answer(host.current()!.id, false);
  await expect(repeated).resolves.toBe(false);
  expect(provider.pending).toBe(INITIAL_NONCE + 2);
  host.close();
  wallet.dispose();
}

async function swap_with_a_build_refuses_an_ended_quote_and_another_network() {
  {
    const { signer, storage, quote, params } = await setup();
    const build = await buildSwap(quote, params, ACCOUNT);
    vi.setSystemTime(quote.network!.expiresAt + 1);
    await stale(executeSwap(signer, quote, params, { storage, build }), 'expired');
    expect(signer.requests).toEqual([]);
    expect(storage.records.size).toBe(0);
  }
  {
    const { provider, signer, storage, quote, params } = await setup();
    const build = await buildSwap(quote, params, ACCOUNT);
    select(provider, 'memory://other-network');
    await stale(executeSwap(signer, quote, params, { storage, build }), 'network');
    expect(signer.requests).toEqual([]);
    expect(storage.records.size).toBe(0);
  }
  for (const changed of ['chain', 'provider', 'account'] as const) {
    const { provider, signer, storage, quote, params } = await setup();
    const build = await buildSwap(quote, params, ACCOUNT);
    let signing = signer;
    if (changed === 'chain') provider.chain = 126;
    if (changed === 'account') signer.account = ethers.ZeroAddress;
    if (changed === 'provider') {
      const other = new TableProvider();
      providers.push(other);
      signing = new RecordingSigner(other);
    }
    await stale(
      executeSwap(signing, quote, params, { storage, build }),
      changed === 'account' ? 'account' : 'network'
    );
    expect(signing.requests).toEqual([]);
    expect(storage.records.size).toBe(0);
  }
  for (const changed of ['expired', 'network'] as const) {
    const { provider, signer, storage, quote, params } = await setup();
    const build = await buildSwap(quote, params, ACCOUNT);
    signer.onWait = () => {
      if (changed === 'expired') vi.setSystemTime(quote.network!.expiresAt + 1);
      else select(provider, 'memory://changed-during-approval');
    };
    await stale(executeSwap(signer, quote, params, { storage, build }), changed, 1);
    expect(signer.requests).toEqual([build.transactions[0].transaction]);
    expect(operation(storage).state).toBe('prepared');
  }
}

async function swap_with_a_build_refuses_other_inputs_than_the_built_ones() {
  const { provider, signer, storage, quote, params } = await setup();
  const build = await buildSwap(quote, params, ACCOUNT);
  provider.reads.length = 0;
  await stale(
    executeSwap(signer, { ...quote, network: quoteNetwork(), amountOut: '2001' }, params, {
      storage,
      build,
    }),
    'inputs'
  );
  for (const other of [
    { ...params, slippageBps: 138 },
    { ...params, amountIn: '1001' },
    { ...params, tokenOut: TOKENS.WPAX9 },
    { ...params, deadline: build.params.deadline - 1 },
  ])
    await stale(executeSwap(signer, quote, other, { storage, build }), 'inputs');
  for (const untrusted of [
    { ...build },
    structuredClone(build),
    JSON.parse(
      JSON.stringify(build, (_key, value: unknown) =>
        typeof value === 'bigint' ? value.toString() : value
      )
    ) as SwapBuild,
    {
      account: ACCOUNT,
      chainId: 125,
      quote,
      params,
      minimumOut: build.minimumOut,
      transactions: build.transactions,
    } as SwapBuild,
  ])
    await stale(executeSwap(signer, quote, params, { storage, build: untrusted }), 'inputs');
  expect(provider.reads).toEqual([]);
  expect(signer.requests).toEqual([]);
  expect(storage.records.size).toBe(0);
  const originalSymbol = build.quote.tokenIn.symbol;
  quote.tokenIn.symbol = 'CHANGED';
  expect(build.quote.tokenIn.symbol).toBe(originalSymbol);
  await stale(executeSwap(signer, quote, params, { storage, build }), 'inputs');
  expect(provider.reads).toEqual([]);
}

async function swap_with_a_build_refuses_a_changed_need_for_an_approval() {
  for (const route of routes.filter((route) => route.spender)) {
    for (const [before, after] of [
      [0n, ethers.MaxUint256],
      [ethers.MaxUint256, 0n],
    ]) {
      const { provider, signer, storage, quote, params } = await setup(route, before);
      const build = await buildSwap(quote, params, ACCOUNT);
      provider.allowance = after;
      await stale(executeSwap(signer, quote, params, { storage, build }), 'state');
      expect(signer.requests).toEqual([]);
      expect(storage.records.size).toBe(0);
    }
  }
}

async function swap_with_a_build_refuses_a_moved_nonce() {
  {
    const { provider, signer, storage, quote, params } = await setup();
    const build = await buildSwap(quote, params, ACCOUNT);
    provider.pending++;
    await stale(executeSwap(signer, quote, params, { storage, build }), 'nonce');
    expect(signer.requests).toEqual([]);
    expect(storage.records.size).toBe(0);
  }
  {
    const { provider, signer, storage, quote, params } = await setup();
    const build = await buildSwap(quote, params, ACCOUNT);
    let approvalMined = false;
    signer.onWait = () => {
      approvalMined = true;
      provider.pending++;
    };
    await stale(executeSwap(signer, quote, params, { storage, build }), 'nonce', 1);
    expect(approvalMined).toBe(true);
    expect(signer.requests).toEqual([build.transactions[0].transaction]);
    expect(signer.waits).toHaveLength(1);
    expect(operation(storage).state).toBe('prepared');
  }
}

for (const proof of [
  swap_build_gives_what_the_execution_of_today_sends_on_every_route,
  swap_build_holds_an_approval_only_where_the_allowance_is_short,
  swap_build_writes_nothing_and_refuses_what_it_cannot_build,
  swap_with_a_build_sends_exactly_the_built_transactions,
  built_swap_is_signed_through_the_approval_host_without_a_prompt,
  swap_with_a_build_refuses_an_ended_quote_and_another_network,
  swap_with_a_build_refuses_other_inputs_than_the_built_ones,
  swap_with_a_build_refuses_a_changed_need_for_an_approval,
  swap_with_a_build_refuses_a_moved_nonce,
])
  test(proof.name, proof);
