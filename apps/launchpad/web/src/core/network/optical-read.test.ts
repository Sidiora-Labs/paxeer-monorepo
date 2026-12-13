import { BaseError, ContractFunctionZeroDataError } from 'viem';
import { expect, test } from 'vitest';
import { retryOpticalRead } from './contracts';

test('does not retry an empty optical registry response but keeps transport recovery', () => {
  const cause = new ContractFunctionZeroDataError({ functionName: 'getAllOpticals' });
  expect(retryOpticalRead(0, new BaseError('read failed', { cause }))).toBe(false);
  expect(retryOpticalRead(0, new Error('connection dropped'))).toBe(true);
  expect(retryOpticalRead(1, new Error('connection dropped'))).toBe(false);
});
