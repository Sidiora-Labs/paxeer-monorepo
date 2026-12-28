// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { createWalletClient, custom, defineChain, type PublicClient, type WalletClient, maxUint256, zeroAddress, zeroHash, type Hex } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { PaxeerWallet } from '@/core/wallet-sdk/embedded_sdk/embedded/sdk';
import { createPaxeerEIP1193Provider } from '@/core/wallet-sdk/embedded_sdk/embedded/eip1193';
import { SpendProvider } from '@/ui/providers/spend-limits';
import { ChainTradeProvider, productionTradeDeployment as deployment, TradeExecutionProvider } from './transaction-controls/providers';
import { ChainLaunchAdapter } from '../create-chain/chain-adapters';
import { ChainCreationAdapter, creationNotSent } from '../create/creation-adapters';
import { verifyCost } from '../create/creation-domain';
import { plainLaunchError } from '../create/launch-copy';
import { AgentTransferForm } from '../agents/agent-forms';
import { PaxeerWalletError } from '@/core/wallet-sdk/embedded_sdk/embedded/sdk/types';
import SwapPanel, { pendingSwaps } from '../swap/swap-panel';
import TransferPanel from '../funding/transfer-panel';
import { QuickTradeCard } from '../terminal/right-rail/quick-trade-card';
import { defaultPresets } from '../terminal/presets-store';
import TradePanel from './trade-panel';
import { lostTrade, orderNotSent, unclearTrade } from './trade-copy';

let signer = privateKeyToAccount(generatePrivateKey());
let address = signer.address;
let chainId = 125;
let answer: (() => Promise<Response>) | undefined;
let releaseAnswer: (() => void) | undefined;
let answerSignal: AbortSignal | null | undefined;
let codeFailure = false;
let watchSwap = false;
const swapHashes = vi.fn();
const pool = '0x2222222222222222222222222222222222222222';
const sessions = { assertCurrent: () => {}, capture: () => ({ account: address, chainId: 125, sessionEpoch: 1, signal: new AbortController().signal }) };
const transferWallet = {
  sendTransaction: (from: Hex, tx: object) => provider.request({ method: 'eth_sendTransaction', params: [{ from, ...tx }] }),
};
const authority = {};
let allowance: bigint;
const statuses: string[] = [];
let receiptWait: (() => Promise<void>) | undefined;
let grant: { data: Hex; to: Hex } | undefined;
let orders: number;
const client = {
  transport: {}, getChainId: async () => 125, getBytecode: async () => '0x01',
  estimateGas: async () => 21000n, getGasPrice: async () => 1n, getBalance: async () => maxUint256,
  getBlock: async () => ({ hash: zeroHash }),
  scope: () => client,
  getBlockNumber: async () => 42n,
  readContract: async ({ functionName }: { functionName: string }) => functionName === 'homeChainOf' ? 0n : functionName === 'decimals' ? 6 : functionName === 'allowance' ? allowance : maxUint256,
};
const wallet = { account: { address }, chain: { id: 125 }, request: (args: Parameters<typeof provider.request>[0]): Promise<unknown> => {
  if (args.method === 'wallet_getCallsStatus') statuses.push((args.params as string[])[0]);
  return provider.request(args);
} };
vi.mock('wagmi', async original => ({
  ...await original<typeof import('wagmi')>(),
  useAccount: () => ({ address, isConnected: true, chainId }),
  useWalletClient: () => ({ data: wallet }), usePublicClient: () => client, useSwitchChain: () => ({}),
}));
vi.mock('@/core/wallet-sdk/runtime', () => ({ useWalletRuntime: () => ({ sessions, session: { sessionEpoch: 1, chainId: 125, account: address }, authority, publicClient: client, wallet: transferWallet,
  assets: [{ kind: 'erc20', symbol: 'USDL', decimals: 6, chainId: 125, address: deployment.usdl }] }) }));
vi.mock('@/widgets/pnl/use-card-minter', () => ({ useCardMinter: () => ({ state: { kind: 'idle' } }) }));
vi.mock('@/core/rpc', () => ({ getPaxeerRpcUrl: () => '/rpc' }));
vi.mock('@/core/market/use-pool-snapshot', () => ({ usePoolSnapshot: () => ({ status: 'success',
  data: { pool: { tokenAddress: pool }, token: { symbol: 'EMBR', decimals: 6, decimalsQuality: 'verified' }, stats: null },
}) }));
vi.mock('@/hooks/market/use-token-metadata', () => ({ useTokenMetadata: () => ({ data: null }) }));

vi.mock('@/core/wallet-sdk/backend', () => ({
  checkedCommittedHead: async () => ({ number: 42n, hash: zeroHash }),
  WalletTransferHistoryV2: class { resume() {} close() {} },
}));
const tokens = [
  { tokenAddress: '0x3333333333333333333333333333333333333333', poolAddress: pool, name: 'Test A', symbol: 'SID', price: 2, marketCap: null },
  { tokenAddress: '0x4444444444444444444444444444444444444444', poolAddress: '0x5555555555555555555555555555555555555555', name: 'Test B', symbol: 'B', price: 1, marketCap: null },
];
vi.mock('@/core/market/operations', () => ({ useOperations: () => authority }));
vi.mock('../swap/swap-token-source', async original => ({
  ...await original<typeof import('../swap/swap-token-source')>(),
  useSwapTokenList: () => ({ tokens, loading: false }),
}));
vi.mock('@/hooks/tx/use-optimistic-receipt', () => ({ useOptimisticReceipt: (hash?: Hex) => {
  swapHashes(hash);
  return { isPending: watchSwap && !!hash };
} }));
vi.mock('@/core/network/contracts', async original => {
  const answer = (data: unknown) => ({ data, refetch: vi.fn(), isSuccess: true, dataUpdatedAt: Date.now() });
  return {
    ...await original<typeof import('@/core/network/contracts')>(),
    useReadErc20Decimals: () => answer(6),
    useReadErc20Allowance: () => answer(allowance),
    useReadErc20Balance: () => answer(90000000000n),
    useReadQuoterQuoteMultihop: () => answer([1000000n, 1000000n, 0n, 0n, 1n, 1n, 2n, pool, tokens[1].poolAddress]),
  };
});

const refusals = [
  [403, { error: 'spend_tx_limit', message: 'One payment can be up to 1,000 dollars.', limit_usd: '1000.00', amount_usd: '1500.00', free_today_usd: '8200.00' }, 'One payment can be up to 1,000 dollars. You can still use 8,200 dollars today.'],
  [403, { error: 'spend_daily_limit', message: 'Your limit is 10,000 dollars in 24 hours.', limit_usd: '10000.00', amount_usd: '900.00', free_today_usd: '120.00' }, 'Your limit is 10,000 dollars in 24 hours. 120 dollars are free now.'],
  [503, { error: 'spend_price_unavailable', message: 'The price of SID cannot be read right now. Please try again in a minute.' }, 'price of SID'],
  [422, { error: 'spend_unreadable', message: 'This payment cannot be read safely, so it was not signed.' }, 'It was not signed.'],
] as const;
const limits = { applies: true, per_tx_usd: '1000.00', daily_usd: '10000.00', used_today_usd: '1800.00', free_today_usd: '8200.00', confirm: 'none' };
let root: Root;
let sdk: PaxeerWallet;
let provider: ReturnType<typeof createPaxeerEIP1193Provider>;
let auth: Parameters<PaxeerWallet['onAuthStateChange']>[0];
let refusal: typeof refusals[number] | undefined;
let confirm: 'none' | 'email';
let confirmed: () => Response | undefined;
let before: () => Response;
let requests: { path: string; body: string }[];
const reads = vi.fn();
const result = { address, chain_id: 125, tx_hash: zeroHash, receipt: { txHash: zeroHash, rung: 'committed' } };

async function play(url: string, init: RequestInit) {
  const path = url.split('/').at(-1)!;
  if (path === 'me') return Response.json({ wallet: { address, chain_id: 125 }, chain: { id: 125 } });
  if (path === 'spend-limits') return before();
  const body = String(init.body);
  requests.push({ path, body });
  if (path === 'spend-confirmations' && codeFailure) return Response.json({ error: 'confirmation_unavailable' }, { status: 503 });
  if (path === 'spend-confirmations') return Response.json({
    id: 'payment', expires_at: new Date(Date.now() + 600000).toISOString(), sent_to: 'a***@p***.com', attempts: 5, summary: {},
  }, { status: 201 });
  const request = JSON.parse(body);
  if (request.tx?.data?.startsWith('0x095ea7b3')) {
    grant = request.tx;
    allowance = maxUint256;
    return Response.json({ ...result, address });
  }
  if (answer && !request.confirmation) {
    answerSignal = init.signal;
    return answer();
  }
  if (request.confirmation) {
    const error = confirmed();
    if (error) return error;
  } else if (refusal) {
    return Response.json({ ...refusal[1], request_id: 'test', ...(refusal[0] === 403 ? { confirm } : {}) }, { status: refusal[0] });
  }
  if (path === 'sign-typed-data') return Response.json({ address, signature: await signer.signTypedData(request.typedData) });
  if (path === 'sign') return Response.json({ address, chain_id: 125, signed_tx: await signer.signTransaction({
    chainId: 125, type: 'eip1559', to: pool, gas: 21000n, nonce: 0, maxFeePerGas: 1n, maxPriorityFeePerGas: 1n,
  }) });
  orders++;
  return Response.json({ ...result, address });
}

beforeEach(() => {
  vi.useFakeTimers();
  signer = privateKeyToAccount(generatePrivateKey());
  address = signer.address;
  wallet.account.address = address;
  chainId = 125;
  answer = undefined;
  answerSignal = undefined;
  codeFailure = false;
  watchSwap = false;
  swapHashes.mockClear();
  document.documentElement.style.setProperty('--sl-space-2', '8px');
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  allowance = maxUint256;
  grant = undefined;
  orders = 0;
  receiptWait = undefined;
  statuses.length = 0;
  requests = [];
  reads.mockClear();
  before = () => Response.json({}, { status: 404 });
  refusal = refusals[0];
  confirm = 'none';
  confirmed = () => undefined;
  sdk = Object.assign(Object.create(PaxeerWallet.prototype), {
    apiUrl: 'http://127.0.0.1', fetchImpl: play,
    onAuthStateChange: (listener: typeof auth) => { auth = listener; return () => {}; },
    getSession: async () => ({ user: { id: 'test' }, access_token: 'test' }),
  });
  provider = createPaxeerEIP1193Provider({ wallet: sdk, chainId: 125, rpcUrl: '/rpc', fetchImpl: async (_, init) => {
    const { method, params } = JSON.parse(String(init?.body));
    if (method === 'eth_getTransactionReceipt') await receiptWait?.();
    const rpc: Record<string, unknown> = {
      eth_getTransactionReceipt: { transactionHash: params?.[0], blockHash: zeroHash, blockNumber: '0x1', status: '0x1' },
      eth_getTransactionByHash: { hash: zeroHash, chainId: '0x7d', from: address, to: grant?.to, input: grant?.data },
      eth_getBlockByNumber: { hash: zeroHash },
      eth_call: '0x' + maxUint256.toString(16),
    };
    return Response.json({ result: rpc[method] ?? null });
  } });
  const proto = ChainTradeProvider.prototype;
  const info = { token: pool as Hex, decimals: 6, usdlDecimals: 6, opticalRevision: 'none',
    actionGas: 100000n, nextGas: 0n, blockNumber: 42n, poolId: zeroHash, optical: zeroAddress,
    restrictions: [], allowance: maxUint256, balance: maxUint256, output: 0n, fee: 0n, impact: 0n };
  vi.spyOn(proto, 'inspectPool').mockResolvedValue(info);
  vi.spyOn(proto, 'checkOrder').mockResolvedValue(info);
  vi.spyOn(proto, 'prepareSlots').mockImplementation(() => {});
  vi.spyOn(proto, 'readQuote').mockImplementation(async context => {
    reads();
    return { context, quoteId: String(Date.now()), blockHeight: 42n, quotedAt: Date.now(),
      expiresAt: Date.now() + 30000, outputRaw: 2000000n, feeComponents: [1n], impactBps: 5 };
  });
  vi.spyOn(proto, 'reviewBalances').mockResolvedValue({ height: 42n, usdl: maxUint256, token: maxUint256, combined: true });
  vi.spyOn(proto, 'readBalance').mockResolvedValue(maxUint256);
  vi.spyOn(proto, 'readReceipt').mockImplementation(() => new Promise(() => {}));
  root = createRoot(document.body.appendChild(document.createElement('div')));
});
afterEach(async () => {
  await act(async () => root.unmount());
  provider.destroy();
  releaseAnswer?.();
  releaseAnswer = undefined;
  await tick();
  pendingSwaps.clear();
  localStorage.clear();
  sessionStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const tick = async (ms = 10) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };
const action = () => document.querySelector<HTMLButtonElement>('[data-trade-piece="action"]')!;
const input = () => document.querySelector<HTMLInputElement>('form[aria-label="Trade"] input')!;
const dialog = () => document.querySelector('dialog');
async function click(label: string) {
  const button = Array.from(document.querySelectorAll('button')).find(b => b.textContent === label);
  expect(button, document.body.textContent ?? '').toBeTruthy();
  await act(async () => button!.click());
  await tick();
}
async function enter(target: HTMLInputElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(target, value);
    target.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await tick();
}
async function render(panel: React.ReactNode) {
  await act(async () => root.render(<QueryClientProvider client={new QueryClient()}>
    <TradeExecutionProvider deployment={deployment}><SpendProvider wallet={sdk} scope={address + chainId}>
      {panel}
    </SpendProvider></TradeExecutionProvider>
  </QueryClientProvider>));
  await tick();
}
async function mount(sell = false) {
  await render(<TradePanel poolAddress={pool} />);
  if (sell) await click('Sell');
  await enter(input(), '1500');
  await tick(300);
}
async function buy() {
  expect(action().disabled, document.body.textContent ?? '').toBe(false);
  await act(async () => action().click());
  await tick();
}
async function code() {
  await enter(document.querySelector('#payment-code')!, '123456');
  await click('Confirm payment');
}

test.each(refusals)('buy refuses %i %j once', async (_, details, copy) => {
  refusal = refusals.find(row => row[1] === details);
  await mount();
  await buy();
  expect(dialog()?.textContent).toContain(copy);
  expect(document.body.textContent).not.toContain(unclearTrade);
  expect(document.querySelector('#payment-code')).toBeNull();
  expect(input().value).toBe('1500');
  expect(requests).toHaveLength(1);
  expect(action().disabled).toBe(false);
  await click('Cancel');
  refusal = undefined;
  await buy();
  expect(requests).toHaveLength(2);
});
test('preflight is silent below limits, updates the actual field and refreshes after payment', async () => {
  before = vi.fn(() => Response.json(limits));
  await mount();
  await click('Set to 1,000');
  expect(input().value).toBe('1000');
  expect(document.body.textContent).not.toContain('One payment');
  refusal = undefined;
  await buy();
  expect(before).toHaveBeenCalledTimes(2);
});
test('daily headroom is lower than one payment', async () => {
  before = () => Response.json({ ...limits, free_today_usd: '120.00' });
  await mount();
  expect(document.body.textContent).toContain(refusals[1][2]);
  await click('Set to 120');
  expect(input().value).toBe('120');
});
test.each([false, true])('404 leaves the normal buy or sell alone (sell=%s)', async sell => {
  refusal = undefined;
  await mount(sell);
  expect(document.body.textContent).not.toContain('One payment');
  await buy();
  expect(requests).toHaveLength(1);
  expect(dialog()).toBeNull();
});
test('the original buy, minimum, fees and deadline survive code entry without price reads', async () => {
  confirm = 'email';
  await mount();
  await buy();
  await click('Confirm by e-mail');
  expect(dialog()?.textContent).toContain('a***@p***.com');
  const count = reads.mock.calls.length;
  await tick(61000);
  expect(reads).toHaveBeenCalledTimes(count);
  await code();
  expect(dialog()).toBeNull();
  expect(requests[1].body).toBe(requests[0].body);
  expect(requests[2].body).toBe(requests[0].body.slice(0, -1) + ',"confirmation":{"id":"payment","code":"123456"}}');
});
test('a missing answer after the code stays uncertain and is never sent again', async () => {
  confirm = 'email';
  confirmed = () => { throw new DOMException('Timeout', 'TimeoutError'); };
  await mount();
  await buy();
  await click('Confirm by e-mail');
  await code();
  await tick(5000);
  expect(document.body.textContent).toContain(lostTrade);
  expect(requests).toHaveLength(3);
});
test.each(['confirmation_wrong','confirmation_expired','confirmation_used','confirmation_mismatch','confirmation_unavailable',
  'confirmation_mail_failed','confirmation_rate_limited','confirmation_no_address','confirmation_address_new'])('%s offers a next step', async error => {
  confirm = 'email';
  let left = 2;
  confirmed = () => Response.json({ error, attempts_left: --left, available_at: new Date().toISOString() },
    { status: error === 'confirmation_rate_limited' ? 429 : 403, headers: { 'Retry-After': '3' } });
  await mount();
  await buy();
  await click('Confirm by e-mail');
  await code();
  expect(dialog()?.querySelector('[role="alert"]')?.textContent).toBeTruthy();
  expect(dialog()?.textContent).not.toContain(error);
  if (error === 'confirmation_wrong') {
    expect(dialog()?.textContent).toContain('1 try left');
    await code();
    expect(dialog()?.textContent).toContain('No tries left');
    expect(document.querySelector('#payment-code')).toBeNull();
  }
  if (error === 'confirmation_rate_limited') {
    expect(dialog()?.textContent).toContain('Try again in 3s');
    await tick(3000);
    await click('Send a new code');
    expect(requests.at(-1)?.path).toBe('spend-confirmations');
  }
  await click('Cancel');
  expect(action().disabled).toBe(false);
});
test.each(['expired', 'sign-out', 'new account', 'navigation'])('%s fences a pending code', async reason => {
  confirm = 'email';
  await mount();
  await buy();
  await click('Confirm by e-mail');
  if (reason === 'expired') {
    await tick(361000);
    expect(dialog()?.textContent).toContain('This price expired');
    await click('Start again');
  } else await act(async () => {
    if (reason === 'navigation') window.dispatchEvent(new Event('pagehide'));
    else if (reason === 'sign-out') auth('SIGNED_OUT', null);
    else auth('SIGNED_IN', { user: { id: 'other' } } as never);
  });
  expect(dialog()).toBeNull();
  expect(requests).toHaveLength(2);
});
test.each(['eth_signTransaction','eth_signTypedData_v4'])('%s reuses the exact signing object', async method => {
  confirm = 'email';
  await mount();
  const typed = method === 'eth_signTypedData_v4';
  const params = typed ? [address, { domain: { name: 'Test', chainId: 125 }, types: { Note: [{ name: 'amount', type: 'string' }] },
    primaryType: 'Note', message: { amount: '1500' } }] : [{ from: address, to: pool, chainId: '0x7d' }];
  let pending!: Promise<unknown>;
  await act(async () => { pending = provider.request({ method, params }); });
  await click('Confirm by e-mail');
  await code();
  await expect(pending).resolves.toMatch(/^0x/);
  expect(requests[1].body).toBe(requests[0].body.replace('"typedData"', '"typed_data"'));
  expect(requests[2].body).toBe(requests[0].body.slice(0, -1) + ',"confirmation":{"id":"payment","code":"123456"}}');
});
test('chain creation refuses without saving a pending submission or offering an amount field', async () => {
  await render(null);
  const chain = defineChain({ id: 125, name: 'Paxeer', nativeCurrency: { name: 'PAX', symbol: 'PAX', decimals: 18 },
    rpcUrls: { default: { http: ['http://127.0.0.1'] } } });
  const adapter = new ChainLaunchAdapter({
    ...client, chain, estimateContractGas: async () => 21000n,
    readContract: async ({ functionName }: {functionName: string}) => functionName === 'params'
      ? [address, 23000000000000000000n, 2000000000000000000n, 500000n, 4000000n, 10000000n, 100] : 0,
  } as unknown as PublicClient, createWalletClient({ chain, transport: custom(provider, { retryCount: 0 }) }) as WalletClient,
  () => ({ creator: address, chainId: 125, epoch: 1 }));
  for (refusal of refusals) {
    const previous = requests.length;
    const progress = vi.fn();
    await act(async () => {
      await expect(adapter.launch({ draftId: 'chain-demo', version: 2, creator: address, chainId: 125, name: 'demo',
        tokenName: 'Demo Token', tokenSymbol: 'DMT', feeStrategy: 2,
        tier: 'starter', feeShareBps: 100, updatedAt: Date.now() }, progress)).rejects.toThrow();
    });
    expect(dialog()?.textContent).toContain(refusal[2]);
    expect(progress.mock.calls).toEqual([['create']]);
    expect(requests).toHaveLength(previous + 1);
    expect(dialog()?.textContent).not.toContain('Set to');
    await click('Cancel');
  }
});

test('withdrawal review stays editable after every refusal', async () => {
  await render(<TransferPanel />);
  const amount = document.querySelector<HTMLInputElement>('#transfer-amount')!;
  await enter(document.querySelector('#transfer-recipient')!, pool);
  await enter(amount, '1500');
  for (refusal of refusals) {
    const previous = requests.length;
    await click('Review');
    await click('Approve transfer in wallet');
    expect(dialog()?.textContent).toContain(refusal[2]);
    expect(amount.value).toBe('1500');
    expect(requests).toHaveLength(previous + 1);
    await click('Cancel');
    expect(amount.disabled).toBe(false);
  }
});

test('swap keeps the entered amount and converts the allowed dollars back to coins', async () => {
  before = () => Response.json(limits);
  const amount = await mountSwap();
  expect(document.body.textContent).toContain(refusals[0][2]);
  for (refusal of refusals) {
    const previous = requests.length;
    const button = document.querySelector<HTMLButtonElement>('[data-swap-action]')!;
    expect(button.disabled, button.textContent ?? '').toBe(false);
    await act(async () => button.click());
    expect(dialog()?.textContent).toContain(refusal[2]);
    expect(amount.value).toBe('750');
    expect(requests).toHaveLength(previous + 1);
    await click('Cancel');
    expect(button.disabled).toBe(false);
  }
  await click('Set to 1,000');
  expect(amount.value).toBe('500');
});

test('the preflight e-mail action asks only once and Set to closes the challenge', async () => {
  confirm = 'email';
  before = () => Response.json({ ...limits, confirm });
  await mount();
  await click('Confirm by e-mail');
  expect(requests.map(r => r.path)).toEqual(['spend-confirmations']);
  expect(document.activeElement?.id).toBe('payment-code');
  await act(async () => Array.from(dialog()!.querySelectorAll('button')).find(button => button.textContent === 'Set to 1,000')!.click());
  await tick();
  expect(input().value).toBe('1000');
  expect(dialog()).toBeNull();
  expect(requests).toHaveLength(1);
});

test('an exempt account has no limit line and no additional controls', async () => {
  before = () => Response.json({ ...limits, applies: false, confirm: 'email' });
  await mount();
  expect(document.body.textContent).not.toContain('Set to');
  expect(document.body.textContent).not.toContain('Confirm by e-mail');
});

async function mountSwap() {
  await render(<SwapPanel />);
  for (const i of [0, 1]) {
    await act(async () => document.querySelectorAll<HTMLButtonElement>('[data-coin-chip]')[i].click());
    await act(async () => Array.from(document.querySelectorAll<HTMLButtonElement>('[data-coin-row]')).find(b => b.textContent?.includes(tokens[i].name))!.click());
  }
  const amount = document.querySelector<HTMLInputElement>('[aria-label="You pay amount"]')!;
  await enter(amount, '750');
  await tick(300);
  return amount;
}

test.each([
  ['swap', 'cancel'], ['buy', 'cancel'], ['swap', 'timeout'], ['buy', 'timeout'],
  ['swap', 'sign-out'], ['buy', 'account change'], ['buy', 'expiry'],
])('%s holds the same sequential payment through code entry and %s', async (panel, outcome) => {
  allowance = 0n;
  confirm = 'email';
  const swap = panel === 'swap';
  if (swap) await mountSwap();
  else await mount();
  const button = () => swap ? document.querySelector<HTMLButtonElement>('[data-swap-action]')! : action();
  const press = async () => {
    await act(async () => button().click());
    await tick();
  };
  const key = (swap ? 'incipio:swap:1:125:' : 'sidiora:pending:1:125:') + address.toLowerCase() + (swap ? '' : ':batch');
  await press();
  expect(grant, document.body.textContent!).toBeDefined();
  await click('Confirm by e-mail');
  const id = statuses[0];
  expect(id).toMatch(/^paxeer-/);
  const saved = localStorage.getItem(key);
  expect(JSON.parse(saved!)).toMatchObject({ id, sequential: true });
  await tick(6000);
  expect(dialog()?.textContent).toContain('Code sent');
  expect(document.body.textContent).not.toMatch(/may have gone through|Check status|Nothing was sent/);
  expect(button().disabled).toBe(true);
  expect(statuses).toEqual([id]);
  expect(requests.map(row => row.path)).toEqual(['send', 'send', 'spend-confirmations']);
  if (outcome !== 'timeout') {
    if (outcome === 'expiry') {
      await tick(361000);
      await click('Start again');
    } else if (outcome === 'cancel') await click('Cancel');
    else {
      await act(async () => {
        if (outcome === 'sign-out') auth('SIGNED_OUT', null);
        else auth('SIGNED_IN', { user: { id: 'other' } } as never);
      });
      await tick();
    }
    expect(dialog()).toBeNull();
    expect(document.body.textContent).not.toMatch(/may have gone through|Check status/);
    expect(document.body.textContent).toContain(orderNotSent);
    expect(document.body.textContent).not.toContain('Nothing was sent.');
    expect(orders).toBe(0);
    expect(localStorage.getItem(key)).toBeNull();
    expect(sessionStorage.length).toBe(0);
    expect(pendingSwaps.size).toBe(0);
    refusal = undefined;
    expect(button().disabled, document.body.textContent!).toBe(false);
    await press();
    expect(requests).toHaveLength(4);
    expect(requests[3].path).toBe('send');
    expect(JSON.parse(requests[3].body).tx.data).not.toMatch(/^0x095ea7b3/);
  } else {
    confirmed = () => { throw new DOMException('Timeout', 'TimeoutError'); };
    await code();
    await tick(12000);
    expect(dialog()).toBeNull();
    expect(document.body.textContent).toContain(unclearTrade);
    expect(localStorage.getItem(key)).toBe(saved);
    expect(button().disabled).toBe(true);
    const beforeCheck = statuses.length;
    await click('Check status');
    expect(statuses.length).toBeGreaterThan(beforeCheck);
    expect(new Set(statuses)).toEqual(new Set([id]));
    await tick(12000);
    await press();
    expect(localStorage.getItem(key)).toBe(saved);
    expect(requests).toHaveLength(4);
    expect(JSON.parse(requests[3].body).confirmation.id).toBe('payment');
  }
});

test('agent funding scales the refused native amount and never offers a code or limits sweeps', async () => {
  before = () => Response.json({ ...limits, confirm: 'email' });
  const props = { balances: { native: maxUint256, quote: maxUint256, quoteDecimals: 6 }, owner: address,
    busy: false, onSend: vi.fn(), refusal: { asset: 'native' as const, input: '750',
      error: new PaxeerWalletError('Limit reached.', 'spend_tx_limit', 403, { ...refusals[0][1], confirm: 'email' }) } };
  await render(<><AgentTransferForm {...props} kind="fund" /><AgentTransferForm {...props} kind="sweep" /></>);
  const amount = document.querySelector<HTMLInputElement>('#agent-fund-amount')!;
  await enter(amount, '750');
  await enter(document.querySelector('#agent-sweep-amount')!, '750');
  expect(document.body.textContent?.match(/Set to 1,000/g)).toHaveLength(1);
  expect(document.body.textContent).not.toContain('Confirm by e-mail');
  await click('Set to 1,000');
  expect(amount.value).toBe('500');
  expect(dialog()).toBeNull();
  expect(props.onSend).not.toHaveBeenCalled();
});

type Panel = 'buy' | 'quick' | 'swap' | 'sell';
const paths = () => requests.map(row => row.path);
const free = (value: number) => Response.json({ ...limits, confirm: 'email', free_today_usd: String(value) });
const main = (panel: Panel) => panel === 'swap' ? document.querySelector<HTMLButtonElement>('[data-swap-action]')! : action();
async function openPanel(panel: Panel) {
  if (panel === 'swap') {
    await enter(await mountSwap(), '100');
  } else {
    await render(panel === 'quick'
      ? <QuickTradeCard poolAddress={pool} preset={defaultPresets().presets[1]} onSlippageChange={() => {}} />
      : <TradePanel poolAddress={pool} />);
    if (panel === 'sell') await click('Sell');
    await enter(document.querySelector<HTMLInputElement>('form input')!, '200');
  }
  await tick(300);
}
async function twice(target: string | HTMLButtonElement) {
  const button = typeof target === 'string'
    ? Array.from((dialog() ?? document).querySelectorAll('button')).find(b => b.textContent === target)
    : target;
  expect(button?.disabled, document.body.textContent!).toBe(false);
  await act(async () => { button!.click(); button!.click(); });
  await tick();
}
async function review(panel: Panel, room = 300) {
  before = () => free(100);
  refusal = undefined;
  await openPanel(panel);
  before = () => free(room);
  await twice('Confirm by e-mail');
  expect(grant).toBeUndefined();
  expect(paths()).toEqual(room >= 200 ? [] : ['spend-confirmations']);
  expect(dialog()?.textContent).toContain('200 dollars');
  expect(dialog()?.textContent?.toLowerCase()).toContain(deployment.router.toLowerCase());
}
async function payCode() {
  await enter(document.querySelector('#payment-code')!, '123456');
  await twice('Confirm payment');
  const payment = JSON.parse(requests.at(-2)!.body);
  expect(JSON.parse(requests.at(-1)!.body)).toEqual({ ...payment, confirmation: { id: 'payment', code: '123456' } });
}

// Exercise the wizard's actual approval + create-and-buy submission and error renderer.
async function prepareLaunch() {
  await render(null);
  const scope = { creator: address, chainId: 125, epoch: 1 };
  const network = { ...deployment, chainId: 125, usdlSpender: deployment.spender, poolRegistry: deployment.registry,
    factory: pool, protocolConfig: pool, opticalRegistry: pool };
  const adapter = new ChainCreationAdapter(
    { ...client, simulateContract: async () => ({ result: true }) } as unknown as PublicClient,
    { ...wallet, getAddresses: async () => [address], getChainId: async () => 125 } as unknown as WalletClient,
    network, () => scope, async () => {},
  );
  const firstBuyRaw = '200000000';
  return adapter.prepareOrder({
    draftId: 'batch', version: 2, creator: address, chainId: 125, name: 'Ember', symbol: 'EMBR',
    description: '', tags: [], socialLinks: [], uploadRefs: [], firstBuyRaw,
    opticalSelection: 'standard', updatedAt: Date.now(), feeStrategy: 0,
  }, scope, {
    order: { atomic: false, sequential: true, buy: { pool, token: address, output: '1000', deadline: Math.floor(Date.now()/1000) + 300 } },
    cost: verifyCost(network, { revision: network.revision, decimals: 6, feeRaw: '1000000', gasRaw: '1' }, firstBuyRaw),
    balances: { usdl: '500000000', pax: '10', allowance: '0' }, blockHeight: '42', blockHash: zeroHash,
    gasStage: 'approval', observedAt: Date.now(),
  });
}

for (const panel of ['buy', 'quick', 'swap', 'wizard'] as const) {
  test.each(['cancel', 'expiry', 'limit', 'wrong', 'unsigned'])(panel + ' after approval explains %s', async outcome => {
    allowance = 0n;
    confirm = outcome === 'limit' ? 'none' : 'email';
    if (outcome === 'unsigned') refusal = refusals[3];
    let launch: Promise<string> | undefined;
    if (panel === 'wizard') {
      const submit = await prepareLaunch();
      await act(async () => { launch = submit(vi.fn()).catch(error => plainLaunchError(error)); });
      await tick();
    } else {
      await openPanel(panel);
      await act(async () => main(panel).click());
      await tick();
    }
    expect(grant).toBeDefined();
    expect(statuses).toHaveLength(1);
    if (outcome !== 'limit' && outcome !== 'unsigned') await click('Confirm by e-mail');
    if (outcome === 'expiry') await tick(361000);
    if (outcome === 'wrong') {
      confirmed = () => Response.json({ error: 'confirmation_wrong', attempts_left: 0 }, { status: 403 });
      await code();
    }
    await click(outcome === 'expiry' ? 'Start again' : 'Cancel');
    expect(dialog()).toBeNull();
    expect(orders).toBe(0);
    const text = launch ? await launch : document.body.textContent;
    expect(text).toContain(panel === 'wizard' ? creationNotSent : orderNotSent);
    expect(text).not.toContain('Nothing was sent.');
    expect(text).toContain(outcome === 'expiry' ? 'price expired' : outcome === 'cancel' ? 'cancelled' :
      outcome === 'wrong' ? 'code didn’t match' : outcome === 'unsigned' ? 'not signed' : refusals[0][2]);
  });
}

for (const panel of ['buy', 'quick', 'swap'] as const) {
  test.each(['Cancel', 'Pay 200 dollars'])('review ' + panel + ' now within limit, %s', async choice => {
    await review(panel);
    expect(dialog()?.textContent).toContain('within your limit');
    await twice(choice);
    expect(dialog()).toBeNull();
    if (choice === 'Cancel') {
      expect(paths()).toEqual([]);
      await twice(main(panel));
    }
    expect(paths()).toEqual(['send']);
  });

  test('review ' + panel + ' over limit requests the exact payment first', async () => {
    await review(panel, 100);
    await payCode();
    expect(paths()).toEqual(['spend-confirmations', 'send']);
  });

  test('review ' + panel + ' separates approval from payment', async () => {
    allowance = 0n;
    before = () => free(100);
    await openPanel(panel);
    await twice('Confirm by e-mail');
    expect(paths()).toEqual([]);
    expect(dialog()?.textContent).toContain('Spending approval');
    expect(dialog()?.textContent).toContain('No order has been placed');
    await twice('Approve spending');
    expect(grant).toBeDefined();
    expect(paths()).toEqual(['send', 'spend-confirmations']);
    expect(dialog()?.textContent).toContain('200 dollars');
    await payCode();
    expect(paths()).toEqual(['send', 'spend-confirmations', 'send']);
  });

  test.each(['account', 'chain', 'sign-out', 'leave'])('review ' + panel + ' ends on %s', async change => {
    await review(panel, 100);
    if (change === 'chain' || change === 'account') {
      if (change === 'chain') chainId = 1;
      else address = pool;
      await render(null);
      address = signer.address;
      chainId = 125;
    } else await act(async () => {
      if (change === 'leave') window.dispatchEvent(new Event('pagehide'));
      else auth('SIGNED_OUT', null);
    });
    expect(dialog()).toBeNull();
    expect(paths()).toEqual(['spend-confirmations']);
    await render(null);
    await openPanel(panel);
    await twice(main(panel));
    expect(paths()).toEqual(['spend-confirmations', 'send']);
  });

  test.each(['limits', 'code'])('review ' + panel + ' retries failed %s without sending', async stage => {
    before = () => free(100);
    await openPanel(panel);
    codeFailure = stage === 'code';
    if (!codeFailure) before = () => Response.json({}, { status: 500 });
    await twice('Confirm by e-mail');
    expect(paths()).toEqual(codeFailure ? ['spend-confirmations'] : []);
    expect(dialog()?.querySelector('[role="alert"]')).toBeTruthy();
    codeFailure = false;
    before = () => free(300);
    await twice('Try again');
    expect(dialog()?.textContent).toContain('within your limit');
    await twice('Cancel');
    expect(paths()).not.toContain('send');
  });
}

test('a payment refused after a fresh read opens ordinary confirmation', async () => {
  await review('buy');
  refusal = refusals[0];
  confirm = 'email';
  await twice('Pay 200 dollars');
  expect(paths()).toEqual(['send']);
  await twice('Confirm by e-mail');
  await payCode();
  expect(paths()).toEqual(['send', 'spend-confirmations', 'send']);
});

function holdAnswer() {
  let settle!: (response: Response) => void;
  const pending = new Promise<Response>(resolve => { settle = resolve; });
  releaseAnswer = () => settle(Response.json({}, { status: 503 }));
  answer = () => pending;
  return settle;
}
for (const panel of ['buy', 'swap'] as const) {
  test.each([6000, 30000])('late ' + panel + ' refusal at %i ms waits for Cancel or code', async ms => {
    allowance = 0n;
    // Native AbortSignal.timeout uses a real clock even under fake timers.
    vi.spyOn(AbortSignal, 'timeout').mockImplementation(ms => {
      const controller = new AbortController();
      setTimeout(() => controller.abort(), ms);
      return controller.signal;
    });
    const settle = holdAnswer();
    await openPanel(panel);
    await twice(main(panel));
    await tick(ms);
    expect(answerSignal?.aborted).toBe(false);
    expect(paths()).toEqual(['send', 'send']);
    expect(document.body.textContent).not.toMatch(/may have gone through|Check status/);
    await act(async () => settle(Response.json({ ...refusals[0][1], confirm: 'email' }, { status: 403 })));
    await tick();
    expect(document.querySelectorAll('dialog')).toHaveLength(1);
    expect(document.body.textContent).not.toMatch(/may have gone through|Check status/);
    await twice('Confirm by e-mail');
    if (ms === 6000) await twice('Cancel');
    else await payCode();
    expect(paths()).toEqual(['send', 'send', 'spend-confirmations', ...(ms === 6000 ? [] : ['send'])]);
    expect(dialog()).toBeNull();
  });
  test('lost ' + panel + ' batch answer is bounded', async () => {
    allowance = 0n;
    const settle = holdAnswer();
    await openPanel(panel);
    await twice(main(panel));
    await tick(65000);
    expect(document.body.textContent).toContain(unclearTrade);
    expect(answerSignal?.aborted).toBe(true);
    await act(async () => settle(Response.json({ ...refusals[0][1], confirm: 'email' }, { status: 403 })));
    await tick();
    expect(dialog()).toBeNull();
    expect(paths()).toEqual(['send', 'send']);
  });
}

for (const panel of ['buy', 'sell', 'swap'] as const) {
  for (const change of ['remount', 'account', 'chain']) {
    test.each(['hash', 'refusal', 'lost'])('waiting ' + panel + ' through ' + change + ', then %s', async outcome => {
      watchSwap = true;
      const settle = holdAnswer();
      await openPanel(panel);
      await twice(main(panel));
      expect(paths()).toEqual(['send']);
      await render(null);
      if (change !== 'remount') {
        if (change === 'account') address = pool;
        else chainId = 1;
        await openPanel(panel);
        expect(main(panel).textContent).not.toContain('Confirming');
        if (change === 'account') expect(main(panel).disabled).toBe(false);
        await render(null);
        address = signer.address;
        chainId = 125;
      }
      await openPanel(panel);
      expect(main(panel).textContent).toContain('Confirming');
      await act(async () => main(panel).click());
      expect(paths()).toEqual(['send']);
      await act(async () => settle(outcome === 'hash' ? Response.json({ ...result, address })
        : outcome === 'refusal' ? Response.json(refusals[0][1], { status: 403 })
        : Response.json({}, { status: 503 })));
      await tick();
      if (outcome === 'hash') {
        if (panel === 'swap') expect(swapHashes).toHaveBeenCalledWith(zeroHash);
        else expect(document.body.textContent).toContain('Recent trades');
        expect(main(panel).disabled).toBe(true);
      } else if (outcome === 'refusal') {
        expect(document.body.textContent).toContain('Nothing was sent.');
        expect(main(panel).disabled).toBe(false);
      } else {
        expect(document.body.textContent).toContain(lostTrade);
        expect(main(panel).disabled).toBe(true);
      }
      expect(paths()).toEqual(['send']);
    });
  }
}

test.each(['eth_signTransaction', 'eth_signTypedData_v4'] as const)('review gates %s with the viem connector', async method => {
  await render(null);
  const chain = defineChain({ id: 125, name: 'Paxeer', nativeCurrency: { name: 'PAX', symbol: 'PAX', decimals: 18 },
    rpcUrls: { default: { http: ['http://127.0.0.1'] } } });
  const connector = createWalletClient({ chain, account: address, transport: custom(provider, { retryCount: 0 }) });
  before = () => free(100);
  const { reviewedRequest } = await import('@/core/wallet-sdk/embedded_sdk/embedded/spend');
  const params = method === 'eth_signTransaction' ? [{ from: address, to: pool, chainId: '0x7d' }]
    : [address, { domain: { name: 'Test', chainId: 125 }, types: { Note: [{ name: 'amount', type: 'string' }] },
      primaryType: 'Note', message: { amount: '200' } }];
  let pending!: Promise<Hex>;
  await act(async () => {
    pending = reviewedRequest<Hex>(connector, { amount: 200, signal: new AbortController().signal }, method, params);
  });
  await tick();
  expect(paths()).toEqual(['spend-confirmations']);
  await enter(document.querySelector('#payment-code')!, '123456');
  await twice('Confirm payment');
  await expect(pending).resolves.toMatch(/^0x/);
  expect(paths()).toEqual(['spend-confirmations', method === 'eth_signTransaction' ? 'sign' : 'sign-typed-data']);
});

test('an approval can be cancelled before any send', async () => {
  allowance = 0n;
  before = () => free(100);
  await openPanel('buy');
  await twice('Confirm by e-mail');
  await twice('Cancel');
  expect(paths()).toEqual([]);
  expect(document.body.textContent).toContain('Nothing was sent.');
  expect(action().disabled).toBe(false);
});

test('approval followed by a fresh limit check requires a second press', async () => {
  allowance = 0n;
  before = () => free(100);
  await openPanel('buy');
  await twice('Confirm by e-mail');
  before = () => free(300);
  refusal = undefined;
  await twice('Approve spending');
  expect(paths()).toEqual(['send']);
  await twice('Pay 200 dollars');
  expect(paths()).toEqual(['send', 'send']);
});

test('buy and swap share one reservation until the wallet answers', async () => {
  const settle = holdAnswer();
  await openPanel('buy');
  await twice(main('buy'));
  await openPanel('swap');
  expect(main('swap').disabled).toBe(true);
  await act(async () => main('swap').click());
  expect(paths()).toEqual(['send']);
  await act(async () => settle(Response.json(refusals[0][1], { status: 403 })));
  await tick();
  expect(main('swap').disabled).toBe(false);
  expect(document.body.textContent).toContain('Nothing was sent.');
});

test.each(['buy', 'sell', 'swap'] as const)('in-place account change while waiting for %s', async panel => {
  const settle = holdAnswer();
  await openPanel(panel);
  await twice(main(panel));
  const rerender = async () => {
    await render(panel === 'swap' ? <SwapPanel /> : <TradePanel poolAddress={pool} />);
    if (panel !== 'swap') await enter(input(), '200');
    await tick(300);
  };
  address = pool;
  await rerender();
  expect(main(panel).disabled).toBe(false);
  address = signer.address;
  await rerender();
  expect(main(panel).textContent).toContain('Confirming');
  await act(async () => main(panel).click());
  expect(paths()).toEqual(['send']);
  await act(async () => settle(Response.json(refusals[0][1], { status: 403 })));
  await tick();
  expect(main(panel).disabled).toBe(false);
  expect(document.body.textContent).toContain('Nothing was sent.');
});

for (const panel of ['buy', 'quick', 'swap'] as const) {
  test(panel + ' explains why a lost direct reply blocks the next order', async () => {
    answer = async () => Response.json({}, { status: 503 });
    await openPanel(panel);
    await twice(main(panel));
    expect(main(panel).disabled).toBe(true);
    expect(paths()).toEqual(['send']);
    expect(document.body.textContent).toContain('Your trade may have gone through. We’ve paused new trades so you don’t pay twice. Check your wallet activity before reloading this page.');
  });

  test(panel + ' explains a late approval without an order', async () => {
    allowance = 0n;
    await openPanel(panel);
    const included = Date.now() + 30500;
    receiptWait = async () => {
      if (Date.now() < included) await new Promise(resolve => setTimeout(resolve, 6000));
    };
    await twice(main(panel));
    await tick(32000);
    expect.soft(document.body.textContent).toContain('Spending is still enabled, but no order was sent. Try again to send only the order.');
    expect(paths()).toEqual(['send']);
    expect(dialog()).toBeNull();
    expect(main(panel).disabled).toBe(false);
  });

  test.each(['hidden', 'leave', 'account', 'chain', 'sign-out'])(panel + ' stops a pending approval on %s', async change => {
    allowance = 0n;
    confirm = 'email';
    await openPanel(panel);
    receiptWait = () => new Promise(resolve => setTimeout(resolve, 1500));
    await twice(main(panel));
    expect(paths()).toEqual(['send']);
    const id = statuses[0];
    if (change === 'hidden') {
      const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
      document.dispatchEvent(new Event('visibilitychange'));
      visibility.mockReturnValue('visible');
    } else if (change === 'sign-out') {
      await act(async () => auth('SIGNED_OUT', null));
    } else {
      if (change === 'account') address = pool;
      if (change === 'chain') chainId = 1;
      await render(change === 'leave' ? null : panel === 'swap' ? <SwapPanel /> : <TradePanel poolAddress={pool} />);
      address = signer.address;
      chainId = 125;
    }
    await tick(2000);
    expect(paths()).toEqual(['send']);
    expect(dialog()).toBeNull();
    receiptWait = undefined;
    await act(async () => {
      await provider.request({ method: 'wallet_getCallsStatus', params: [id] }).catch(() => {});
    });
    expect(paths()).toEqual(['send']);
    expect(dialog()).toBeNull();
  });
}
