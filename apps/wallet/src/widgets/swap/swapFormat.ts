/** Display formats of the swap views: token amounts, fiat lines, the rate and the journal's legs. */
import { formatUnits } from 'ethers';
import type { SwapQuote, SwapToken } from '@/lib/swap';
import { formatUsd } from '@/lib/format';
import { shortForm } from '@/components/ui/kit-styles';
import type { SwapIntent } from './swapJournal';

/** A token amount with at most `places` decimals, trailing zeros dropped. */
export function trimDecimals(value: string, places = 6): string {
  const [whole, fraction = ''] = value.replace(/,/g, '').split('.');
  const cut = fraction.slice(0, places).replace(/0+$/, '');
  return cut ? `${whole}.${cut}` : whole;
}

export function formatTokenAmount(raw: bigint | string, decimals: number, places = 6): string {
  try {
    return trimDecimals(formatUnits(raw, decimals), places);
  } catch {
    return '0';
  }
}

/** The fiat value of an amount of a token: the PAX price for PAX, one to one for a stable token. */
export function fiatValue(
  token: SwapToken,
  amount: number,
  paxPrice: number | undefined
): number | null {
  if (!Number.isFinite(amount) || amount <= 0) return null;
  if (token.isNative) return paxPrice ? amount * paxPrice : null;
  if (token.isStablecoin) return amount;
  return null;
}

export function fiatText(value: number | null): string {
  if (value === null || value <= 0) return '$0.00';
  if (value < 0.01) return '<$0.01';
  return formatUsd(value);
}

export function quoteOutAmount(quote: SwapQuote | null | undefined): number {
  if (!quote) return 0;
  return Number.parseFloat(quote.amountOutDisplay.replace(/,/g, '')) || 0;
}

export function quoteInAmount(quote: SwapQuote): string {
  return formatTokenAmount(quote.amountIn, quote.tokenIn.decimals);
}

/** "1 PAX ≈ 1.25 USDC", or the other way round when inverted. */
export function rateText(quote: SwapQuote, inverted: boolean): string {
  const amountIn = Number.parseFloat(formatUnits(quote.amountIn, quote.tokenIn.decimals));
  const amountOut = quoteOutAmount(quote);
  if (!(amountIn > 0) || !(amountOut > 0)) return '—';
  const rate = inverted ? amountIn / amountOut : amountOut / amountIn;
  const [base, counter] = inverted
    ? [quote.tokenOut.symbol, quote.tokenIn.symbol]
    : [quote.tokenIn.symbol, quote.tokenOut.symbol];
  const digits = rate >= 1000 ? 2 : rate >= 1 ? 4 : 8;
  return `1 ${base} ≈ ${trimDecimals(rate.toFixed(digits), digits)} ${counter}`;
}

export function percentText(value: number): string {
  return `${(Number.isFinite(value) ? value : 0).toFixed(2)}%`;
}

export interface LegRow {
  key: string;
  label: string;
  value: string;
  status: 'confirmed' | 'reverted' | 'pending';
}

/** One row per journal leg: "Approval", "Swap leg 1", …, with the short hash or "Result unknown". */
export function legRows(intent: SwapIntent): LegRow[] {
  return intent.transactions.map((tx, index) => ({
    key: `${tx.kind}-${tx.leg}-${index}`,
    label: tx.kind === 'swap' ? `Swap leg ${tx.leg + 1}` : 'Approval',
    value: tx.hash ? shortForm(tx.hash) : 'Result unknown',
    status: tx.receipt ? (tx.receipt.status === 1 ? 'confirmed' : 'reverted') : 'pending',
  }));
}

export function legStatusText(status: LegRow['status']): string {
  return status === 'confirmed' ? 'Confirmed' : status === 'reverted' ? 'Reverted' : 'Pending';
}
