// @vitest-environment jsdom
import { PaxeerWalletError } from './sdk/types';
import { approvalBatches } from './approval-batch';
import { showPayments, withSpendLimits } from './spend';
import { afterEach, onTestFinished, expect, test, vi } from 'vitest';
import { encodeFunctionData, maxUint256, parseAbi, toHex, type Hex, type WalletClient } from 'viem';
import { privateKeyToAccount, generatePrivateKey } from 'viem/accounts';
import { CORE_DEPLOYMENT as d } from '@/core/network/deployment';
import { approvalCall, orderNotSent, sendAtomic } from '@/widgets/trading/transaction-controls/order-wallet';
import { orderKey, pendingSwaps, reserveOrder } from '@/widgets/trading/transaction-controls/page-order';
import { permitRouterAbi } from '@/widgets/trading/transaction-controls/permit';
import { reviewedRouterAbi } from '@/widgets/trading/transaction-controls/domain';
import { spendRefusal } from '@/core/wallet-sdk/spend-refusal';
import { createPaxeerEIP1193Provider } from './eip1193';
import type { PaxeerWallet, TxRequest } from './sdk';

const from = privateKeyToAccount(generatePrivateKey()).address;
const approval = approvalCall(d.usdl, d.launchpadPrecompile);
const buy = { to: d.router, data: encodeFunctionData({
  abi: parseAbi(['function buy(address,uint256,uint256,uint256)']),
  functionName: 'buy', args: [from, 10n, 9n, 9999999999n],
}) };
const batch = { version: '2.0.0', chainId: '0x7d', from, atomicRequired: false, calls: [approval, buy] };
const hash = (n: number) => toHex(n, { size: 32 });

function backend(fixtureDeployment?: import('./approval-batch').ApprovalDeployment) {
  const sent: TxRequest[] = [];
  const state = { counts: 0, included: 0, revert: 0, refuse: 0, lost: 0, allowance: maxUint256 };
  const sendTransaction = vi.fn(async (tx: TxRequest) => {
    const n = sent.length + 1;
    if (state.refuse === n) throw Object.assign(new Error('Denied'), { status: 403 });
    sent.push(tx);
    if (state.lost === n) throw new Error('Transport closed');
    return { address: from, chain_id: 125, tx_hash: hash(n), receipt: { txHash: hash(n), rung: 'receipted', nonce: toHex(n - 1) } };
  });
  function open() {
    const provider = createPaxeerEIP1193Provider({
      chainId: 125, rpcUrl: '/mock', fixtureDeployment,
      wallet: {
        onAuthStateChange: () => () => {},
        getSession: async () => ({ user: { id: 'fixture' }, access_token: crypto.randomUUID() }),
        getWallet: async () => ({ wallet: { address: from, chain_id: 125 }, chain: { id: 125 } }),
        sendTransaction,
      } as unknown as PaxeerWallet,
      fetchImpl: async (_, init) => {
        const { method, params } = JSON.parse(String(init?.body));
        if (method === 'eth_getTransactionCount') state.counts++;
        const n = Number(params[0]);
        const result: Record<string, unknown> = {
          eth_getTransactionCount: toHex(sent.length),
          eth_getTransactionReceipt: n <= state.included ? {
            transactionHash: params[0], blockNumber: '0x1', blockHash: hash(7),
            status: n === state.revert ? '0x0' : '0x1',
          } : null,
          eth_getTransactionByHash: { from, hash: params[0], chainId: '0x7d', to: sent[n-1]?.to, input: sent[n-1]?.data },
          eth_getBlockByNumber: { hash: hash(7) },
          eth_call: toHex(state.allowance, { size: 32 }),
        };
        if (!(method in result)) throw new Error(method);
        return Response.json({ result: result[method] });
      },
    });
    return {
      provider,
      start: (options = {}) => provider.request({ method: 'wallet_sendCalls', params: [{ ...batch, ...options }] }) as Promise<{id: string}>,
      status: (id: string) => provider.request({ method: 'wallet_getCallsStatus', params: [id] }),
    };
  }
  return { state, sent, sendTransaction, open, ...open() };
}

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); localStorage.clear(); sessionStorage.clear(); });

test('only advertises sequential approval and action on Paxeer and rejects invalid pairs before sending', async () => {
  const { provider, start, sendTransaction } = backend();
  const capabilities = (chain: Hex) => provider.request({ method: 'wallet_getCapabilities', params: [from, [chain]] });
  expect(await capabilities('0x1')).toEqual({});
  expect(await capabilities('0x7d')).toEqual({ '0x7d': {
    atomic: { status: 'unsupported' }, paxeerApprovalThenAction: { supported: true },
  } });
  for (const invalid of [
    { atomicRequired: true }, { chainId: '0x1' }, { from: d.router },
    { calls: [buy, approval] }, { calls: [approval, approval] }, { calls: [approval, buy, buy] },
    { calls: [approvalCall(d.usdl, from), buy] }, { calls: [approval, { ...buy, value: '0x1' }] },
  ]) await expect(start(invalid)).rejects.toThrow();
  expect(sendTransaction).not.toHaveBeenCalled();
});

test('two presses and concurrent checks produce one ordered pair and two receipts', async () => {
  const { state, start, status, sent } = backend();
  const [a, b] = await Promise.all([start(), start()]);
  expect(a).toEqual(b);
  expect(await status(a.id)).toMatchObject({ status: 100, atomic: false, receipts: [] });
  expect(sent).toEqual([{ ...approval, chainId: 125 }]);
  state.included = 1;
  await Promise.all([status(a.id), status(a.id)]);
  state.included = 2;
  expect(await status(a.id)).toMatchObject({ status: 200, atomic: false, receipts: [
    { transactionHash: hash(1), status: '0x1' }, { transactionHash: hash(2), status: '0x1' },
  ] });
  expect(sent).toEqual([{ ...approval, chainId: 125 }, { ...buy, chainId: 125 }]);
  expect(state.counts).toBe(0);
});

test('reload after inclusion resumes the reviewed action only once', async () => {
  const { start, state, provider, open, sent } = backend();
  const { id } = await start();
  state.included = 1;
  provider.destroy();
  await Promise.all([open().status(id), open().status(id)]);
  state.included = 2;
  expect(await open().status(id)).toMatchObject({ status: 200 });
  expect(sent.map(tx => tx.data)).toEqual([approval.data, buy.data]);
});

test.each([1, 2])('backend refusal at send %i is terminal', async refuse => {
  const { start, state, status, sendTransaction } = backend();
  state.refuse = refuse;
  state.included = 1;
  const { id } = await start();
  for (let i = 0; i < 2; i++) expect(await status(id)).toMatchObject({ status: refuse === 1 ? 400 : 600 });
  expect(sendTransaction).toHaveBeenCalledTimes(refuse);
});

test.each([1, 2])('reverted call %i stops the batch and preserves receipts', async revert => {
  const { start, state, status, sent } = backend();
  state.revert = revert;
  state.included = 2;
  const { id } = await start();
  await status(id);
  expect(await status(id)).toMatchObject({ status: revert === 1 ? 500 : 600,
    receipts: expect.arrayContaining([expect.objectContaining({ transactionHash: hash(revert), status: '0x0' })]) });
  expect(sent).toHaveLength(revert);
});

test('a successful receipt without the grant does not authorize a buy', async () => {
  const { start, state, status, sent } = backend();
  state.allowance = 0n;
  state.included = 1;
  const { id } = await start();
  expect(await status(id)).toMatchObject({ status: 500 });
  expect(sent).toHaveLength(1);
});

test('reload after losing the action response never replays either transaction', async () => {
  const { start, state, status, open, sent } = backend();
  state.lost = 2;
  state.included = 1;
  const { id } = await start();
  await status(id);
  expect(await open().status(id)).toMatchObject({ status: 100 });
  expect(await open().start()).toEqual({ id });
  expect(sent).toHaveLength(2);
});

test('a private chain only admits grants and orders pinned to its own router and USDL', async () => {
  const router = privateKeyToAccount(generatePrivateKey()).address;
  const usdl = privateKeyToAccount(generatePrivateKey()).address;
  const calls = [approvalCall(usdl, router), { ...buy, to: router }];
  await expect(backend().start({ calls })).rejects.toThrow();
  const { start, state, sent, status } = backend({ router, spender: router, usdl });
  await expect(start()).rejects.toThrow();
  await expect(start({ calls: [approvalCall(usdl, d.launchpadPrecompile), calls[1]] })).rejects.toThrow();
  await expect(start({ calls: [approvalCall(d.usdl, router), calls[1]] })).rejects.toThrow();
  expect(sent).toHaveLength(0);
  const { id } = await start({ calls });
  state.included = 2;
  await status(id);
  expect(await status(id)).toMatchObject({ status: 200 });
  expect(sent.map(tx => tx.to)).toEqual([usdl, router]);
});

test('a spend 503 releases an approval batch at either signing step', async () => {
  const { start, status, state, sendTransaction } = backend();
  const refusal = new PaxeerWalletError('Price unavailable.', 'spend_price_unavailable', 503);
  sendTransaction.mockRejectedValueOnce(refusal);
  await expect(start()).rejects.toBe(refusal);
  expect(sendTransaction).toHaveBeenCalledTimes(1);
  const next = await start();
  state.included = 1;
  sendTransaction.mockRejectedValueOnce(refusal);
  await expect(status(next.id)).rejects.toBe(refusal);
  expect(sendTransaction).toHaveBeenCalledTimes(3);
  expect((await start()).id).not.toBe(next.id);
});

test('a spend refusal preserves a replacement session commitment', async () => {
  const { start, sendTransaction } = backend();
  const refusal = new PaxeerWalletError('Limit reached.', 'spend_tx_limit', 403);
  sendTransaction.mockImplementationOnce(async () => {
    sessionStorage.setItem(sessionStorage.key(0)!, 'replacement');
    throw refusal;
  });
  await expect(start()).rejects.toBe(refusal);
  expect(sessionStorage.getItem(sessionStorage.key(0)!)).toBe('replacement');
});

const denied = () => { throw new DOMException('Storage blocked', 'SecurityError'); };

test.each(['save', 'read', 'remove'])('a failed storage %s cannot mask a spend refusal', async failure => {
  const { start, sendTransaction } = backend();
  const refusal = new PaxeerWalletError('Limit reached.', 'spend_tx_limit', 403);
  sendTransaction.mockImplementationOnce(async () => {
    if (failure === 'save') vi.spyOn(Storage.prototype, 'setItem').mockImplementation(denied);
    if (failure === 'read') vi.spyOn(window, 'sessionStorage', 'get').mockImplementation(denied);
    if (failure === 'remove') vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(denied);
    throw refusal;
  });
  await expect(start()).rejects.toBe(refusal);
  expect(sendTransaction).toHaveBeenCalledTimes(1);
});

test('finished receipts survive losing access to session storage', async () => {
  const { start, status, state } = backend();
  const { id } = await start();
  state.included = 1;
  await status(id);
  state.included = 2;
  vi.spyOn(window, 'sessionStorage', 'get').mockImplementation(denied);
  expect(await status(id)).toMatchObject({ status: 200, receipts: [
    { transactionHash: hash(1) }, { transactionHash: hash(2) },
  ] });
});

test.each([1, 2])('spending refusal on leg %i clears the reservation and permits a fresh order', async leg => {
  const { start, status, state, sendTransaction, sent } = backend();
  const error = new PaxeerWalletError('Price unavailable', 'spend_price_unavailable', 503, {});
  const id = leg === 2 ? (await start()).id : undefined;
  state.included = 1;
  sendTransaction.mockRejectedValueOnce(error);
  await expect(id ? status(id) : start()).rejects.toMatchObject({ code: 4001 });
  expect(sendTransaction).toHaveBeenCalledTimes(leg);
  expect(sent).toHaveLength(leg - 1);
  // A keeps terminal history. Only the pointer and its finished record may remain.
  const keys = Object.keys(localStorage);
  expect(keys).toHaveLength(2);
  const pointer = keys.find(key => !key.includes(':paxeer-'))!;
  const finished = localStorage.getItem(pointer);
  expect(JSON.parse(localStorage.getItem(pointer + ':' + finished)!)).toMatchObject({
    id: finished, dispatching: false, status: leg === 1 ? 400 : 600,
    hashes: leg === 1 ? [] : [hash(1)],
  });
  expect(sessionStorage.length).toBe(0);
  expect((await start()).id).not.toBe(finished);
  expect(sendTransaction).toHaveBeenCalledTimes(leg + 1);
});

const delay = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

function approvalPress(mode: 'slow' | 'refuse' | 'fail' | 'prompt' | 'slow order' = 'slow') {
  vi.useFakeTimers();
  const chain = backend();
  onTestFinished(() => chain.provider.destroy());
  chain.state.included = 2;
  const send = chain.sendTransaction.getMockImplementation()!;
  if (mode === 'slow order') chain.sendTransaction.mockImplementationOnce(send);
  if (mode !== 'prompt') chain.sendTransaction.mockImplementationOnce(async tx => {
    await delay(6000);
    if (mode === 'refuse') throw new PaxeerWalletError('Approval refused.', 'spend_tx_limit', 403);
    return send(tx);
  });
  const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
  const visible = (value: boolean) => {
    visibility.mockReturnValue(value ? 'visible' : 'hidden');
    document.dispatchEvent(new Event('visibilitychange'));
  };
  const controller = new AbortController();
  const request = vi.fn(async (args: Parameters<typeof chain.provider.request>[0]) => {
    if (mode === 'fail' && args.method === 'wallet_sendCalls') {
      mode = 'slow';
      await delay(6000);
      throw new Error('No response');
    }
    return chain.provider.request(args);
  });
  const wallet = { account: { address: from }, chain: { id: 125 }, request } as unknown as WalletClient;
  const submitted = vi.fn();
  const press = () => sendAtomic(wallet, from, batch.calls, submitted, true, 'trade', undefined, controller.signal)
    .catch(error => spendRefusal(error) ?? error.message);
  return { ...chain, send, visible, controller, press, submitted, request, wallet };
}

const sell = { to: d.router, data: encodeFunctionData({
  abi: reviewedRouterAbi, functionName: 'sell', args: [from, 10n, 9n, 9999999999n],
}) };
const swap = { to: d.router, data: encodeFunctionData({
  abi: parseAbi(['function swapTokenForToken(address,address,uint256,uint256,uint256)']),
  functionName: 'swapTokenForToken', args: [from, d.usdl, 10n, 9n, 9999999999n],
}) };

for (const [action, order] of Object.entries({ buy, sell, swap })) {
  test.each(['return', 'stay hidden', 'visible'])('visibility at entry for ' + action + ': %s', async mode => {
    const { wallet, visible, sent, request, submitted } = approvalPress();
    const grant = action === 'buy' ? approval : approvalCall(from, d.launchpadPrecompile);
    const key = orderKey(from, 125);
    onTestFinished(() => { pendingSwaps.delete(key); });
    const press = () => {
      const finish = reserveOrder(key);
      expect(finish).toBeDefined();
      return sendAtomic(wallet, from, [grant, order], submitted, true, 'trade').then(
        tx => { finish!(); return tx; },
        error => { finish!(error); return spendRefusal(error); },
      );
    };
    if (mode !== 'visible') {
      visible(false);
      const first = press();
      await vi.advanceTimersByTimeAsync(3000);
      if (mode === 'return') visible(true);
      await vi.advanceTimersByTimeAsync(57000);
      expect.soft(sent).toEqual([]);
      expect.soft(request).not.toHaveBeenCalled();
      expect.soft(submitted).not.toHaveBeenCalled();
      expect.soft(localStorage.length).toBe(0);
      expect.soft(sessionStorage.length).toBe(0);
      expect.soft(pendingSwaps.has(key)).toBe(false);
      expect(await first).toBe('Payment cancelled. Nothing was sent.');
      visible(true);
    }
    const result = press();
    await vi.advanceTimersByTimeAsync(7000);
    expect(await result).toBe(hash(2));
    expect(submitted).toHaveBeenCalledTimes(1);
    expect(sent.map(tx => tx.data)).toEqual([grant.data, order.data]);
  });
}

test('a hidden sequential batch never opens a reviewed request', async () => {
  const { wallet, request, visible, controller } = approvalPress();
  visible(false);
  const review = { amount: 10, signal: controller.signal };
  await expect(sendAtomic(wallet, from, batch.calls, undefined, true, 'trade', review))
    .rejects.toMatchObject({ code: 4001 });
  expect(request).not.toHaveBeenCalled();
});

test('an atomic wallet still receives the batch when hidden at entry', async () => {
  const { wallet, request, visible } = approvalPress();
  visible(false);
  request.mockImplementationOnce(async () => {
    await delay(6000);
    return { id: 'atomic' };
  }).mockResolvedValueOnce({ id: 'atomic', chainId: '0x7d', atomic: true, status: 200,
    receipts: [{ status: '0x1', transactionHash: hash(1) }] });
  const result = sendAtomic(wallet, from, batch.calls);
  await vi.advanceTimersByTimeAsync(3000);
  visible(true);
  await vi.advanceTimersByTimeAsync(3000);
  expect(await result).toBe(hash(1));
  expect(request.mock.calls.map(([arg]) => arg.method)).toEqual(['wallet_sendCalls', 'wallet_getCallsStatus']);
});

for (const [name, deadline, permit] of [
  ['sell', 2n, undefined],
  ['sellWithPermit, price first', 2n, 5n],
  ['sellWithPermit, permit first', 5n, 2n],
] as const) {
  test.each([1000, 3000])(name + ' over the daily limit, confirm at %i ms', async ms => {
    vi.useFakeTimers({ now: 0 });
    const { provider, sent, sendTransaction } = backend();
    onTestFinished(() => provider.destroy());
    const data = permit === undefined
      ? encodeFunctionData({ abi: reviewedRouterAbi, functionName: 'sell', args: [from, 10n, 9n, deadline] })
      : encodeFunctionData({ abi: permitRouterAbi, functionName: 'sellWithPermit',
        args: [from, 10n, 9n, deadline, { value: 10n, deadline: permit, v: 27, r: hash(1), s: hash(2) }] });
    let prompt: import('./spend').SpendPrompt | undefined;
    onTestFinished(showPayments(value => { prompt = value; }));
    sendTransaction.mockRejectedValueOnce(new PaxeerWalletError('Limit reached', 'spend_daily_limit', 403, {
      limit_usd: '500', free_today_usd: '100', amount_usd: '200', confirm: 'email',
    }));
    const result = provider.request({ method: 'eth_sendTransaction', params: [{ from, to: d.router, data }] })
      .catch(spendRefusal);
    await vi.advanceTimersByTimeAsync(ms);
    expect(prompt?.confirm).toBeDefined();
    const confirmation = prompt!.confirm!({ id: 'payment', code: '123456' });
    if (ms < 2000) {
      await confirmation;
      expect(await result).toBe(hash(1));
      expect(sent.map(tx => tx.data)).toEqual([data]);
    } else {
      await expect.soft(confirmation).rejects.toThrow('This price expired.');
      prompt?.cancel();
      expect.soft(await result).toMatch(/Nothing was sent/);
      expect(sent).toEqual([]);
      expect(sendTransaction).toHaveBeenCalledTimes(1);
    }
  });
}

test.each(['return', 'stay hidden', 'abort', 'visible'])('approval id at 6000 ms, %s', async mode => {
  const { press, sent, status, submitted, visible, controller, request } = approvalPress();
  const result = press();
  await vi.advanceTimersByTimeAsync(1000);
  if (mode === 'abort') controller.abort();
  else if (mode !== 'visible') visible(false);
  await vi.advanceTimersByTimeAsync(2000);
  if (mode === 'return') visible(true);
  await vi.advanceTimersByTimeAsync(2999);
  expect(submitted).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(submitted).toHaveBeenCalledTimes(1);
  const id = submitted.mock.calls[0][0];
  if (mode === 'stay hidden' || mode === 'abort') {
    expect(request.mock.calls.map(([arg]) => arg.method)).toEqual(['wallet_sendCalls']);
    expect(await result).toMatch(/trade may have gone through/);
    visible(true);
    expect(await status(id)).toMatchObject({ status: 600, receipts: [{ status: '0x1' }] });
  }
  await vi.advanceTimersByTimeAsync(60000);
  expect.soft(sent.map(tx => tx.data)).toEqual(mode === 'visible' ? [approval.data, buy.data] : [approval.data]);
  if (mode === 'visible') expect(await result).toBe(hash(2));
  if (mode === 'return') expect(await result).toBe(orderNotSent);
  expect(await status(id)).toMatchObject({ status: mode === 'visible' ? 200 : 600 });
});

test.each(['refuse', 'fail'] as const)('hidden first send at 6000 ms, %s, clean up and retry', async mode => {
  const { press, sent, visible } = approvalPress(mode);
  const added = vi.spyOn(document, 'addEventListener');
  const removed = vi.spyOn(document, 'removeEventListener');
  const result = press();
  await vi.advanceTimersByTimeAsync(1000);
  visible(false);
  await vi.advanceTimersByTimeAsync(5000);
  expect(await result).toMatch(mode === 'refuse' ? /^Approval refused\. Nothing was sent\.$/ : /trade may have gone through/);
  expect(sent).toEqual([]);
  const listeners = added.mock.calls.filter(([type]) => type === 'visibilitychange');
  expect(listeners.length).toBeGreaterThan(0);
  for (const [type, listener] of listeners) expect(removed).toHaveBeenCalledWith(type, listener);
  visible(true);
  const next = press();
  await vi.advanceTimersByTimeAsync(7000);
  expect(await next).toBe(hash(2));
  expect(sent.map(tx => tx.data)).toEqual([approval.data, buy.data]);
});

test.each([1, 2])('hiding to read the code for call %i still permits one confirmed order', async leg => {
  const { press, sent, visible, sendTransaction, send } = approvalPress('prompt');
  let prompt: import('./spend').SpendPrompt | undefined;
  onTestFinished(showPayments(value => { prompt = value; }));
  if (leg === 2) sendTransaction.mockImplementationOnce(send);
  sendTransaction.mockRejectedValueOnce(new PaxeerWalletError('Limit reached', 'spend_tx_limit', 403, {
    limit_usd: '1', amount_usd: '2', free_today_usd: '1', confirm: 'email',
  }));
  const result = press();
  await vi.advanceTimersByTimeAsync(1000);
  expect(!!prompt?.approval).toBe(leg === 1);
  visible(false);
  await vi.advanceTimersByTimeAsync(2000);
  visible(true);
  await prompt!.confirm!({ id: 'payment', code: '123456' });
  await vi.advanceTimersByTimeAsync(60000);
  expect(await result).toBe(hash(2));
  expect(sent.map(tx => tx.data)).toEqual([approval.data, buy.data]);
});

test('hiding while sending the order still returns the order receipt', async () => {
  const { press, sent, visible } = approvalPress('slow order');
  const result = press();
  await vi.advanceTimersByTimeAsync(1000);
  visible(false);
  await vi.advanceTimersByTimeAsync(2000);
  visible(true);
  await vi.advanceTimersByTimeAsync(60000);
  expect(await result).toBe(hash(2));
  expect(sent.map(tx => tx.data)).toEqual([approval.data, buy.data]);
});

function delayedBatch(slow: string, repeat = false) {
  vi.useFakeTimers();
  const start = Date.now();
  const elapsed = () => Date.now() - start;
  const signer = { address: from, binding: { userId: 'fixture', accessToken: '', assertCurrent() {} } };
  const orders: number[] = [];
  const dialogs: number[] = [];
  const replies: { at: number; status: number; receipts: number }[] = [];
  const chain = { included: true, reverted: false, slow };
  const stop = showPayments(prompt => {
    if (prompt) {
      dialogs.push(elapsed());
      prompt.cancel();
    }
  });
  onTestFinished(stop);
  async function wait(step: string) {
    if (chain.slow !== step) return;
    if (!repeat) chain.slow = '';
    await delay(6000);
  }
  if (slow === 'lock') {
    // Another operation owns the Web Lock until t=6000. Requests queue behind it.
    let held = false;
    vi.stubGlobal('navigator', { locks: { request: async (_key: string, run: () => unknown) => {
      if (held && elapsed() < 6000) await delay(6000 - elapsed());
      held = true;
      return run();
    } } });
  }
  const rpc = async (method: string, params: unknown) => {
    await wait(method);
    const [tx] = params as Hex[];
    switch (method) {
      case 'eth_getTransactionReceipt': return chain.included ? {
        transactionHash: tx, blockNumber: '0x1', blockHash: hash(7),
        status: chain.reverted && tx === hash(2) ? '0x0' : '0x1',
      } : null;
      case 'eth_getTransactionByHash': return { from, hash: tx, chainId: '0x7d', to: approval.to, input: approval.data };
      case 'eth_getBlockByNumber': return { hash: hash(7) };
      case 'eth_call': return toHex(maxUint256);
      default: throw new Error(method);
    }
  };
  const open = () => approvalBatches(rpc, async (tx, _, binding) =>
    withSpendLimits({} as PaxeerWallet, signer, binding, tx, async () => {
      if (tx.data === approval.data) return hash(1);
      orders.push(elapsed());
      if (repeat) throw new PaxeerWalletError('Limit reached', 'spend_tx_limit', 403, {
        limit_usd: '1', amount_usd: '2', free_today_usd: '1', confirm: 'email',
      });
      return hash(2);
    }));
  let batches = open();
  let id = '';
  const status = async () => {
    const result = await batches.status(id, async () => { await wait('signer'); return signer; });
    replies.push({ at: elapsed(), status: result.status, receipts: result.receipts.length });
    return result;
  };
  const wallet = {
    chain: { id: 125 }, account: { address: from },
    async request({ method }: { method: string }) {
      if (method === 'wallet_getCallsStatus') return status();
      if (method !== 'wallet_sendCalls') throw new Error(method);
      ({ id } = await batches.start(batch.calls, signer));
      if (slow === 'signer') batches = open();
      return { id };
    },
  } as unknown as WalletClient;
  const result = sendAtomic(wallet, from, batch.calls, undefined, true, 'trade')
    .catch(error => error.message as string);
  return { result, chain, replies, orders, dialogs, status, reload: () => { batches = open(); } };
}

test.each(['eth_getTransactionReceipt', 'eth_call', 'eth_getTransactionByHash', 'eth_getBlockByNumber', 'lock', 'signer'])(
  'status deadline drops a 6000 ms %s and sends once on the next poll', async slow => {
    const { result, orders, dialogs, replies } = delayedBatch(slow);
    await vi.advanceTimersByTimeAsync(4000);
    expect.soft(replies).toEqual([{ at: 4000, status: 100, receipts: 0 }]);
    expect(orders).toEqual([]);
    await vi.advanceTimersByTimeAsync(3000);
    expect({ result: await result, orders, dialogs }).toEqual({
      result: hash(2), orders: [slow === 'lock' ? 6000 : 4440], dialogs: [],
    });
    expect(replies.map(reply => reply.status)).toEqual([100, 100, 200]);
  });

test('status deadline drops every late reply, including the last one after the page gives up', async () => {
  const { result, chain, orders, dialogs, replies, status, reload } = delayedBatch('eth_call', true);
  await vi.advanceTimersByTimeAsync(24 * 4000 + 23 * 440);
  expect.soft(await result).toMatch(/trade may have gone through/);
  expect.soft(replies).toHaveLength(24);
  await vi.advanceTimersByTimeAsync(60000);
  expect(orders).toEqual([]);
  expect(dialogs).toEqual([]);
  expect(replies.every(reply => reply.receipts === 0)).toBe(true);
  chain.slow = '';
  reload();
  expect(await status()).toMatchObject({ status: 600 });
  expect(orders).toEqual([]);
});

test('an exhausted page cannot send on Check status or reload inside the 30 second window', async () => {
  const { result, chain, orders, dialogs, status, reload } = delayedBatch('');
  chain.included = false;
  await vi.advanceTimersByTimeAsync(23 * 440);
  expect(await result).toMatch(/trade may have gone through/);
  chain.included = true;
  reload();
  expect(await status()).toMatchObject({ status: 600 });
  expect(await status()).toMatchObject({ status: 600 });
  expect({ orders, dialogs }).toEqual({ orders: [], dialogs: [] });
});

test('a mined order revert keeps the transaction failure message', async () => {
  const { result, chain, orders } = delayedBatch('');
  chain.reverted = true;
  await vi.advanceTimersByTimeAsync(440);
  expect(await result).toBe('Spending is enabled, but the transaction failed. Try again to send only the transaction.');
  expect(orders).toEqual([0]);
});
