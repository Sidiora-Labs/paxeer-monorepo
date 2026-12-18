import BigNumber from 'bignumber.js';

import { ADDRESS_TOKEN_BALANCE_ERC_20 as balance } from 'stubs/address';
import { expect, test } from 'vitest';

import { calculateUsdValue, getSortingFn } from './tokenUtils';

test('priced balances precede missing quotes and equal amounts retain order', () => {
  const priced = { ...balance, usd: BigNumber(1) };
  for (const direction of [ 'asc', 'desc' ] as const) {
    const compare = getSortingFn('ERC-20')(direction);
    expect(compare(balance, priced)).toBe(1);
    expect(compare(priced, balance)).toBe(-1);
    expect(compare(priced, { ...priced })).toBe(0);
  }
});

test('large balances differing by one unit sort in both directions', () => {
  const a = { ...balance, value: '9007199254740993' };
  const b = { ...balance, value: '9007199254740992' };
  expect(getSortingFn('ERC-1155')('desc')(a, b)).toBe(-1);
  expect(getSortingFn('ERC-404')('asc')(a, b)).toBe(1);
});

test('the smallest unit of a 24 decimal token contributes to net worth', () => {
  const token = { ...balance.token, decimals: '24', exchange_rate: '2' };
  expect(calculateUsdValue({ ...balance, token, value: '1' }).usd?.eq('2e-24')).toBe(true);
});
