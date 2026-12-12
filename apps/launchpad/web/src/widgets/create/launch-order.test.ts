import { expect, test } from 'vitest';
import {
  decodeFunctionData, encodeAbiParameters, encodeEventTopics, encodeFunctionData,
  maxUint256, parseAbi, zeroAddress, type Address, type TransactionReceipt,
} from 'viem';
import { creationFunding, type FundingRead } from './creation-adapters';
import type { CreationDraftV2 } from './creation-storage';
import { buyMinimum, launchData, verifyLaunchBuy } from './launch-order';

const router = '0x1111111111111111111111111111111111111111';
const pool = '0x2222222222222222222222222222222222222222';
const creator = '0x3333333333333333333333333333333333333333';
const buy = {
  pool: pool as Address, token: '0x4444444444444444444444444444444444444444' as Address,
  output: '20000000', deadline: 2000000000,
};
const draft = { creator, firstBuyRaw: '10000000' } as CreationDraftV2;
const abi = parseAbi([
  'function multicall(bytes[]) returns (bytes[])',
  'function createMarket(string,string,uint8,address) returns (address,address,uint256)',
  'function buy(address,uint256,uint256,uint256) returns (uint256)',
  'event Buy(address indexed pool,address indexed buyer,uint256 usdlIn,uint256 tokensOut)',
]);

test('approval covers both pulls, including a fee-only prior allowance', () => {
  for (const atomic of [true, false]) {
    const read = {
      cost: { protocolFeeRaw: '1000000', optionalInitialBuyRaw: draft.firstBuyRaw, gasEstimatePaxRaw: '1' },
      balances: { usdl: '11000000', pax: '1', allowance: '1000000' },
      observedAt: Date.now(), order: { atomic, buy },
    } as FundingRead;
    expect(creationFunding(read)).toEqual({
      state: 'approval_required', approvalTargetRaw: atomic ? '11000000' : String(maxUint256),
    });
    expect(creationFunding({ ...read, callerPayment: true }).state).toBe('signable');
    read.balances.allowance = '11000000';
    expect(creationFunding(read).state).toBe('signable');
    read.balances.usdl = '10999999';
    expect(creationFunding(read).state).toBe('insufficient_usdl');
  }
});

test('launch calldata creates before buying with the reviewed minimum and deadline', () => {
  const create = encodeFunctionData({ abi, functionName: 'createMarket', args: ['Sun', 'SUN', 0, zeroAddress] });
  expect(launchData(create, '0')).toBe(create);
  const batch = decodeFunctionData({ abi, data: launchData(create, draft.firstBuyRaw, buy) });
  if (batch.functionName !== 'multicall') throw Error('expected multicall');
  expect(batch.args[0]).toHaveLength(2);
  expect(batch.args[0][0]).toBe(create);
  expect(decodeFunctionData({ abi, data: batch.args[0][1] })).toEqual({
    functionName: 'buy', args: [pool, 10000000n, 19800000n, BigInt(buy.deadline)],
  });
  expect(() => buyMinimum({ ...buy, output: '1' })).toThrow();
});

test('only a single matching router fill proves the first purchase', () => {
  const data = (amount: bigint, output: bigint) => encodeAbiParameters(
    [{ type: 'uint256' }, { type: 'uint256' }], [amount, output],
  );
  const topics = encodeEventTopics({ abi, eventName: 'Buy', args: { pool, buyer: creator } });
  const transactionHash = '0x1234';
  const blockHash = '0xabcd';
  const log = { address: router, topics, data: data(10000000n, 19800000n), transactionHash, blockHash };
  const check = (...logs: unknown[]) => verifyLaunchBuy(
    { transactionHash, blockHash, logs: logs as TransactionReceipt['logs'] }, router, draft, buy,
  );
  check(log);
  expect(() => check()).toThrow();
  expect(() => check(log, log)).toThrow();
  for (const patch of [
    { address: creator }, { removed: true }, { blockHash: 'other' }, { transactionHash: 'other' },
    { data: data(10000001n, 19800000n) }, { data: data(10000000n, 19799999n) },
    { topics: encodeEventTopics({ abi, eventName: 'Buy', args: { pool, buyer: router } }) },
  ]) expect(() => check({ ...log, ...patch })).toThrow();
});
