import { describe, expect, it } from 'vitest';

import { formatCount, formatHolders, formatMoney, formatPrice } from './formatMarket';

describe('market figures', () => {
  it('keeps small prices distinct', () => {
    expect(formatPrice('0.000701155848436298')).toBe('$0.0007012');
    expect(formatPrice('0.00025739')).toBe('$0.0002574');
    expect(formatPrice('0.00000000000125')).toBe('$0.00000000000125');
    expect(formatPrice('2.6837801')).toBe('$2.68378');
  });

  it('keeps cents and groups large counts without losing digits', () => {
    expect(formatMoney('701155.848436')).toBe('$701,155.85');
    expect(formatMoney('997.2')).toBe('$997.20');
    expect(formatMoney(0)).toBe('$0.00');
    expect(formatCount('9007199254740993')).toBe('9,007,199,254,740,993');
    expect(formatCount(2134306)).toBe('2,134,306');
  });

  it('distinguishes missing holder counts from genuine zeroes', () => {
    expect(formatHolders('0', '350000')).toBe('Not counted yet');
    expect(formatHolders('0', null, '1')).toBe('Not counted yet');
    expect(formatHolders('0', '0')).toBe('0');
    expect(formatHolders('1234', '350000')).toBe('1,234');
  });

  it('does not invent missing figures', () => {
    expect(formatPrice(null)).toBeUndefined();
    expect(formatPrice('NaN')).toBeUndefined();
    expect(formatPrice('0.000000000000000001')).toBe('$0.000000000000000001');
    expect(formatMoney('')).toBeUndefined();
    expect(formatCount('unknown')).toBeUndefined();
  });
});
