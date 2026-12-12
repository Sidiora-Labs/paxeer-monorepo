import type { ConnectedL17Position } from '@kindle/sdk-v2';

/** USDL raw value, with the same integer floor as l17.DeriveDisplay. */
export function markValueRaw(balance: bigint, mark: ConnectedL17Position['markPrice']): bigint | null {
  if (!mark || BigInt(mark.denominator) <= 0n) return null;
  const decimals = mark.baseAsset.decimals;
  const product = balance * BigInt(mark.numerator);
  const denominator = BigInt(mark.denominator);
  if (decimals === null) {
    return mark.source.kind === 'external_display' && mark.source.amountBasis === 'raw_quote_per_raw_base'
      ? product / denominator : null;
  }
  return product * 1_000_000n / (denominator * 10n ** BigInt(decimals));
}
