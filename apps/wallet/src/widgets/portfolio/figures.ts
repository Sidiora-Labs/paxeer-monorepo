import { formatBalance, formatCompactUsd, formatUsd } from '@/lib/format';
import type { ChangeSign } from '@/components/ui/identity';

/** Drops trailing zeros of a decimal amount ("42.0" → "42", "1.2500" → "1.25"). */
export function trimAmount(text: string): string {
  if (!/^[\d,]*\.\d+$/u.test(text)) return text;
  return text.replace(/\.?0+$/u, '');
}

/** A token amount from its raw integer: six decimals at most, trailing zeros dropped. */
export function tokenAmount(raw: string, decimals: number): string {
  if (decimals === 0) return raw;
  const formatted = formatBalance(raw, decimals, 6);
  if (/^0*[1-9]\d*$/u.test(raw) && /^0\.0+$/u.test(formatted)) return '<0.000001';
  return trimAmount(formatted);
}

/** Row value: "<$0.01" under one cent, compact from one million, else full fiat. */
export function rowFiat(value: number): string {
  if (value > 0 && value < 0.01) return `<${formatUsd(0.01)}`;
  if (Math.abs(value) >= 1_000_000) return formatCompactUsd(value);
  return formatUsd(value);
}

export function signOf(value: number): ChangeSign {
  return value > 0 ? 'up' : value < 0 ? 'down' : 'zero';
}

/** "−1.25 PAX" / "+1.25 PAX"; an amount below the shown precision ("<0.000001") carries no sign. */
export function signedAmount(sent: boolean, amount: string, symbol: string): string {
  return `${amount.startsWith('<') ? '' : sent ? '−' : '+'}${amount} ${symbol}`;
}

/**
 * A figure for a fixed-width cell: the full text while it is short enough, then the compact
 * form (1.2K, 3.4M, 5.6B, 7.8T). It never wraps and is never cut.
 */
export function cellFigure(full: string, value: number | null, prefix = '', max = 11): string {
  if (full.length <= max || value === null || !Number.isFinite(value)) return full;
  const compact = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 2 }).format(value);
  if (prefix.length + compact.length <= max) return `${prefix}${compact}`;
  const scientific = new Intl.NumberFormat('en-US', { notation: 'scientific', maximumFractionDigits: 2 }).format(value);
  return `${prefix}${scientific.replace('E', 'e')}`;
}
