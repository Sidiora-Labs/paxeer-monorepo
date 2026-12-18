import { toFunctionSelector } from 'viem';

import { expect, test } from 'vitest';

import transferMethod from './transferMethod';

test.each([
  'settle((address,address,address,address,uint8,uint256,uint256,uint256,uint256),bytes,uint256,bytes)',
  'buy(address,uint256,uint256,uint256)',
  'sell(address,uint256,uint256,uint256)',
  'claimFees(uint256)',
  'transfer(address,uint256)',
  'transferFrom(address,address,uint256)',
  'approve(address,uint256)',
])('labels %s', (signature) => {
  expect(transferMethod(toFunctionSelector(signature))).toBe(signature.split('(')[0]);
});

test('retains decoded names and unknown selectors', () => {
  expect(transferMethod('cancelOrder')).toBe('cancelOrder');
  expect(transferMethod('0x12345678')).toBe('0x12345678');
});
