// @vitest-environment jsdom
import { act, useEffect, useLayoutEffect, useMemo, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import * as workerThreads from 'node:worker_threads';
import { ethers } from 'ethers';
import { WalletInterface, type ConfirmRequest } from '@sidioralabs/paxeer-wallet';
import { ApprovalHost, useReviewedRequest } from '@/wallet/approval/ApprovalHost';
import { LocaleProvider } from '@/providers/LocaleProvider';
import { ShellProvider } from '@/widgets/shell/ShellProvider';
import { OPEN_CONFIG } from '@/widgets/shell/navigator';
import * as builders from '@/lib/swap/build';
import { NATIVE_PAX, type SwapToken } from '@/lib/swap/constants';
import { quoteNetwork, setSwapNetwork } from '@/lib/swap/network';
import { CONTRACTS, TOKENS, ERC20_ABI, SIDIORA_POOL_REGISTRY_ABI } from '@/lib/swap/sdk';
import type { SwapQuote } from '@/lib/swap/types';
import { SwapReviewSheet } from './SwapReviewSheet';
import { SwapSigningAdapter, type SwapRegister } from './swap-signing-adapter';
import { useJournaledSwapExecution } from './useSwapExecution';
import { publishSwapSession, readSwapSession, type SwapSession } from './swapSession';
import type { SwapApproval } from './useSwapQuoteSelection';

const ACCOUNT = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';
const FIRST: SwapToken = { ...TOKENS.SID, isLaunchpad: true };
const SECOND: SwapToken = { ...TOKENS.USID, isLaunchpad: true };
const INITIAL_NONCE = 7;
const erc20 = new ethers.Interface(ERC20_ABI);
const registry = new ethers.Interface(SIDIORA_POOL_REGISTRY_ABI);
class TableProvider extends ethers.AbstractProvider {
  chain = 125;
  allowance = 0n;
  pending = INITIAL_NONCE;
  readonly reads: string[] = [];
  readonly transactions = new Map<string, ethers.TransactionResponse>();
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
  override async getTransaction(hash: string) {
    return this.transactions.get(hash) ?? null;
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
    const response = new RecordedResponse(this.provider, receipt, tx, nonce, async (mined) => {
      this.waits.push(mined.hash);
      if (approval && mined.status === 1) {
        this.provider.allowance = erc20.decodeFunctionData('approve', String(tx.data))[1];
      }
      await this.onWait?.(mined);
    });
    this.provider.transactions.set(hash, response);
    return response;
  }
}

let root: Root;
let container: HTMLDivElement;
let provider: TableProvider;
let signer: RecordingSigner;
let selected: SwapApproval;
let managed = false;
let confirmRequest: (request: ConfirmRequest) => Promise<boolean>;
let cancelAll: () => void;
let wallet: WalletInterface;
let prompts = 0;
let observer: MutationObserver;
let gate: Promise<void> | null = null;
let releaseGate: (() => void) | null = null;
const builds: builders.SwapBuild[] = [];
const registrations: Array<{
  review: Parameters<SwapRegister>[0];
  options: Parameters<SwapRegister>[1];
  released: boolean;
}> = [];
const signingRequests: ConfirmRequest[] = [];
const getSigner = async () => {
  if (gate) await gate;
  return signer;
};
const isCurrent = () => true;

function Flow() {
  const register = useReviewedRequest();
  const adapter = useMemo(() => new SwapSigningAdapter(), []);
  const execution = useJournaledSwapExecution({
    account: ACCOUNT,
    chainId: 125,
    getSigner,
    isCurrent,
  });
  const [signing, setSigning] = useState(false);
  const approval = selected;
  useEffect(() => () => adapter.release(), [adapter, approval]);
  const recordedRegister: SwapRegister = (review, options) => {
    const record = { review, options, released: false };
    registrations.push(record);
    const release = register(review, options);
    return () => {
      record.released = true;
      release();
    };
  };
  const session: SwapSession = {
    approval,
    frozen: approval,
    execution,
    signing,
    refreezing: false,
    sessionSwap: true,
    leaving: false,
    online: true,
    rateInverted: false,
    paxPrice: 1,
    paxBalanceRaw: 10n ** 20n,
    payToken: approval.quote.tokenIn,
    quotes: {
      quotes: [approval.quote],
      bestQuote: approval.quote,
      quoting: false,
      quoteError: '',
      quoteExpiresAt: approval.expiresAt,
      quoteSecondsLeft: 30,
      refresh() {},
      clear() {},
      status: 'ready',
    },
    actions: {
      async confirm(build) {
        setSigning(true);
        try {
          await adapter.sign(execution, build, 10n ** 20n, managed ? undefined : recordedRegister);
        } finally {
          setSigning(false);
        }
      },
      cancel() {},
      finish() {},
      retry() {},
      refreshQuote() {},
      openInfo() {},
      toggleRate() {},
      markLeaving() {},
    },
  };
  useLayoutEffect(() => publishSwapSession(session));
  return <SwapReviewSheet />;
}

function tree() {
  return (
    <LocaleProvider>
      <ApprovalHost>
        {(confirm, cancel) => {
          confirmRequest = confirm;
          cancelAll = cancel;
          return (
            <ShellProvider interface="desktop" config={OPEN_CONFIG}>
              <Flow />
            </ShellProvider>
          );
        }}
      </ApprovalHost>
    </LocaleProvider>
  );
}

function approval(native = false, amount = '1000'): SwapApproval {
  const quote: SwapQuote = {
    protocol: 'pecor',
    protocolLabel: 'PECOR',
    tokenIn: native ? NATIVE_PAX : TOKENS.USDL,
    tokenOut: TOKENS.WETH,
    amountIn: amount,
    amountOut: '2000',
    amountOutDisplay: '0.002',
    fee: '0',
    feeBps: 0,
    priceImpact: 0,
    sufficient: true,
    network: quoteNetwork(),
  };
  return {
    identity: amount,
    quote,
    fromAmount: '0.001',
    slippageBps: 50,
    recipient: ACCOUNT,
    expiresAt: quote.network!.expiresAt,
  };
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  Object.defineProperty(navigator, 'locks', {
    configurable: true,
    value: Reflect.get(workerThreads, 'locks'),
  });
  localStorage.clear();
  sessionStorage.clear();
  window.history.replaceState(null, '', '/wallet/?screen=swap-review');
  document.documentElement.dataset.interface = 'desktop';
  provider = new TableProvider();
  signer = new RecordingSigner(provider);
  setSwapNetwork({
    chainId: 125,
    endpoint: 'memory://review',
    provider,
    indexerUrl: '/indexer',
    metadataUrl: '/metadata',
  });
  selected = approval();
  managed = false;
  prompts = 0;
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-05T07:00:00Z'));
  selected = approval();
  gate = null;
  releaseGate = null;
  builds.length = registrations.length = signingRequests.length = 0;
  const original = builders.buildSwap;
  vi.spyOn(builders, 'buildSwap').mockImplementation(async (...args) => {
    const build = await original(...args);
    builds.push(build);
    return build;
  });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  const seen = new WeakSet<Element>();
  observer = new MutationObserver(() => {
    for (const dialog of document.querySelectorAll('dialog')) {
      if (dialog.textContent?.includes('Approve request') && !seen.has(dialog)) {
        seen.add(dialog);
        prompts++;
      }
    }
  });
  observer.observe(document.body, { childList: true, subtree: true });
  wallet = new WalletInterface({
    async request({ method, params }) {
      if (method === 'eth_accounts' || method === 'eth_requestAccounts') return [ACCOUNT];
      if (method === 'eth_chainId') return '0x7d';
      if (method !== 'eth_sendTransaction' || !Array.isArray(params))
        throw new Error('Unexpected request');
      const request: ConfirmRequest = { method, params };
      signingRequests.push(request);
      if (!(await confirmRequest(request))) throw new Error('Transaction declined');
      return ethers.id(`signature-${signingRequests.length}`);
    },
    on() {},
    removeListener() {},
  });
  signer.beforeSend = async (tx) => {
    if (!managed)
      await wallet.sendTransaction({
        to: String(tx.to) as `0x${string}`,
        data: String(tx.data) as `0x${string}`,
        value: BigInt(tx.value ?? 0),
        chainId: Number(tx.chainId),
        nonce: tx.nonce!,
      });
  };
});

afterEach(async () => {
  cancelAll?.();
  releaseGate?.();
  await act(async () => root.unmount());
  observer.disconnect();
  container.remove();
  publishSwapSession(null);
  wallet.dispose();
  provider.destroy();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

async function until(check: () => boolean) {
  await expect
    .poll(
      async () => {
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 5));
        });
        return check();
      },
      { timeout: 4000 }
    )
    .toBe(true);
}
function button() {
  return document.getElementById('swap-confirm-button') as HTMLButtonElement;
}
async function mount() {
  await act(async () => root.render(tree()));
  await until(() => !!button() && !button().disabled);
}
async function press() {
  await act(async () => button().click());
}
async function completed(count: number) {
  await until(() => signer.requests.length === count && !readSwapSession()?.signing);
  expect(prompts).toBe(0);
  expect(registrations.every((entry) => entry.released)).toBe(true);
}
function assertRequests(build: builders.SwapBuild) {
  expect(signer.requests).toEqual(build.transactions.map(({ transaction }) => transaction));
  expect(signingRequests.map((request) => request.params)).toEqual(
    build.transactions.map(({ transaction }) => [
      {
        from: ACCOUNT,
        to: transaction.to,
        data: transaction.data,
        value: ethers.toQuantity(transaction.value),
        chainId: '0x7d',
        nonce: ethers.toQuantity(transaction.nonce),
      },
    ])
  );
}
function requestOf(build: builders.SwapBuild): ConfirmRequest {
  const transaction = build.transactions[0].transaction;
  return {
    method: 'eth_sendTransaction',
    params: [
      {
        from: ACCOUNT,
        to: transaction.to,
        data: transaction.data,
        value: ethers.toQuantity(transaction.value),
        chainId: '0x7d',
        nonce: ethers.toQuantity(transaction.nonce),
      },
    ],
  };
}
async function expectPrompt(request: ConfirmRequest) {
  let pending!: Promise<boolean>;
  await act(async () => {
    pending = confirmRequest(request);
  });
  await until(() => prompts > 0);
  await act(async () => cancelAll());
  await expect(pending).resolves.toBe(false);
}

test('reviewed_swap_of_a_wallet_that_holds_its_key_meets_no_prompt', async () => {
  selected = approval(true);
  await mount();
  const build = builds.at(-1)!;
  await press();
  await completed(1);
  assertRequests(build);
});

test('reviewed_swap_with_an_approval_meets_no_prompt_for_either_transaction', async () => {
  await mount();
  const build = builds.at(-1)!;
  expect(build.transactions.map((entry) => entry.kind)).toEqual(['approval', 'swap']);
  await press();
  await completed(2);
  assertRequests(build);
});

test('swap_review_registers_exactly_the_transactions_of_its_build', async () => {
  await mount();
  const build = builds.at(-1)!;
  expect(registrations).toEqual([]);
  expect(container.textContent).toContain(build.transactions[0].transaction.to);
  await press();
  await completed(2);
  expect(registrations.map((entry) => entry.review)).toEqual(builders.swapReviews(build));
  assertRequests(build);
});

test('swap_review_gives_the_end_of_its_quote_to_its_registrations', async () => {
  await mount();
  const build = builds.at(-1)!;
  gate = new Promise((resolve) => {
    releaseGate = resolve;
  });
  await press();
  expect(registrations.map((entry) => entry.options)).toEqual(
    build.transactions.map(() => ({ until: build.quote.network!.expiresAt }))
  );
  expect(registrations.every((entry) => !entry.released)).toBe(true);
  vi.setSystemTime(build.quote.network!.expiresAt);
  await expectPrompt(requestOf(build));
});

test('changed_quote_gives_a_new_build_and_releases_the_old_registrations', async () => {
  await mount();
  const old = builds.at(-1)!;
  gate = new Promise((resolve) => {
    releaseGate = resolve;
  });
  await press();
  expect(registrations.every((entry) => !entry.released)).toBe(true);
  selected = approval(false, '3000');
  await act(async () => root.render(tree()));
  await until(() => builds.some((build) => build.quote.amountIn === '3000'));
  expect(registrations.every((entry) => entry.released)).toBe(true);
  await act(async () => releaseGate!());
  gate = null;
  await until(() => !readSwapSession()?.signing && !button().disabled);
  expect(signer.requests).toEqual([]);
  expect(builds.at(-1)).not.toBe(old);
  const next = builds.at(-1)!;
  await press();
  await completed(2);
  assertRequests(next);
});

test('stale_swap_build_signs_nothing_and_opens_a_fresh_review', async () => {
  await mount();
  const old = builds.at(-1)!;
  provider.pending++;
  await press();
  await until(() => builds.length === 2 && !button().disabled);
  expect(signer.requests).toEqual([]);
  expect(registrations.every((entry) => entry.released)).toBe(true);
  expect(container.textContent).toContain('Review the updated transaction');
  expect(builds.at(-1)!.transactions[0].transaction.nonce).toBe(INITIAL_NONCE + 1);
  await expectPrompt(requestOf(old));
});

test('managed_wallet_takes_the_swap_build_and_is_not_led_to_the_host', async () => {
  managed = true;
  selected = approval(true);
  await mount();
  const build = builds.at(-1)!;
  await press();
  await completed(1);
  expect(registrations).toEqual([]);
  expect(signingRequests).toEqual([]);
  expect(signer.requests[0]).toEqual(build.transactions[0].transaction);
});

test('swap_journal_keeps_the_nonce_of_the_build', async () => {
  await mount();
  const build = builds.at(-1)!;
  await press();
  await completed(2);
  const intent = readSwapSession()!.execution.intent!;
  expect(intent.transactions.map((entry) => entry.nonce)).toEqual(
    build.transactions.map((entry) => entry.transaction.nonce)
  );
  expect(intent.transactions.map((entry) => entry.receipt?.status)).toEqual([1, 1]);
});
