import { describe, expect, it } from 'vitest';
import {
  validateEvmAddress,
  validateSend,
  validateSlippageBps,
  validateSpendableBalance,
  validateSwapQuote,
  validateTokenAmount,
} from './index.js';

describe('transaction validation', () => {
  it('allows an explicit custom maximum without changing the default', () => {
    expect(() => validateSlippageBps(4999, { maxBps: 4999 })).not.toThrow();
    expect(() => validateSlippageBps(5000, { maxBps: 4999 })).toThrow('cannot exceed 49.99%');
    expect(() => validateSlippageBps(501)).toThrow('Slippage cannot exceed 5%.');
    expect(() => validateSlippageBps(501, {})).toThrow('Slippage cannot exceed 5%.');
    expect(() => validateSlippageBps(1, { maxBps: 1 })).not.toThrow();
    expect(() => validateSlippageBps(2, { maxBps: 1 })).toThrow('cannot exceed 0.01%');
  });

  it.each([0, -1, 5000, 10000, 1.5, NaN, Infinity])('rejects invalid maximum %s', (maxBps) => {
    expect(() => validateSlippageBps(1, { maxBps })).toThrow('Slippage maximum');
  });

  it.each([0, -1, 1.5, NaN, Infinity])('retains input validation with a custom maximum: %s', (bps) => {
    expect(() => validateSlippageBps(bps, { maxBps: 4999 })).toThrow('valid slippage');
  });

  it('normalizes valid EVM addresses and rejects invalid addresses', () => {
    expect(validateEvmAddress('0xf8850b62AE017c55be7f571BBad840b4f3DA7D49')).toBe(
      '0xf8850b62AE017c55be7f571BBad840b4f3DA7D49'
    );
    expect(() => validateEvmAddress('not-an-address')).toThrow('valid recipient');
  });

  it('parses positive decimal token amounts', () => {
    expect(validateTokenAmount('1.5', 6)).toBe(BigInt(1_500_000));
    expect(() => validateTokenAmount('0', 18)).toThrow('greater than zero');
    expect(() => validateTokenAmount('1.123', 2)).toThrow('up to 2 decimals');
  });

  it('rejects spends that exceed loaded balance', () => {
    expect(() => validateSpendableBalance(BigInt(10), '9')).toThrow('Insufficient balance');
    expect(() => validateSpendableBalance(BigInt(10), null)).toThrow('still loading');
    expect(() => validateSpendableBalance(BigInt(10), '10')).not.toThrow();
  });

  it('enforces bounded swap slippage and viable quotes', () => {
    expect(() => validateSlippageBps(501)).toThrow('cannot exceed 5%');
    expect(() =>
      validateSwapQuote({
        amountIn: '100',
        amountOut: '0',
        sufficient: true,
        priceImpact: 0.2,
      })
    ).toThrow('No output liquidity');
  });
});

describe('send validation', () => {
  const input = {
    address: '0xf8850b62ae017c55be7f571bbad840b4f3da7d49',
    amount: '1.5',
    decimals: 6,
    balanceRaw: '1500000',
  };

  it('returns a checksummed recipient and atomic amount at the balance limit', () => {
    expect(validateSend(input)).toEqual({
      address: '0xf8850b62AE017c55be7f571BBad840b4f3DA7D49',
      amountRaw: 1500000n,
    });
  });

  it('refuses invalid addresses, invalid amounts, unloaded and insufficient balances', () => {
    expect(() => validateSend({ ...input, address: 'invalid' })).toThrow('valid recipient');
    for (const amount of ['', '-1', '1e6', '0', '1.0000001']) {
      expect(() => validateSend({ ...input, amount })).toThrow();
    }
    expect(() => validateSend({ ...input, balanceRaw: undefined })).toThrow('still loading');
    expect(() => validateSend({ ...input, balanceRaw: '1499999' })).toThrow('Insufficient balance');
    expect(validateSend({ ...input, balanceRaw: 1500000n }).amountRaw).toBe(1500000n);
  });

  it('retains the slippage and quote limits used by swaps', () => {
    for (const bps of [0, -1, 1.5, NaN])
      expect(() => validateSlippageBps(bps)).toThrow('valid slippage');
    for (const bps of [1, 500]) expect(() => validateSlippageBps(bps)).not.toThrow();
    const quote = { amountIn: '1', amountOut: '2', sufficient: true, priceImpact: 1 };
    expect(() => validateSwapQuote(quote)).not.toThrow();
    expect(() => validateSwapQuote({ ...quote, sufficient: false })).toThrow(
      'Insufficient liquidity'
    );
    expect(() => validateSwapQuote({ ...quote, amountIn: '0' })).toThrow('Enter an amount');
    expect(() => validateSwapQuote({ ...quote, priceImpact: 15 })).toThrow('Price impact');
  });
});
