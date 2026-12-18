import { expect, test } from 'vitest';

import calculateUsdValue from './calculateUsdValue';

test('small non-zero balances retain their value before display rounding', () => {
  const result = calculateUsdValue({ amount: '1', decimals: '24', exchangeRate: '2', accuracy: 3 });
  expect(result.valueStr).toBe('< 0.001');
  expect(result.usdBn.eq('2e-24')).toBe(true);
});
