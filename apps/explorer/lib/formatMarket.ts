import BigNumber from 'bignumber.js';

type Value = BigNumber.Value | null | undefined;

export function formatCount(value: Value) {
  const number = BigNumber(value ?? '');
  return number.isFinite() ? number.toFormat(0) : undefined;
}

export function formatHolders(value: Value, cap: Value, volume?: Value) {
  if (BigNumber(value ?? '').isZero() && (BigNumber(cap ?? '').gt(0) || BigNumber(volume ?? '').gt(0))) {
    return 'Not counted yet';
  }
  return formatCount(value);
}

export function formatMoney(value: Value) {
  const number = BigNumber(value ?? '');
  return number.isFinite() ? '$' + number.toFormat(2) : undefined;
}

export function formatPrice(value: Value) {
  const price = BigNumber(value ?? '');
  if (!price.isFinite()) return undefined;

  // Keep four significant digits below a cent, including leading fractional zeros.
  const rounded = price.abs().lt(0.01) ? price.precision(4) : price.dp(6);
  return '$' + rounded.toFormat(Math.max(2, rounded.dp() ?? 0));
}
