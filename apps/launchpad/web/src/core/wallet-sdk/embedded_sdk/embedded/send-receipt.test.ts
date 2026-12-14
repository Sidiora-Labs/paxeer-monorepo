import { expect, it } from 'vitest';
import { toHex } from 'viem';
import { rememberAnswer, takeAnswer } from './send-receipt';
import type { SendTxResponse } from './sdk/types';

const from = toHex(1, { size: 20 });
const to = toHex(2, { size: 20 });
const hash = toHex(3, { size: 32 });
const receipt = {
  txHash: hash, from, to, rung: 'receipted', status: '0x1', height: '0x2', index: '0x1', logs: [],
} satisfies NonNullable<SendTxResponse['receipt']>;

function answer(overrides: Partial<NonNullable<SendTxResponse['receipt']>>) {
  rememberAnswer({ address: from, tx_hash: hash, chain_id: 125, receipt: { ...receipt, ...overrides } }, { to });
  return takeAnswer(hash);
}

it('hands off the mined result once, including a revert', () => {
  expect(answer({})).toMatchObject({ transactionHash: hash, status: 'success', blockNumber: 2n });
  expect(takeAnswer(hash)).toBeUndefined();
  expect(answer({ rung: 'committed', blockNumber: '0x2', blockHash: hash, status: '0x0' }))
    .toMatchObject({ status: 'reverted' });
});

it('leaves incomplete, submitted and unrelated answers to polling', () => {
  expect(answer({ rung: 'submitted' })).toBeUndefined();
  expect(answer({ status: undefined })).toBeUndefined();
  expect(answer({ height: undefined })).toBeUndefined();
  expect(answer({ txHash: toHex(4, { size: 32 }) })).toBeUndefined();
  expect(answer({ from: to })).toBeUndefined();
  expect(answer({ to: from })).toBeUndefined();
});

it('binds a sequencer receipt without addresses to the signed request', () => {
  const sequenced = { ...receipt, from: undefined, to: undefined };
  const response = { address: from, chain_id: 125, tx_hash: hash, receipt: sequenced };
  rememberAnswer(response, { to });
  expect(takeAnswer(hash)).toMatchObject({ from, to, status: 'success', blockNumber: 2n });
  expect(takeAnswer(hash)).toBeUndefined();
  rememberAnswer(response, {});
  expect(takeAnswer(hash)).toBeUndefined();
  rememberAnswer({ ...response, chain_id: 1 }, { to });
  expect(takeAnswer(hash)).toBeUndefined();
});
