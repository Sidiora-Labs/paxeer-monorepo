// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { toHex } from 'viem';
import type { PendingAttemptRecord } from './domain';
import type { ChainTradeProvider } from './providers';
import { PendingAttemptStore } from './recovery';
import { TradeJourney } from './runtime';

const account = toHex(81, { size: 20 });
const claims = 'sidiora:completion:125:' + account;
const store = new PendingAttemptStore(localStorage, account);
const record = (n: number, age = 0): PendingAttemptRecord => ({
  version: 1, chainId: 125, from: account, txHash: toHex(n, { size: 32 }),
  submittedAt: Date.now() - age, intentId: String(n), action: 'buy', actionFingerprint: 'order',
});
const mined = (transactionHash: string, status = 'success') => ({ transactionHash, blockNumber: 1n, status });
const readReceipt = vi.fn();
const getTransactionReceipt = vi.fn();
const getTransaction = vi.fn();
const client = { scope: () => client, getTransactionReceipt, getTransaction };
const provider = { publicClient: client, readReceipt, fills: new Map() } as unknown as ChainTradeProvider;
let journey: TradeJourney;
const complete = vi.fn();
function restore(...records: PendingAttemptRecord[]) {
  localStorage.setItem(store.key, JSON.stringify(records));
  journey = new TradeJourney(provider, account, localStorage, complete);
}
beforeEach(() => {
  vi.useFakeTimers();
  vi.resetAllMocks();
});
afterEach(() => {
  journey?.close();
  localStorage.clear();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it.each(['success', 'reverted'])('retires a %s only after publishing the result', async status => {
  const order = record(1);
  readReceipt.mockResolvedValue(mined(order.txHash, status));
  const seen: string[] = [];
  restore(order);
  journey.subscribe(() => {
    if (journey.state.attempts[0]?.receipt && store.load().records.length)
      seen.push(journey.state.attempts[0].state);
  });
  await vi.advanceTimersByTimeAsync(1);
  expect(seen).toContain('confirmed_' + status);
  expect(store.load().records).toEqual([]);
  expect(complete).toHaveBeenCalledTimes(status === 'success' ? 1 : 0);
  expect(JSON.parse(localStorage.getItem(claims) ?? '[]').map((c: {hash: string}) => c.hash))
    .toEqual(status === 'success' ? [order.txHash] : []);
});

it('keeps recovery when completion persistence fails', async () => {
  const order = record(2);
  readReceipt.mockResolvedValue(mined(order.txHash));
  localStorage.setItem(claims, 'broken');
  restore(order);
  await vi.advanceTimersByTimeAsync(1);
  expect(journey.state.storageError).toBeTruthy();
  expect(store.load().records).toEqual([order]);
  expect(complete).not.toHaveBeenCalled();
});

it('checks 200 historical hashes once in bounded groups without publishing fills or blocking', async () => {
  const orders = Array.from({ length: 200 }, (_, i) => record(i, 3600000 + i));
  getTransactionReceipt.mockImplementation(async ({ hash }) => {
    await new Promise(resolve => setTimeout(resolve, 10));
    return mined(hash);
  });
  restore(...orders);
  expect(journey.pending).toBe(false);
  await vi.advanceTimersByTimeAsync(4999);
  expect(getTransactionReceipt).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(getTransactionReceipt).toHaveBeenCalledTimes(2);
  await vi.advanceTimersByTimeAsync(2000);
  expect(store.load().records).toEqual([]);
  expect(getTransactionReceipt).toHaveBeenCalledTimes(200);
  expect(readReceipt).not.toHaveBeenCalled();
  expect(complete).not.toHaveBeenCalled();
  expect(journey.state.completion).toBeUndefined();
  expect(() => journey['assertNoUnresolved']()).not.toThrow();
});

it('uses only the newest recent record even with unsorted storage', async () => {
  const older = record(3, 500);
  const newest = record(4, 100);
  getTransactionReceipt.mockResolvedValue(mined(older.txHash, 'reverted'));
  restore(older, newest);
  expect(journey.pending).toBe(true);
  expect(() => journey['assertNoUnresolved']()).toThrow(/unresolved/);
  expect(readReceipt).toHaveBeenCalledTimes(1);
  expect(readReceipt.mock.calls[0][0].txHash).toBe(newest.txHash);
  readReceipt.mockResolvedValue(mined(newest.txHash));
  await vi.advanceTimersByTimeAsync(5000);
  expect(journey.pending).toBe(false);
  expect(store.load().records).toEqual([]);
});

it('leaves missing and mismatched receipts in history at the restore cutoff', async () => {
  const orders = [record(5, 30000), record(6, 3600000)];
  getTransactionReceipt.mockRejectedValueOnce(new Error('not found')).mockResolvedValueOnce(mined(orders[0].txHash));
  restore(...orders);
  journey.actionOffered();
  await vi.advanceTimersByTimeAsync(1);
  expect(journey.pending).toBe(false);
  expect(journey.page().records).toEqual(orders);
  expect(readReceipt).not.toHaveBeenCalled();
});

it('releases an unfound predecessor at 30 seconds without deleting its history', async () => {
  const order = record(7, 12000);
  getTransaction.mockRejectedValue(new Error('not found'));
  restore(order);
  await vi.advanceTimersByTimeAsync(17999);
  expect(journey.pending).toBe(true);
  await vi.advanceTimersByTimeAsync(1);
  expect(journey.pending).toBe(false);
  expect(() => journey['assertNoUnresolved']()).not.toThrow();
  expect(journey.page().records).toEqual([order]);
});

it('continues guarding a transaction still in the mempool past the missing-hash cutoff', async () => {
  const order = record(8);
  getTransaction.mockResolvedValue({ hash: order.txHash, from: account, blockNumber: null });
  restore(order);
  await vi.advanceTimersByTimeAsync(31000);
  expect(journey.pending).toBe(true);
  expect(() => journey['assertNoUnresolved']()).toThrow(/unresolved/);
  readReceipt.mockResolvedValue(mined(order.txHash));
  journey.retry(order.txHash);
  await vi.advanceTimersByTimeAsync(1);
  expect(journey.pending).toBe(false);
});

it('shares cleanup across remounts and preserves a new submission during cleanup', async () => {
  const old = record(9, 3600000);
  const current = record(10);
  getTransactionReceipt.mockImplementation(async () => {
    await new Promise(resolve => setTimeout(resolve, 100));
    return mined(old.txHash);
  });
  restore(old);
  journey.close();
  restore(old);
  journey.actionOffered();
  store.save(current);
  await vi.advanceTimersByTimeAsync(101);
  expect(getTransactionReceipt).toHaveBeenCalledTimes(1);
  expect(store.load().records).toEqual([current]);
});

it('yields between pairs to overlapping quotes from either panel', async () => {
  const orders = Array.from({ length: 4 }, (_, i) => record(i, 3600000));
  getTransactionReceipt.mockImplementation(async ({ hash }) => {
    await new Promise(resolve => setTimeout(resolve, 10));
    return mined(hash);
  });
  restore(...orders);
  const sheet = new TradeJourney(provider, account, localStorage);
  sheet.actionOffered();
  await vi.advanceTimersByTimeAsync(1);
  expect(getTransactionReceipt).toHaveBeenCalledTimes(2);
  const endFirst = store.startQuote();
  const endSecond = store.startQuote();
  await vi.advanceTimersByTimeAsync(20);
  endFirst?.();
  await vi.advanceTimersByTimeAsync(20);
  expect(getTransactionReceipt).toHaveBeenCalledTimes(2);
  endSecond?.();
  await vi.advanceTimersByTimeAsync(20);
  expect(getTransactionReceipt).toHaveBeenCalledTimes(4);
  expect(store.load().records).toEqual([]);
  sheet.close();
});
