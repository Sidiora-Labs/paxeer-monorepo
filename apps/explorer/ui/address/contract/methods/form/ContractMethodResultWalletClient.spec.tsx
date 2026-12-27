// @vitest-environment jsdom

import { act, fireEvent, screen } from '@testing-library/react';
import React from 'react';
import type { Hash, PublicClient } from 'viem';
import { createPublicClient, custom, numberToHex } from 'viem';

import { render } from 'ui/shared/layout/testWrapper';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import ContractMethodResultWalletClient from './ContractMethodResultWalletClient';

let client: PublicClient;

const wallet = vi.hoisted(() => ({ injected: true }));
vi.mock('wagmi', async(importOriginal) => ({
  ...await importOriginal<object>(),
  usePublicClient: () => client,
}));
vi.mock('configs/app/features/blockchainInteraction', async(importOriginal) => ({
  ...await importOriginal<object>(),
  get isInjected() {
    return wallet.injected;
  },
}));
vi.mock('next/router', async() => (await import('ui/shared/layout/testWrapper')).nextRouterModule());

const hash: Hash = `0x${ 'a1'.repeat(32) }`;
const otherHash: Hash = `0x${ '2'.repeat(64) }`;
const thirdHash: Hash = `0x${ 'c'.repeat(64) }`;
const from = `0x${ 'a'.repeat(40) }`;
const original = { hash, from, to: `0x${ 'b'.repeat(40) }`, input: '0x1234', value: '0x0', nonce: '0x7', gasPrice: '0x1' };
const repriced = { ...original, hash: otherHash, gasPrice: '0x2' };
const cancelled = { ...repriced, to: from, input: '0x' };
const replaced = { ...repriced, input: '0x5678' };

const confirmedText = 'Transaction has been confirmed.';
const revertedText = 'Transaction reverted.';
const cancelledText = 'You cancelled this call in your wallet. It did not run.';
const replacedText = 'Your wallet sent a different transaction. This call did not run.';
const uncertainReplacementText = 'Your wallet replaced this transaction. Check your wallet to see whether the call ran before you send it again.';
const unknownText = 'Transaction is not confirmed yet.';

const blockHash: Hash = `0x${ '3'.repeat(64) }`;
const receipt = (transactionHash: Hash, status = '0x1') => ({ transactionHash, status, blockNumber: '0x10', blockHash, logs: [] });

type Receipt = { transactionHash?: Hash; blockNumber?: string | null; blockHash?: Hash; status: string } | null;
interface Network {
  head: number;
  transaction: () => typeof original | null | Promise<typeof original>;
  block: (height: number) => Array<typeof original>;
  blockNumber?: (height: string) => string | null;
  receipt: (id: string) => Receipt | Promise<Receipt>;
  count: (height: number | 'latest') => string | Promise<string>;
}

function network() {
  const rpc: Network = {
    head: 16,
    transaction: () => original,
    block: () => [],
    receipt: () => null,
    count: () => '0x7',
  };
  const request = vi.fn(async({ method, params }: { method: string; params: Array<string> }) => {
    switch (method) {
      case 'eth_blockNumber': return numberToHex(rpc.head);
      case 'eth_getTransactionByHash': return rpc.transaction();
      case 'eth_getBlockByNumber': return { number: rpc.blockNumber ? rpc.blockNumber(params[0]) : params[0], transactions: rpc.block(Number(params[0])) };
      case 'eth_getTransactionReceipt': return rpc.receipt(params[0]);
      case 'eth_getTransactionCount': return rpc.count(params[1] === 'latest' ? 'latest' : Number(params[1]));
      default: throw new Error(method);
    }
  });
  client = createPublicClient({ transport: custom({ request }, { retryCount: 0 }) });
  return { rpc, request };
}

beforeEach(() => {
  wallet.injected = true;
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

async function advance(ms = 20) {
  await act(async() => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

function show() {
  const onSettle = vi.fn();
  const view = render(<ContractMethodResultWalletClient data={{ hash }} onSettle={ onSettle }/>);
  return { ...view, onSettle };
}

function check(text: string, target?: Hash) {
  expect(screen.getByText(text)).toBeTruthy();
  if (text !== confirmedText) expect(screen.queryByText(confirmedText)).toBeNull();
  if (text === uncertainReplacementText || text === confirmedText) {
    expect(screen.queryByText(/did not run/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Check again' })).toBeNull();
  }
  if (text === unknownText) expect(screen.getByRole('button', { name: 'Check again' })).toBeTruthy();
  const link = screen.queryByRole('link', { name: 'View transaction details' });
  if (target) {
    expect(link?.getAttribute('href')).toBe(`/tx/${ target }`);
  } else {
    expect(link).toBeNull();
  }
}

test.each([
  [ 'original success', '0x1', confirmedText ],
  [ 'original revert', '0x0', revertedText ],
])('%s', async(_, status, text) => {
  const { rpc, request } = network();
  rpc.receipt = () => receipt(hash, status);
  const { onSettle } = show();
  await advance();
  check(text, hash);
  expect(onSettle).toHaveBeenCalledOnce();
  expect(request).toHaveBeenCalledOnce();
});

test.each([
  { name: 'repriced success', tx: repriced, status: '0x1', text: confirmedText },
  { name: 'repriced revert', tx: repriced, status: '0x0', text: revertedText },
  { name: 'cancelled', tx: cancelled, status: '0x1', text: cancelledText },
  { name: 'replaced with success', tx: replaced, status: '0x1', text: replacedText },
  { name: 'replaced with revert', tx: replaced, status: '0x0', text: replacedText },
])('$name', async({ tx, status, text }) => {
  const { rpc } = network();
  rpc.block = () => [ tx ];
  rpc.receipt = (id) => id === otherHash ? receipt(otherHash, status) : null;
  const { onSettle } = show();
  await advance();
  check(text, otherHash);
  expect(onSettle).toHaveBeenCalledOnce();
});

describe.each([ true, false ])('injected %s', (injected) => {
  beforeEach(() => {
    wallet.injected = injected;
  });

  test.each([
    { name: 'a foreign receipt without a reason', bad: receipt(otherHash) },
    { name: 'a receipt without a transaction hash', bad: { ...receipt(hash), transactionHash: undefined } },
    { name: 'a receipt without a block number', bad: { ...receipt(hash), blockNumber: undefined } },
  ])('$name is inconclusive until checked again', async({ bad }) => {
    const { rpc } = network();
    const read = vi.fn().mockReturnValueOnce(bad).mockReturnValue(receipt(hash));
    rpc.receipt = read;
    const { onSettle } = show();
    await advance();
    check(unknownText, hash);
    expect(read).toHaveBeenCalledOnce();
    expect(onSettle).toHaveBeenCalledOnce();

    fireEvent.click(screen.getByRole('button', { name: 'Check again' }));
    await advance();
    check(confirmedText, hash);
    expect(read).toHaveBeenCalledTimes(2);
    expect(onSettle).toHaveBeenCalledOnce();
  });

  test.each([
    { name: 'a fee change with an unrelated receipt', tx: repriced, wrongHash: thirdHash, text: confirmedText },
    { name: 'a cancellation with the original receipt', tx: cancelled, wrongHash: hash, text: cancelledText },
  ])('$name is inconclusive until checked again', async({ tx, wrongHash, text }) => {
    const { rpc } = network();
    rpc.block = () => [ tx ];
    rpc.receipt = (id) => id === otherHash ? receipt(wrongHash) : null;
    const { onSettle } = show();
    await advance();
    check(unknownText, hash);
    expect(onSettle).toHaveBeenCalledOnce();

    rpc.receipt = (id) => id === otherHash ? receipt(otherHash) : null;
    fireEvent.click(screen.getByRole('button', { name: 'Check again' }));
    await advance();
    check(text, otherHash);
    expect(onSettle).toHaveBeenCalledOnce();
  });
});

test.each([
  { name: 'short transaction hash', bad: { transactionHash: '0x1234' } },
  { name: 'non-hex transaction hash', bad: { transactionHash: `0x${ 'z'.repeat(64) }` } },
  { name: 'null block number', bad: { blockNumber: null } },
  { name: 'negative block number', bad: { blockNumber: '-1' } },
  { name: 'missing block hash', bad: { blockHash: undefined } },
  { name: 'short block hash', bad: { blockHash: `0x${ '1'.repeat(63) }` } },
  { name: 'non-hex block hash', bad: { blockHash: `0x${ 'z'.repeat(64) }` } },
] as const)('a receipt with a $name is inconclusive', async({ bad }) => {
  const { rpc } = network();
  rpc.receipt = () => ({ ...receipt(hash), ...bad });
  const { onSettle } = show();
  await advance();
  check(unknownText, hash);
  expect(onSettle).toHaveBeenCalledOnce();
});

test('the requested hash in another case is valid at block zero', async() => {
  const { rpc } = network();
  const upperHash: Hash = `0x${ 'A1'.repeat(32) }`;
  rpc.receipt = () => ({ ...receipt(upperHash), blockNumber: '0x0' });
  const { onSettle } = show();
  await advance();
  check(confirmedText, upperHash);
  expect(onSettle).toHaveBeenCalledOnce();
});

test('a failed cancellation check cannot affect a later original receipt', async() => {
  const { rpc } = network();
  rpc.block = () => [ cancelled ];
  rpc.receipt = (id) => id === otherHash ? { ...receipt(otherHash), blockHash: undefined } : null;
  const { onSettle } = show();
  await advance();
  check(unknownText, hash);
  expect(onSettle).toHaveBeenCalledOnce();
  rpc.receipt = () => receipt(hash, '0x0');
  fireEvent.click(screen.getByRole('button', { name: 'Check again' }));
  await advance();
  check(revertedText, hash);
  expect(onSettle).toHaveBeenCalledOnce();
});

test('a replacement in a block passed over during a slow read', async() => {
  const { rpc } = network();
  rpc.block = (height) => height === 18 ? [ cancelled ] : [];
  rpc.receipt = (id) => id === otherHash ? receipt(otherHash) : null;
  rpc.transaction = () => new Promise((resolve) => setTimeout(() => resolve(original), 1_500));
  const { onSettle } = show();
  await advance();
  rpc.head = 19;
  await advance(4_000);
  check(cancelledText, otherHash);
  expect(onSettle).toHaveBeenCalledOnce();
});

test('unknown transaction has no reliable nonce', async() => {
  const { rpc, request } = network();
  rpc.transaction = () => null;
  rpc.count = () => '0x9';
  const { onSettle } = show();
  await advance(15_000);
  check(unknownText, hash);
  expect(onSettle).toHaveBeenCalledOnce();
  expect(request.mock.calls.some(([ { method } ]) => method === 'eth_getTransactionCount')).toBe(false);
});

test('timeout, then a receipt on the second look', async() => {
  const { rpc } = network();
  const { onSettle } = show();
  await advance(179_999);
  expect(onSettle).not.toHaveBeenCalled();
  await advance();
  check(unknownText, hash);
  expect(onSettle).toHaveBeenCalledOnce();
  rpc.receipt = () => receipt(hash);
  fireEvent.click(screen.getByRole('button', { name: 'Check again' }));
  await advance();
  check(confirmedText, hash);
  expect(onSettle).toHaveBeenCalledOnce();
});

test('two consecutive calls have independent outcomes', async() => {
  const { rpc } = network();
  rpc.receipt = () => receipt(hash);
  const { onSettle, rerender } = show();
  await advance();
  check(confirmedText, hash);
  expect(onSettle).toHaveBeenCalledOnce();
  const next = vi.fn();
  rpc.receipt = () => receipt(otherHash, '0x0');
  rerender(<ContractMethodResultWalletClient data={{ hash: otherHash }} onSettle={ next }/>);
  await advance();
  check(revertedText, otherHash);
  expect(next).toHaveBeenCalledOnce();
  expect(onSettle).toHaveBeenCalledOnce();
});

test('leaving the page stops pending reads', async() => {
  const { request } = network();
  const { unmount, onSettle } = show();
  await advance();
  unmount();
  const reads = request.mock.calls.length;
  await advance(15_000);
  expect(request).toHaveBeenCalledTimes(reads);
  expect(onSettle).not.toHaveBeenCalled();
});

async function advanceToSearch(rpc: Network, latest: number, delay = 0) {
  await advance();
  if (delay) await advance(delay);
  for (const height of [ rpc.head + 3, rpc.head + 6, latest ]) {
    await advance(2_000);
    rpc.head = height;
    await advance(1_000);
  }
}

async function spendNonce(rpc: Network, latest = rpc.head + 9, delay = 0) {
  const { onSettle } = show();
  await advanceToSearch(rpc, latest, delay);
  return onSettle;
}

function searchReads(request: ReturnType<typeof network>['request']) {
  const reads = request.mock.calls.map(([ call ]) => call);
  const start = reads.findIndex(({ method, params }) => method === 'eth_getTransactionCount' && params[1] !== 'latest');
  expect(start).toBeGreaterThan(0);
  const checks = reads.slice(0, start).filter(({ method }) => method === 'eth_getTransactionCount');
  expect(checks.map(({ params }) => params)).toEqual(Array(3).fill([ from, 'latest' ]));
  const search = reads.slice(start);
  expect(search.length).toBeLessThanOrEqual(32);
  return search;
}

test('three spaced missing receipts and a spent nonce show replacement without a guessed link', async() => {
  const { rpc, request } = network();
  rpc.count = () => '0x8';
  const onSettle = await spendNonce(rpc);
  check(uncertainReplacementText);
  expect(onSettle).toHaveBeenCalledOnce();
  const reads = searchReads(request);
  expect(reads.at(-1)?.params).toEqual([ from, '0x0' ]);
});

const replacements = [
  { name: 'fee change', tx: repriced, status: '0x1', text: confirmedText },
  { name: 'reverted fee change', tx: repriced, status: '0x0', text: revertedText },
  { name: 'cancellation', tx: cancelled, status: '0x1', text: cancelledText },
  { name: 'different call', tx: replaced, status: '0x1', text: replacedText },
];

test.each(replacements)('$name mined just before the first observed block', async({ tx, status, text }) => {
  const { rpc } = network();
  rpc.count = (height) => height === 'latest' || height >= 15 ? '0x8' : '0x7';
  rpc.block = (height) => height === 15 ? [ { ...cancelled, nonce: '0x6' }, { ...replaced, from: original.to }, tx ] : [];
  rpc.receipt = (id) => id === otherHash ? receipt(otherHash, status) : null;
  const onSettle = await spendNonce(rpc);
  check(text, otherHash);
  expect(onSettle).toHaveBeenCalledOnce();
});

function minedCall(offset = 300, tx = cancelled, status = '0x1') {
  const { rpc, request } = network();
  rpc.head = 10_000;
  const mined = rpc.head + offset;
  const latest = Math.max(rpc.head, mined) + 10;
  rpc.count = (height) => height === 'latest' || height >= mined ? '0x8' : '0x7';
  rpc.block = (height) => height === mined ? [ { ...tx, nonce: '0x6' }, { ...tx, from: original.to }, tx ] : [];
  rpc.receipt = (id) => id === otherHash ? { ...receipt(otherHash, status), blockNumber: numberToHex(mined) } : null;
  return { rpc, request, mined, latest };
}

describe.each([
  { offset: 300, reads: 13 },
  { offset: 2_000, reads: 15 },
  { offset: -300, reads: 20 },
])('mined $offset blocks from the first observed height', ({ offset, reads: expectedReads }) => {
  test.each(replacements)('$name', async({ tx, status, text }) => {
    const { rpc, request, mined, latest } = minedCall(offset, tx, status);
    const onSettle = await spendNonce(rpc, latest, offset > 0 ? 60_000 : 0);
    check(text, otherHash);
    expect(onSettle).toHaveBeenCalledOnce();
    const reads = searchReads(request);
    expect(reads).toHaveLength(expectedReads);
    expect(reads[0].params).toEqual([ from, numberToHex(9_999) ]);
    expect(reads.filter(({ method }) => method === 'eth_getBlockByNumber').map(({ params }) => params)).toEqual([ [ numberToHex(mined), true ] ]);
  });
});

test('matches a cancellation even when both addresses have different casing', async() => {
  const upper = `0x${ 'A'.repeat(40) }`;
  const { rpc, latest } = minedCall(300, { ...cancelled, from: upper, to: upper });
  const onSettle = await spendNonce(rpc, latest);
  check(cancelledText, otherHash);
  expect(onSettle).toHaveBeenCalledOnce();
});

test('uses the highest available height when the newest counts are not available', async() => {
  const { rpc, request, latest, mined } = minedCall();
  const count = rpc.count;
  rpc.count = (height) => {
    if (height !== 'latest' && height > mined) throw new Error('block not found');
    return count(height);
  };
  const onSettle = await spendNonce(rpc, latest);
  check(cancelledText, otherHash);
  expect(onSettle).toHaveBeenCalledOnce();
  expect(searchReads(request).some(({ params }) => params[1] === numberToHex(latest))).toBe(true);
});

test('keeps the general message when no available height shows a spent nonce', async() => {
  const { rpc, request, latest, mined } = minedCall();
  rpc.count = (height) => {
    if (height === 'latest') return '0x8';
    if (height >= mined) throw new Error('block not found');
    return '0x7';
  };
  const onSettle = await spendNonce(rpc, latest);
  check(uncertainReplacementText);
  expect(onSettle).toHaveBeenCalledOnce();
  const reads = searchReads(request);
  expect(reads.some(({ params }) => params[1] === numberToHex(mined - 1))).toBe(true);
  expect(reads.every(({ method }) => method === 'eth_getTransactionCount')).toBe(true);
});

test.each([ 'error', 'invalid count', 'decreasing count', 'missing transaction', 'missing block number' ])('search stops on %s', async(fault) => {
  const { rpc, request, latest, mined } = minedCall();
  const count = rpc.count;
  rpc.count = (height) => {
    if (height !== 'latest' && height >= 10_000 && height < latest) {
      if (fault === 'error') throw new Error('Read failed');
      if (fault === 'invalid count') return '0x20000000000000';
      if (fault === 'decreasing count') return '0x6';
    }
    return count(height);
  };
  if (fault === 'missing transaction') rpc.block = () => [ { ...cancelled, nonce: '0x6' }, { ...cancelled, from: original.to } ];
  if (fault === 'missing block number') rpc.blockNumber = (height) => Number(height) === mined ? null : height;
  const onSettle = await spendNonce(rpc, latest);
  check(uncertainReplacementText);
  expect(onSettle).toHaveBeenCalledOnce();
  expect(searchReads(request).some(({ method }) => method === 'eth_getTransactionReceipt')).toBe(false);
});

test('stops when the nonce was already spent throughout the 5,000 block lookback', async() => {
  const { rpc, request, latest } = minedCall(-5_100);
  const onSettle = await spendNonce(rpc, latest);
  check(uncertainReplacementText);
  expect(onSettle).toHaveBeenCalledOnce();
  const heights = searchReads(request).map(({ params }) => Number(params[1]));
  expect(Math.min(...heights)).toBe(4_999);
});

test('finds a cancellation at the far edge of the lookback', async() => {
  const { rpc, request, latest } = minedCall(-5_000);
  const onSettle = await spendNonce(rpc, latest);
  check(cancelledText, otherHash);
  expect(onSettle).toHaveBeenCalledOnce();
  expect(searchReads(request)).toHaveLength(25);
});

test('bounds the entire search even across a very large gap', async() => {
  const { rpc, request, latest } = minedCall(2 ** 36);
  const watch = client.watchBlockNumber;
  client.watchBlockNumber = (options) => watch({ ...options, emitMissed: false });
  const onSettle = await spendNonce(rpc, latest);
  check(uncertainReplacementText);
  expect(onSettle).toHaveBeenCalledOnce();
  expect(searchReads(request).every(({ method }) => method === 'eth_getTransactionCount')).toBe(true);
});

test.each([
  [ 'success', '0x1', confirmedText ],
  [ 'revert', '0x0', revertedText ],
])('late original %s uses its own receipt', async(_, status, text) => {
  const { rpc, request, latest, mined } = minedCall(300, original);
  const block = rpc.block;
  rpc.block = (height) => {
    if (height === mined) rpc.receipt = () => ({ ...receipt(hash, status), blockNumber: numberToHex(mined) });
    return block(height);
  };
  const onSettle = await spendNonce(rpc, latest);
  check(text, hash);
  expect(onSettle).toHaveBeenCalledOnce();
  expect(searchReads(request).at(-1)?.params).toEqual([ hash ]);
});

test('unmount during a historical count stops the retry without a second settlement', async() => {
  const { rpc, request, latest } = minedCall();
  rpc.receipt = () => receipt(thirdHash);
  const { unmount, onSettle } = show();
  await advance();
  check(unknownText, hash);
  expect(onSettle).toHaveBeenCalledOnce();
  rpc.receipt = () => null;
  const count = rpc.count;
  rpc.count = (height) => {
    if (height !== 'latest' && height >= 10_000 && height < latest) {
      return new Promise((resolve) => setTimeout(() => resolve('0x7'), 500));
    }
    return count(height);
  };
  fireEvent.click(screen.getByRole('button', { name: 'Check again' }));
  await advanceToSearch(rpc, latest);
  expect(searchReads(request).at(-1)?.method).toBe('eth_getTransactionCount');
  expect(screen.getByRole('link').getAttribute('href')).toBe(`/tx/${ hash }`);
  unmount();
  const reads = request.mock.calls.length;
  await advance(15_000);
  expect(request).toHaveBeenCalledTimes(reads);
  expect(onSettle).toHaveBeenCalledOnce();
});

test('a lagging receipt can still confirm after two advanced counts', async() => {
  const { rpc, request } = network();
  rpc.count = () => '0x8';
  const { onSettle } = show();
  await advance();
  for (let i = 0; i < 2; i++) {
    await advance(2_000);
    rpc.head++;
    await advance(1_000);
  }
  expect(onSettle).not.toHaveBeenCalled();
  rpc.receipt = () => receipt(hash);
  rpc.head++;
  await advance(3_000);
  check(confirmedText, hash);
  expect(onSettle).toHaveBeenCalledOnce();
  const counts = request.mock.calls.filter(([ { method } ]) => method === 'eth_getTransactionCount');
  expect(counts.map(([ { params } ]) => params)).toEqual([ [ from, 'latest' ], [ from, 'latest' ] ]);
});

test('read failures are inconclusive and checking again cannot settle twice', async() => {
  const { rpc } = network();
  rpc.receipt = () => {
    throw new Error('Read failed');
  };
  const { onSettle } = show();
  await advance();
  check(unknownText, hash);
  expect(screen.queryByText(/Read failed/)).toBeNull();
  expect(onSettle).toHaveBeenCalledOnce();
  rpc.receipt = () => receipt(hash, '0x0');
  fireEvent.click(screen.getByRole('button', { name: 'Check again' }));
  await advance();
  check(revertedText, hash);
  expect(onSettle).toHaveBeenCalledOnce();
});

test('a late retry cannot overwrite the next call or start more reads', async() => {
  const { rpc, request } = network();
  rpc.transaction = () => null;
  const { onSettle, rerender } = show();
  await advance(3_000);
  check(unknownText, hash);
  expect(onSettle).toHaveBeenCalledOnce();
  rpc.receipt = (id) => id === hash ? new Promise((resolve) => setTimeout(() => resolve(null), 2_000)) : receipt(otherHash);
  fireEvent.click(screen.getByRole('button', { name: 'Check again' }));
  await advance();
  const next = vi.fn();
  rerender(<ContractMethodResultWalletClient data={{ hash: otherHash }} onSettle={ next }/>);
  await advance();
  const reads = request.mock.calls.length;
  await advance(5_000);
  check(confirmedText, otherHash);
  expect(request).toHaveBeenCalledTimes(reads);
  expect(next).toHaveBeenCalledOnce();
  expect(onSettle).toHaveBeenCalledOnce();
});
