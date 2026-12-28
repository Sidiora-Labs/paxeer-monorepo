// @vitest-environment jsdom
import { PaxeerWalletError } from './sdk/types';
import { afterEach, expect, test, vi } from 'vitest';
import { encodeFunctionData, maxUint256, parseAbi, toHex, type Hex } from 'viem';
import { privateKeyToAccount, generatePrivateKey } from 'viem/accounts';
import { CORE_DEPLOYMENT as d } from '@/core/network/deployment';
import { approvalCall } from '@/widgets/trading/transaction-controls/order-wallet';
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

afterEach(() => { vi.restoreAllMocks(); localStorage.clear(); sessionStorage.clear(); });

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
